import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { createChannels, whatsappStatus } from '../service/channels.mjs'

const CODE = 'F00112233445'
const SECRET = 'local-fake-secret'
const TG = { TELEGRAM_BOT_TOKEN: 'testbot', TELEGRAM_WEBHOOK_SECRET: SECRET }
const telegramHeaders = { 'x-telegram-bot-api-secret-token': SECRET }

function fixture(t, env, transport) {
  const events = [],
    pairs = [],
    reports = [],
    warnings = []
  const rooms = new Map()
  const bridge = {
    lookup: (platform, chat) => rooms.get(platform + ':' + chat),
    pair(data) {
      if (data.code !== CODE) return null
      pairs.push(data)
      rooms.set(data.platform + ':' + data.chat, 'r1')
      return 'r1'
    },
    history: (...args) => reports.push(args),
    async receive(data) {
      events.push(data)
      return 'Hello @everyone'
    },
  }
  const channels = createChannels(bridge, env, { warn: (m) => warnings.push(m), ...transport })
  t.after(() => channels.stop())
  async function hook(platform, data, headers = {}, url = '') {
    const req = Readable.from([Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))])
    Object.assign(req, { headers, url, method: url ? 'GET' : 'POST' })
    const response = {
      writeHead(status) {
        this.status = status
      },
      end(body) {
        this.body = body
      },
    }
    await channels.hook(platform, req, response)
    return response
  }
  const telegram = (message, headers = telegramHeaders) => hook('telegram', { message }, headers)
  return { channels, bridge, rooms, hook, telegram, events, pairs, reports, warnings }
}

function tgMessage(id, text, extras) {
  return {
    from: { id: 21, first_name: 'Alex' },
    message_id: id,
    date: 1700000000,
    text,
    chat: { id: -100888, title: 'Weekend', type: 'supergroup' },
    ...extras,
  }
}

test('Telegram authenticates before parsing, verifies administrator and pairs only human group messages', async (t) => {
  const requests = []
  let role = 'member'
  const f = fixture(t, TG, {
    fetch: async (url) => {
      requests.push(url)
      return Response.json({ ok: true, result: { status: role, user: { id: 21 } } })
    },
  })
  const pair = tgMessage(2, '/pair ' + CODE)
  assert.equal((await f.telegram(pair, {})).status, 403)
  assert.equal((await f.hook('telegram', '{', telegramHeaders)).status, 400)
  assert.equal((await f.hook('telegram', 'x'.repeat(1024 * 1024 + 1), telegramHeaders)).status, 413)
  await f.telegram({ ...pair, chat: { type: 'private' } })
  await f.telegram({ ...pair, from: { id: 21, is_bot: true } })
  await f.telegram({ ...pair, forward_origin: {} })
  await f.telegram(tgMessage(1, 'Unpaired'))
  assert.equal(requests.length, 0)
  await f.telegram(pair)
  assert.equal(f.pairs.length, 0)
  role = 'administrator'
  assert.equal((await f.telegram(pair)).status, 200)
  await f.telegram(pair)
  assert.equal(f.pairs.length, 1)
  assert.match(f.pairs[0].history, /unavailable/)
  assert.equal(f.events.length, 0)
  assert.equal(requests.length, 2)
  assert.ok(requests.every((url) => url.endsWith('/getChatMember')))
})

test('Telegram preserves links, native tags and bounded attachments. Concurrent retries produce one reply', async (t) => {
  const sent = [],
    fetched = []
  const f = fixture(t, TG, {
    fetch: async (url, opts) => {
      fetched.push(url)
      assert.equal(opts.redirect, 'error')
      if (url.endsWith('/getMe')) return Response.json({ ok: true, result: { id: 51, username: 'GroupBot' } })
      if (url.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path: 'photos/3.jpg' } })
      if (url.endsWith('/3.jpg')) return new Response('photo bytes')
      if (url.endsWith('/sendMessage')) sent.push(JSON.parse(opts.body))
      return Response.json({ ok: true })
    },
  })
  f.rooms.set('telegram:-100888', 'r1')
  await f.telegram(tgMessage(1, '@GroupBot @Rally'))
  await f.telegram(tgMessage(2, '@OtherBot', { entities: [{ type: 'mention', offset: 0, length: 9 }] }))
  await f.telegram(
    tgMessage(3, 'read', {
      entities: [{ type: 'text_link', offset: 0, length: 4, url: 'https://example.org' }],
    }),
  )
  await f.telegram(
    tgMessage(4, '', { document: { file_id: 'huge', file_name: 'huge.mov', file_size: 21000000 } }),
  )
  assert.equal(f.events[2].text, 'read https://example.org')
  assert.deepEqual(f.events[3].media, [{ name: 'huge.mov' }])
  assert.equal(sent.length, 0)
  const tag = tgMessage(5, undefined, {
    caption: '🌎 @GROUPBOT plan',
    caption_entities: [{ type: 'mention', offset: 3, length: 9 }],
    photo: [{ file_id: 'photo' }],
    message_thread_id: 7,
  })
  await Promise.all([f.telegram(tag), f.telegram(tag)])
  await f.telegram(tag)
  assert.equal(f.events.length, 5)
  const event = f.events.at(-1)
  assert.equal(event.author, 'Alex')
  assert.equal(event.time, 1700000000000)
  assert.equal(event.actor, '21')
  assert.equal(event.text, '🌎 @Rally plan')
  assert.equal(event.mentioned, true)
  assert.equal(event.url, 'https://t.me/c/888/5')
  assert.equal(event.media[0].bytes.toString(), 'photo bytes')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].message_thread_id, 7)
  assert.ok(!sent[0].text.includes('@everyone'))
  assert.equal(fetched.filter((x) => x.endsWith('/getFile')).length, 1)
  f.bridge.receive = async () => {
    f.rooms.clear()
    return 'private'
  }
  await f.telegram({ ...tag, message_id: 6 })
  assert.equal(sent.length, 1)
})

test('Telegram polling acknowledges processed updates with the next offset, stops cleanly', async (t) => {
  const calls = []
  const f = fixture(
    t,
    { TELEGRAM_BOT_TOKEN: 'fake' },
    {
      fetch: async (url, opts) => {
        assert.ok(url.endsWith('/getUpdates'))
        calls.push(JSON.parse(opts.body))
        if (calls.length > 1) {
          f.channels.stop()
          return Response.json({ ok: true, result: [] })
        }
        return Response.json({ ok: true, result: [{ update_id: 123, message: tgMessage(7, 'Hello') }] })
      },
    },
  )
  f.rooms.set('telegram:-100888', 'r1')
  f.channels.start()
  f.channels.start()
  await setImmediate()
  assert.equal(calls[0].timeout, 25)
  assert.equal(calls[1].offset, 124)
  assert.equal(f.events.length, 1)
  assert.equal(f.warnings.length, 0)
})

test('Discord Gateway consumes guild traffic only. Admin pairing silently imports two pages and live mentions reply once', async (t) => {
  let socket
  const frames = [],
    sent = [],
    paths = []
  class Socket {
    constructor() {
      socket = this
      this.readyState = 1
    }
    send(data) {
      frames.push(JSON.parse(data))
    }
    close(code) {
      this.onclose({ code })
    }
    dispatch(t, d) {
      this.onmessage({ data: JSON.stringify({ t, d, op: 0 }) })
    }
  }
  const msg = (i, extras) => ({
    id: String(i),
    content: '<@19> plan',
    mentions: [{ id: '19' }],
    author: { id: '5', username: 'Z' },
    channel_id: '12',
    guild_id: '23',
    ...extras,
  })
  const f = fixture(
    t,
    { DISCORD_BOT_TOKEN: 'fake' },
    {
      WebSocket: Socket,
      fetch: async (url, opts) => {
        paths.push(url)
        if (url.endsWith('/guilds/23'))
          return Response.json({ name: 'Creators', owner_id: '18', roles: [{ id: '8', permissions: '8' }] })
        if (url.includes('before=201&'))
          return Response.json(Array.from({ length: 100 }, (_, i) => msg(200 - i, { guild_id: undefined })))
        if (url.includes('before=101&'))
          return Response.json([
            msg(100),
            msg(99, { content: '/pair ' + CODE }),
            msg(98, { author: { id: '3', bot: true } }),
          ])
        if (url.endsWith('/messages')) sent.push(JSON.parse(opts.body))
        return Response.json({})
      },
    },
  )
  f.channels.start()
  socket.onmessage({ data: JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } }) })
  assert.equal(frames[0].op, 2)
  assert.ok(frames[0].d.intents & (1 << 15))
  socket.dispatch('READY', { user: { id: '19' }, session_id: 'test' })
  const publish = (m) => socket.dispatch('MESSAGE_CREATE', m)
  publish(msg(199, { guild_id: undefined }))
  publish(msg(200, { content: '/pair ' + CODE }))
  await setImmediate()
  assert.equal(f.pairs.length, 0)
  publish(msg(201, { content: '/pair ' + CODE, member: { roles: ['8'] } }))
  await setImmediate()
  assert.equal(f.pairs.length, 1)
  assert.equal(f.events.length, 101)
  assert.ok(f.events.every((e) => e.history && !e.mentioned))
  assert.equal(sent.length, 0)
  assert.match(f.reports.at(-1)[3], /End of accessible history/)
  assert.equal(paths.filter((url) => url.includes('?before=')).length, 2)
  publish(msg(202, { content: '@Rally' }))
  publish(msg(203, { mentions: [] }))
  publish(msg(204, { webhook_id: '7' }))
  publish(msg(205))
  publish(msg(205))
  await setImmediate()
  assert.equal(f.events.length, 104)
  assert.equal(f.events.at(-1).text, '@Rally plan')
  assert.equal(f.events.at(-1).url, 'https://discord.com/channels/23/12/205')
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].allowed_mentions.parse, [])
  assert.equal(f.warnings.length, 0)
})

const WA = {
  WHATSAPP_PHONE_ID: '98',
  WHATSAPP_APP_SECRET: 'fake',
  WHATSAPP_TOKEN: 'token',
  WHATSAPP_PAIR_ADMINS: 'admin',
  WHATSAPP_VERIFY_TOKEN: 'challenge',
}
const signedWhatsApp = (f, payload, tamper = false) => {
  const body = JSON.stringify(payload, null, 2)
  const signature = createHmac('sha256', WA.WHATSAPP_APP_SECRET).update(body).digest('hex')
  return f.hook('whatsapp', tamper ? body + ' ' : body, { 'x-hub-signature-256': 'sha256=' + signature })
}

test('WhatsApp setup exposes only required names and rejects incomplete verification', async (t) => {
  assert.deepEqual(whatsappStatus(WA), { configured: true, missing: [] })
  assert.deepEqual(whatsappStatus({}).missing.sort(), Object.keys(WA).sort())
  for (const key of Object.keys(WA)) {
    assert.deepEqual(whatsappStatus({ ...WA, [key]: '   ' }), { configured: false, missing: [key] })
  }
  assert.deepEqual(whatsappStatus({ ...WA, WHATSAPP_PHONE_ID: '+1 000', WHATSAPP_PAIR_ADMINS: ' , ,' }), {
    configured: false,
    missing: ['WHATSAPP_PHONE_ID', 'WHATSAPP_PAIR_ADMINS'],
  })
  const f = fixture(t, WA)
  for (const query of [
    '?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123',
    '?hub.mode=subscribe&hub.verify_token=challenge',
    '?hub.mode=unsubscribe&hub.verify_token=challenge&hub.challenge=123',
  ])
    assert.equal((await f.hook('whatsapp', {}, {}, query)).status, 403)
  assert.equal((await f.hook('whatsapp', {})).status, 403)
  const disabled = fixture(t, { ...WA, WHATSAPP_PAIR_ADMINS: '' })
  assert.equal((await signedWhatsApp(disabled, {})).status, 404)
})

test('WhatsApp verifies raw HMAC, target phone and designated admin. DMs stay out of the bridge', async (t) => {
  const sent = []
  const f = fixture(t, WA, {
    fetch: async (url, opts) => {
      sent.push({ url, headers: opts.headers, body: JSON.parse(opts.body) })
      return Response.json({})
    },
  })
  const get = await f.hook(
    'whatsapp',
    {},
    {},
    '/?hub.mode=subscribe&hub.verify_token=challenge&hub.challenge=123',
  )
  assert.equal(get.body, '123')
  const wa = async (messages, phone = '98', invalid = false) => {
    return signedWhatsApp(
      f,
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: phone },
                  messaging_product: 'whatsapp',
                  messages,
                  contacts: [{ user_id: 'admin', profile: { name: 'Rory' } }],
                },
              },
            ],
          },
        ],
      },
      invalid,
    )
  }
  const pair = {
    group_id: 'DemoGroup',
    from_user_id: 'admin',
    type: 'text',
    text: { body: '/pair ' + CODE },
    id: 'm1',
  }
  assert.equal((await wa([pair], '98', true)).status, 403)
  await wa([pair], '99')
  await wa([
    { ...pair, from_user_id: 'member' },
    { ...pair, group_id: undefined },
    { ...pair, context: { forwarded: true } },
    { ...pair, type: 'image', image: { caption: '/pair ' + CODE } },
  ])
  assert.equal(f.pairs.length, 0)
  const msg = { ...pair, id: 'm2', text: { body: '@rally plan' } }
  await wa([
    pair,
    { ...msg, group_id: undefined },
    { ...msg, id: 'm3', text: { body: 'about @rally' } },
    msg,
    msg,
  ])
  assert.equal(f.pairs.length, 1)
  assert.equal(f.events.length, 2)
  assert.equal(f.events[1].text, '@Rally plan')
  assert.equal(f.events[1].author, 'Rory')
  assert.equal(f.events[1].actor, 'admin')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'https://graph.facebook.com/v27.0/98/messages')
  assert.equal(sent[0].headers.authorization, 'Bearer token')
  assert.deepEqual(sent[0].body, {
    messaging_product: 'whatsapp',
    recipient_type: 'group',
    to: 'DemoGroup',
    type: 'text',
    text: { body: 'Hello @\u200beveryone', preview_url: false },
  })
})

test('WhatsApp batches route by group and participant. Forwarded tags, status events and business echoes are silent', async (t) => {
  const replies = []
  const f = fixture(
    t,
    { ...WA, WHATSAPP_PAIR_ADMINS: ' 101 , ZZ.31 ' },
    {
      fetch: async (_url, opts) => {
        replies.push(JSON.parse(opts.body).to)
        return Response.json({})
      },
    },
  )
  const change = (messages) => ({
    field: 'messages',
    value: {
      metadata: { phone_number_id: '98', display_phone_number: '+9 876' },
      messaging_product: 'whatsapp',
      contacts: [
        { user_id: 'ZZ.31', profile: { username: 'first' } },
        { wa_id: '101', profile: { name: 'Legacy' } },
      ],
      messages,
    },
  })
  const message = (id, text, extra = {}) => ({
    id,
    group_id: 'GroupOne',
    from: '101',
    type: 'text',
    text: { body: text },
    ...extra,
  })
  const second = { group_id: 'GroupTwo', from: undefined, from_user_id: 'ZZ.31' }
  const batch = {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          change([
            message('m1', '/pair ' + CODE),
            message('m2', '@Rally plan', { context: { forwarded: true } }),
          ]),
          { field: 'group_status_update', value: { groups: [] } },
        ],
      },
      {
        changes: [
          change([
            message('m3', '/pair ' + CODE, second),
            message('m4', '@RALLY plan', second),
            message('m5', '@Rally', { from: '9876' }),
            message('m6', '@Rally.com'),
            message('m7', '@Rally', { type: 'unsupported', errors: [{ code: 130501 }] }),
          ]),
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '98' },
              messaging_product: 'whatsapp',
              statuses: [{ status: 'read' }],
            },
          },
        ],
      },
    ],
  }
  await Promise.all([signedWhatsApp(f, batch), signedWhatsApp(f, batch)])
  assert.deepEqual(
    f.pairs.map((p) => p.chat),
    ['GroupOne', 'GroupTwo'],
  )
  assert.deepEqual(
    f.events.map((e) => [e.id, e.actor, e.author, e.mentioned]),
    [
      ['m2', '101', 'Legacy', false],
      ['m4', 'ZZ.31', 'first', true],
      ['m6', '101', 'Legacy', false],
    ],
  )
  assert.deepEqual(replies, ['GroupTwo'])
})

test('WhatsApp fetches only phone-scoped media, drops untrusted download URLs and handles caption triggers', async (t) => {
  const urls = []
  const f = fixture(
    t,
    { ...WA, WHATSAPP_GRAPH_VERSION: 'v26.0' },
    {
      fetch: async (url, opts) => {
        urls.push(String(url))
        assert.equal(opts.redirect, 'error')
        assert.equal(opts.headers.authorization, 'Bearer token')
        if (String(url).includes('phone_number_id='))
          return Response.json({
            url: String(url).includes('/111?')
              ? 'https://lookaside.fbsbx.com/asset'
              : 'https://example.test/asset',
          })
        if (String(url).endsWith('/messages')) return Response.json({})
        return new Response('voice note')
      },
    },
  )
  f.rooms.set('whatsapp:GroupOne', 'r1')
  const msg = { group_id: 'GroupOne', from_user_id: 'ZZ.2', timestamp: '1700000000' }
  await signedWhatsApp(f, {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '98' },
              messaging_product: 'whatsapp',
              messages: [
                { ...msg, id: 'a', type: 'audio', audio: { id: '111', mime_type: 'audio/ogg; codecs=opus' } },
                {
                  ...msg,
                  id: 'b',
                  type: 'image',
                  image: { id: '222', mime_type: 'image/jpeg', caption: '@Rally check the photo' },
                },
              ],
            },
          },
        ],
      },
    ],
  })
  assert.deepEqual(urls, [
    'https://graph.facebook.com/v26.0/111?phone_number_id=98',
    'https://lookaside.fbsbx.com/asset',
    'https://graph.facebook.com/v26.0/222?phone_number_id=98',
    'https://graph.facebook.com/v26.0/98/messages',
  ])
  assert.deepEqual(f.events[0].media, [{ name: 'audio.ogg', bytes: Buffer.from('voice note') }])
  assert.deepEqual(f.events[1].media, [{ name: 'image.jpeg' }])
  assert.equal(f.events[1].text, '@Rally check the photo')
  assert.equal(f.events[1].time, 1700000000000)
})

test('Telegram denies pairing on 403 and continues. Protected posts and copied codes stay out of chat', async (t) => {
  const f = fixture(t, TG, {
    fetch: async () => Response.json({ ok: false, error_code: 403 }, { status: 403 }),
  })
  assert.equal((await f.telegram(tgMessage(1, '/pair ' + CODE))).status, 200)
  assert.equal(f.pairs.length, 0)
  assert.equal(f.warnings.length, 1)
  f.rooms.set('telegram:-100888', 'r1')
  await f.telegram(tgMessage(2, 'Restricted', { has_protected_content: true }))
  await f.telegram(tgMessage(3, 'Example command /pair ' + CODE))
  await f.telegram(tgMessage(4, 'Regular post'))
  assert.deepEqual(
    f.events.map((e) => e.id),
    ['4'],
  )
})

test('Unpairing during a Telegram download prevents retention. Interrupted media keeps a name only', async (t) => {
  let disconnect = false
  const f = fixture(t, TG, {
    fetch: async (url) => {
      if (url.endsWith('getFile')) return Response.json({ ok: true, result: { file_path: 'audio/song.ogg' } })
      if (disconnect) {
        f.rooms.clear()
        return new Response('private')
      }
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(Buffer.of(1))
            c.error(new Error('interrupted'))
          },
        }),
      )
    },
  })
  f.rooms.set('telegram:-100888', 'r1')
  const m = tgMessage(5, 'Our voice note', { voice: { file_id: 'audio1' } })
  await f.telegram(m)
  assert.deepEqual(f.events[0].media, [{ name: 'voice.ogg' }])
  disconnect = true
  await f.telegram({ ...m, message_id: 6 })
  assert.equal(f.events.length, 1)
})
