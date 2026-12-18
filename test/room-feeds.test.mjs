import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../service/http.mjs'

async function roomServer(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-room-feeds-'))
  const signingKey = randomBytes(32)
  const chat = randomUUID()
  const line = '+12025550180'
  const admin = '+12025550181'
  const participant = '+12025550182'
  const config = {
    LINQ_API_TOKEN: randomUUID(),
    LINQ_WEBHOOK_SECRET: 'whsec_' + signingKey.toString('base64'),
    LINQ_PHONE_NUMBER: line,
    LINQ_PAIR_ADMINS: admin,
  }
  const composio = randomUUID()
  const sent = []
  let server,
    base,
    appCalls = 0

  function checkPrivate(data) {
    const serialized = JSON.stringify(data)
    for (const value of [...Object.values(config), participant, composio, chat]) {
      assert.ok(!serialized.includes(value), 'Channel credentials or sender details were disclosed')
    }
  }

  async function restart(configured = true) {
    if (server) await server.close()
    server = application({
      directory,
      env: { COMPOSIO_API_KEY: composio, ...(configured ? config : {}), LINQ_HISTORY_LIMIT: '0' },
      async appTransport() {
        appCalls++
        throw Error('Personal apps must stay inaccessible to group senders')
      },
      transport: {
        async fetch(url, opts) {
          sent.push({ url: String(url), method: opts.method, body: JSON.parse(opts.body) })
          return Response.json({ id: randomUUID() })
        },
      },
    })
    base = await server.listen()
  }
  t.after(async () => {
    await server.close()
    rmSync(directory, { recursive: true, force: true })
    assert.equal(appCalls, 0, 'A request reached Composio')
  })
  await restart(false)

  async function api(path, body, cookie = '', status = 200) {
    const response = await fetch(base + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin: base, cookie, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    assert.equal(response.status, status, path)
    const result = await response.json()
    checkPrivate(result)
    return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }

  async function signup(name) {
    const { cookie } = await api('signup', { name, email: name + '@example.test', password: randomUUID() })
    const { result } = await api('state', undefined, cookie)
    assert.equal(result.room, undefined)
    return {
      post: async (path, body, status) =>
        (await api(path, { ...body, actor: result.me.id }, cookie, status)).result,
      read: async (room) => (await api('state?room=' + room, undefined, cookie)).result.room,
    }
  }
  const owner = await signup('Owner')
  const member = await signup('Member')
  const { room } = await owner.post('create', { name: 'Test group' })
  await member.post('join', await owner.post('invite', { room }))

  // Preserve the original wire bytes. A new signature may accompany a retry.
  function event(value, sender = participant) {
    return {
      api_version: 'v3',
      webhook_version: '2026-02-03',
      event_type: 'message.received',
      event_id: randomUUID(),
      data: {
        id: randomUUID(),
        sent_at: new Date().toISOString(),
        direction: 'inbound',
        service: 'iMessage',
        chat: { id: chat, is_group: true, owner_handle: { handle: line, is_me: true } },
        sender_handle: { handle: sender, is_me: false },
        parts: [{ type: 'text', value }],
      },
    }
  }
  async function deliver(message, expected = 200, tamper = false) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const raw = JSON.stringify(message, null, 2)
    const signature = createHmac('sha256', signingKey)
      .update([message.event_id, timestamp, raw].join('.'))
      .digest('base64')
    const response = await fetch(base + '/hooks/linq?version=2026-02-03', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': message.event_id,
        'webhook-timestamp': timestamp,
        'webhook-signature': 'v1,' + signature,
      },
      body: tamper ? raw + ' ' : raw,
    })
    assert.equal(response.status, expected)
    checkPrivate(await response.text())
  }
  return {
    owner,
    member,
    room,
    chat,
    admin,
    sent,
    deliver,
    event,
    restart,
    checkPrivate,
    appCalls: () => appCalls,
    anonymous: async () => (await api('state?room=' + room)).result,
  }
}

test('HTTP Linq setup is owner-only and a disabled endpoint refuses signed deliveries', async (t) => {
  const f = await roomServer(t)
  const guest = await f.anonymous()
  assert.equal(guest.me, null)
  assert.equal(guest.room, undefined)
  assert.deepEqual(guest.groups, [])
  assert.doesNotMatch(JSON.stringify(guest), /linq|whatsapp/i)
  const state = await f.owner.read(f.room)
  assert.deepEqual(state.linq, {
    configured: false,
    missing: ['LINQ_API_TOKEN', 'LINQ_WEBHOOK_SECRET', 'LINQ_PHONE_NUMBER', 'LINQ_PAIR_ADMINS'],
  })
  assert.equal((await f.member.read(f.room)).linq, undefined)
  await f.deliver(f.event('@Rally check the group'), 404)
  assert.deepEqual((await f.member.read(f.room)).messages, [])
  assert.equal(f.sent.length, 0)
})

test('Signed Linq group delivery pairs once, stays silent until a prefix, survives replay and cannot read personal apps', async (t) => {
  const f = await roomServer(t)
  await f.restart()
  const { owner, member, room, sent, deliver, event } = f
  assert.deepEqual((await owner.read(room)).linq, { configured: true, missing: [] })
  assert.equal((await member.read(room)).linq, undefined)
  await member.post('pair', { room, platform: 'linq' }, 403)
  const { code } = await owner.post('pair', { room, platform: 'linq' })
  const pair = event('/pair ' + code, f.admin)
  await deliver(pair, 403, true)
  await deliver(event('/pair ' + code))
  await deliver(event('@Rally tasks'))
  assert.deepEqual((await member.read(room)).channels, [])
  await deliver(pair)
  await deliver(pair)
  const paired = await member.read(room)
  assert.deepEqual(
    paired.channels.map((c) => c.platform),
    ['linq'],
  )
  assert.deepEqual(paired.messages, [])

  const quiet = event('Please ask @Rally later about the projector')
  await deliver(quiet)
  await deliver(quiet)
  const visible = await member.read(room)
  assert.deepEqual(
    visible.messages.map((m) => [m.platform, m.text]),
    [['linq', quiet.data.parts[0].value]],
  )
  assert.equal(sent.length, 0)
  const task = event('@Rally task: Test the projector')
  await Promise.all([deliver(task), deliver(task)])
  await f.restart()
  await deliver({ ...task, event_id: randomUUID() })
  const result = await member.read(room)
  assert.deepEqual(
    result.tasks.map((item) => item.text),
    ['Test the projector'],
  )
  assert.deepEqual(
    result.messages.map((m) => m.text),
    [quiet.data.parts[0].value, task.data.parts[0].value, 'Added to our checklist.'],
  )
  assert.equal(sent.length, 1)
  assert.equal(sent[0].method, 'POST')
  assert.equal(sent[0].url, 'https://api.linqapp.com/api/partner/v3/chats/' + f.chat + '/messages')
  assert.deepEqual(sent[0].body.message.parts, [{ type: 'text', value: 'Added to our checklist.' }])
  assert.ok(sent[0].body.message.idempotency_key.includes(task.data.id))

  const privateMarker = randomUUID()
  await owner.post('send', {
    room,
    private: true,
    nonce: randomUUID(),
    text: 'My budget is €17. Keep this private. ' + privateMarker,
  })
  assert.equal(f.appCalls(), 0)
  await deliver(event('@Rally how many unread Gmail messages?'))
  assert.equal(f.appCalls(), 0)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].url, sent[0].url)
  const shared = await member.read(room)
  const answer = sent[1].body.message.parts[0].value
  // The transport escapes handles so a recap cannot notify another user.
  assert.equal(shared.messages.at(-1).text.replaceAll('@', '@\u200b'), answer)
  assert.equal(shared.messages.at(-1).bot, true)
  assert.doesNotMatch(answer, /Unread inbox messages\s*·|€17/)
  assert.ok(!JSON.stringify([shared, answer]).includes(privateMarker))
  f.checkPrivate(answer)
  assert.equal((await f.anonymous()).room, undefined)
})
