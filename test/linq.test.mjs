import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { createChannels, linqStatus } from '../service/channels.mjs'

const key = Buffer.alloc(32, 7)
const line = '+12025550190'
const member = '+12025550191'
const chat = randomUUID()
const target = 'https://api.linqapp.com/api/partner/v3/chats/' + chat + '/messages'
const env = {
  LINQ_API_TOKEN: 'synthetic',
  LINQ_WEBHOOK_SECRET: 'whsec_' + key.toString('base64'),
  LINQ_PHONE_NUMBER: line,
  LINQ_PAIR_ADMINS: member + ', owner@example.test',
}
const pair = '/pair A0123456789B'
const when = '2026-03-16T18:00:00Z'
const text = (value) => ({ type: 'text', value })
const input = (body, extra = {}) => ({
  api_version: 'v3',
  webhook_version: '2026-02-03',
  event_id: randomUUID(),
  event_type: 'message.received',
  created_at: when,
  data: {
    id: randomUUID(),
    direction: 'inbound',
    service: 'iMessage',
    sent_at: when,
    chat: { id: chat, is_group: true, owner_handle: { handle: line, is_me: true } },
    sender_handle: { handle: member, is_me: false },
    parts: [text(body)],
    ...extra,
  },
})

function fixture(t, options = {}) {
  const events = [],
    pairs = [],
    requests = [],
    reports = [],
    warnings = []
  const rooms = new Map()
  const bridge = {
    lookup: (platform, id) => rooms.get(platform + ':' + id),
    pair(data) {
      if (data.code !== pair.split(' ')[1]) return null
      pairs.push(data)
      rooms.set(data.platform + ':' + data.chat, 'r')
      return 'r'
    },
    history: (...args) => reports.push(args),
    async receive(event) {
      events.push(event)
      return 'Hello @everyone'
    },
  }
  const channels = createChannels(
    bridge,
    { ...env, LINQ_HISTORY_LIMIT: '0', ...options.env },
    {
      warn: (message) => warnings.push(message),
      async fetch(url, opts) {
        requests.push({ url: String(url), ...opts })
        if (options.fetch) return options.fetch(String(url), opts)
        return Response.json({ ok: true })
      },
    },
  )
  t.after(() => channels.stop())
  async function hook(event, { delta = 0, headers = {}, extra = '', method = 'POST', rotate = false } = {}) {
    const raw = typeof event === 'string' ? event : JSON.stringify(event, null, 2)
    const stamp = String(Math.floor(Date.now() / 1000) + delta)
    const delivery = event.event_id || randomUUID()
    const signature = createHmac('sha256', key)
      .update(delivery + '.' + stamp + '.' + raw)
      .digest('base64')
    const req = Readable.from([Buffer.from(raw + extra)])
    req.method = method
    req.headers = {
      'webhook-id': delivery,
      'webhook-timestamp': stamp,
      'webhook-signature': (rotate ? 'v1,obsolete ' : '') + 'v1,' + signature,
      ...headers,
    }
    let code
    await channels.hook('linq', req, {
      writeHead(status) {
        code = status
      },
      end() {},
    })
    return code
  }
  return { events, pairs, rooms, bridge, requests, reports, warnings, hook }
}

test('Linq setup never returns secret values and Standard Webhooks verifies the exact delivery, timestamp and bytes', async (t) => {
  assert.deepEqual(linqStatus(env), { configured: true, missing: [] })
  assert.deepEqual(linqStatus({}).missing.sort(), Object.keys(env).sort())
  for (const [name, value] of Object.entries({
    LINQ_API_TOKEN: ' ',
    LINQ_PHONE_NUMBER: '555',
    LINQ_WEBHOOK_SECRET: 'bad',
    LINQ_PAIR_ADMINS: ' ,not-a-handle',
  })) {
    assert.deepEqual(linqStatus({ ...env, [name]: value }), { configured: false, missing: [name] })
  }
  const disabled = fixture(t, { env: { LINQ_API_TOKEN: '' } })
  const event = input(pair)
  assert.equal(await disabled.hook(event), 404)
  const f = fixture(t)
  assert.equal(await f.hook(event, { method: 'GET' }), 404)
  for (const options of [
    { extra: ' ' },
    { headers: { 'webhook-id': randomUUID() } },
    { delta: 420 },
    { delta: -420 },
    { headers: { 'webhook-signature': '' } },
    { headers: { 'webhook-signature': 'v1,invalid' } },
    { headers: { 'webhook-timestamp': 'NaN' } },
  ])
    assert.equal(await f.hook(event, options), 403)
  assert.equal(await f.hook('{'), 400)
  assert.equal(await f.hook('x'.repeat(1024 * 1024 + 1)), 413)
  assert.equal(f.pairs.length, 0)
  assert.equal(await f.hook(event, { rotate: true }), 200)
  assert.equal(f.pairs.length, 1)
  assert.equal(f.requests.length, 0)
})

test('Linq accepts only an authorized iMessage group on the configured line. DMs, other services and pair commands stay silent', async (t) => {
  const f = fixture(t)
  const meta = input('').data.chat
  for (const extra of [
    { chat: { ...meta, is_group: false } },
    { chat: { ...meta, owner_handle: { handle: '+12025550199' } } },
    { chat: { ...meta, id: 'untrusted/path' } },
    { sender_handle: { handle: line } },
    { sender_handle: { handle: member, is_me: true } },
    { sender_handle: { handle: '+12025550193' } },
    { subject: 'subject' },
    { direction: 'outbound' },
    { service: 'SMS' },
    { service: 'RCS' },
    { parts: [text(pair), { type: 'media' }] },
  ])
    await f.hook(input(pair, extra))
  await f.hook({ ...input(pair), event_type: 'message.sent' })
  await f.hook({ ...input(pair), webhook_version: '2025-01-01' })
  await f.hook(
    input('@Rally check this', {
      parts: [
        text('@Rally check this'),
        { type: 'media', url: 'https://cdn.linqapp.com/attachments/item.jpg' },
      ],
    }),
  )
  assert.equal(f.pairs.length, 0)
  assert.equal(f.requests.length, 0)
  await f.hook(input(pair, { sender_handle: { handle: 'Owner@Example.test' } }))
  assert.equal(f.pairs[0].chat, chat)
  assert.equal(f.pairs[0].platform, 'linq')
  await f.hook(input('@Rally plan', { chat: { ...meta, is_group: false } }))
  await f.hook(input('@Rally plan', { chat: { ...meta, id: randomUUID() } }))
  await f.hook(input('@Rally plan', { service: 'SMS' }))
  await f.hook(input(pair))
  assert.equal(f.events.length, 0)
  for (const body of ['about @Rally', '@Rallying', '@Rally.example', '@RallyBot', 'plain'])
    await f.hook(input(body))
  assert.equal(f.events.length, 5)
  assert.ok(f.events.every((e) => !e.mentioned))
  assert.equal(f.requests.length, 0)
})

test('Linq replies only to the source group and deduplicates retries. Media stays bounded and bearer-free', async (t) => {
  const f = fixture(t, {
    fetch: async (url) => (url.startsWith('https://cdn.') ? new Response('example') : Response.json({})),
  })
  await f.hook(input(pair))
  const event = input('', {
    parts: [
      text('@RALLY: compare'),
      text('https://example.test/menu'),
      {
        type: 'media',
        filename: 'card.png',
        url: 'https://cdn.linqapp.com/attachments/asset/card.png?sig=example',
      },
      {
        type: 'media',
        filename: 'large.mp4',
        url: 'https://cdn.linqapp.com/attachments/asset/large.mp4',
        size_bytes: 21 * 1024 * 1024,
      },
      { type: 'media', filename: 'invalid.png', url: 'https://example.test/asset' },
    ],
  })
  await Promise.all([f.hook(event), f.hook(event, { delta: 1 })])
  await f.hook({ ...event, event_id: randomUUID() })
  assert.equal(f.events.length, 1)
  const [m] = f.events
  assert.equal(m.id, event.data.id)
  assert.equal(m.time, Date.parse(when))
  assert.equal(m.text, '@Rally: compare\nhttps://example.test/menu')
  assert.equal(m.mentioned, true)
  assert.equal(m.history, false)
  assert.deepEqual(m.media, [
    { name: 'card.png', bytes: Buffer.from('example') },
    { name: 'large.mp4' },
    { name: 'invalid.png' },
  ])
  assert.ok(!JSON.stringify(m).includes(member))
  assert.equal(f.requests.length, 2)
  const [media, reply] = f.requests
  assert.equal(media.headers?.authorization, undefined)
  assert.equal(media.redirect, 'error')
  assert.equal(reply.url, target)
  assert.equal(reply.method, 'POST')
  assert.equal(reply.headers.authorization, 'Bearer synthetic')
  const { message } = JSON.parse(reply.body)
  assert.deepEqual(message.parts, [text('Hello @\u200beveryone')])
  assert.ok(message.idempotency_key.includes(m.id))
  f.bridge.receive = async () => {
    f.rooms.clear()
    return 'do not send'
  }
  await f.hook(input('@Rally recap'))
  assert.equal(f.requests.length, 2)
  assert.deepEqual(f.warnings, [])
})

function old(body, extra = {}) {
  return {
    chat_id: chat,
    id: randomUUID(),
    service: 'iMessage',
    is_from_me: false,
    created_at: '2026-03-15T18:00:00Z',
    from_handle: { handle: member },
    parts: [text(body)],
    ...extra,
  }
}
test('Linq follows history cursors silently, excludes outbound, foreign protocols, pairing and new live posts', async (t) => {
  const approved = old('@Rally historical tag')
  const f = fixture(t, {
    env: { LINQ_HISTORY_LIMIT: undefined },
    fetch: async (url) => {
      if (url.includes('cursor=')) return Response.json({ messages: [old('second page'), approved] })
      return Response.json({
        messages: [
          approved,
          old(pair),
          old('mine', { is_from_me: true }),
          old('other service', { service: 'RCS' }),
          old('not yet', { sent_at: when }),
        ],
        next_cursor: 'second/+page',
      })
    },
  })
  await f.hook(input(pair))
  await setImmediate()
  assert.deepEqual(
    f.requests.map((r) => r.url),
    [target + '?limit=100', target + '?limit=100&cursor=second%2F%2Bpage'],
  )
  assert.deepEqual(
    f.events.map((e) => e.text),
    ['@Rally historical tag', 'second page'],
  )
  assert.ok(f.events.every((e) => e.history && !e.mentioned))
  assert.match(f.reports.at(-1)[3], /2 messages.*End of accessible history/)
  await f.hook(input('live post'))
  assert.equal(f.events[2].actor, f.events[0].actor)
  assert.equal(f.requests.length, 2)
})
test('Linq reports inaccessible history and never imports messages belonging to another group', async (t) => {
  for (const page of [
    new Response('', { status: 403 }),
    Response.json({ messages: [old('different group', { chat_id: randomUUID() })] }),
  ]) {
    const f = fixture(t, { env: { LINQ_HISTORY_LIMIT: '4' }, fetch: async () => page })
    await f.hook(input(pair))
    await setImmediate()
    assert.equal(f.requests.length, 1)
    assert.equal(f.requests[0].url, target + '?limit=4')
    assert.match(f.reports.at(-1)[3], /unavailable or incomplete/)
    assert.equal(f.events.length, 0)
    await f.hook(input('still connected'))
    assert.equal(f.events.length, 1)
  }
})

test('all-sender pairing still requires a signed group event and valid code and never imports earlier posts', async (t) => {
  const f = fixture(t, { env: { LINQ_PAIR_ADMINS: '*', LINQ_HISTORY_LIMIT: '100' } })
  const sender_handle = { handle: 'new@example.test', is_me: false }
  await f.hook(input('/pair 000000000000', { sender_handle }))
  await f.hook(input(pair, { sender_handle }), { extra: ' ' })
  await f.hook(
    input(pair, {
      sender_handle,
      chat: { id: chat, is_group: false, owner_handle: { handle: line, is_me: true } },
    }),
  )
  assert.equal(f.pairs.length, 0)
  await f.hook(input(pair, { sender_handle }))
  assert.equal(f.pairs.length, 1)
  assert.equal(f.requests.length, 0)
})
