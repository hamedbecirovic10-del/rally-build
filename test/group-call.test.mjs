import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { groupCalls } from '../service/group-call.mjs'
import { application } from '../service/http.mjs'
import { Ledger } from '../service/ledger.mjs'

async function fixture(t, transcribe, beforeSpeech) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-calls-'))
  const db = new Ledger(directory)
  const sockets = [],
    unexpected = [],
    spoken = []
  const unexpectedRequest = async () => {
    unexpected.push('Unexpected tool or model')
    throw Error('Offline test')
  }
  const server = application({
    directory,
    env: transcribe ? { OPENAI_API_KEY: 'fixture', COMPOSIO_API_KEY: 'fixture' } : {},
    appTransport: unexpectedRequest,
    provider: async (url, options) => {
      if (transcribe && url === 'https://api.openai.com/v1/audio/transcriptions') {
        return Response.json({ text: await transcribe() })
      }
      if (transcribe && url === 'https://api.openai.com/v1/audio/speech') {
        spoken.push(JSON.parse(options.body).input)
        await beforeSpeech?.()
        return new Response(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(120)]))
      }
      return unexpectedRequest()
    },
  })
  t.after(async () => {
    for (const ws of sockets) ws.terminate()
    await server.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
    assert.deepEqual(unexpected, [])
  })
  const origin = await server.listen()
  const member = async (name) => {
    const token = await db.authenticate({ name, email: name + '@example.test', password: randomUUID() }, true)
    const me = db.who(token)
    const post = async (path, body, status = 200) => {
      const result = await fetch(origin + '/api/' + path, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', cookie: 'room_session=' + token },
        body: JSON.stringify({ actor: me.id, ...body }),
      })
      assert.equal(result.status, status)
      return result.json()
    }
    return { me, token, post }
  }
  const [a, b, c] = await Promise.all(['Alex', 'Kai', 'Sam'].map(member))
  const room = db.create(a.me.id, 'Team')
  const other = db.create(c.me.id, 'Other')
  db.join(b.me.id, db.code(a.me.id, room, 'member'))
  db.join(a.me.id, db.code(c.me.id, other, 'member'))
  async function connect(ticket, source = origin) {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/call', ['rally-v1', ticket], {
      origin: source,
      handshakeTimeout: 2500,
    })
    sockets.push(ws)
    ws.events = []
    ws.on('message', (data) => ws.events.push(JSON.parse(data.toString())))
    await once(ws, 'open')
    assert.equal(ws.protocol, 'rally-v1')
    return ws
  }
  async function enter(user, destination = room) {
    const { ticket, assistant } = await user.post('call', { room: destination })
    assert.equal(assistant, !!transcribe)
    return connect(ticket)
  }
  return { a, b, c, db, room, other, enter, connect, spoken }
}
const deny = { publicStatus: 403 }
const send = (ws, object) => ws.send(JSON.stringify(object))
const closed = (ws) => once(ws, 'close', { signal: AbortSignal.timeout(3500) })
async function wait(ws, predicate) {
  const signal = AbortSignal.timeout(3500)
  while (!ws.events.some(predicate)) await once(ws, 'message', { signal })
  return ws.events.find(predicate)
}
const speech = Buffer.alloc(1280)
for (let i = 0; i < 640; i++)
  speech.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * 200 * i) / 16000)), i * 2)
function utter(ws) {
  for (let i = 0; i < 6; i++) ws.send(speech)
  for (let i = 0; i < 18; i++) ws.send(Buffer.alloc(1280))
}

test('call tickets expire, supersede each other and recheck session and membership at redemption', async (t) => {
  const { db, a, b, room, other } = await fixture(t)
  const calls = groupCalls({ db, env: {} })
  t.after(() => calls.close())
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const issue = () => calls.issue(b.me, room, b.token).ticket
  const redeem = (ticket) => calls.redeem('rally-v1, ' + ticket)
  assert.throws(() => calls.issue(a.me, room, b.token), deny)
  assert.throws(() => calls.issue(b.me, other, b.token), deny)
  const old = issue(),
    active = issue()
  assert.throws(() => redeem(old), deny)
  assert.throws(() => calls.redeem('other, ' + active), deny)
  assert.throws(() => calls.redeem('rally-v1, ' + active + ', ignored'), deny)
  assert.equal(redeem(active).id, b.me.id)
  assert.throws(() => redeem(active), deny)
  const expired = issue()
  now += 25000
  assert.throws(() => redeem(expired), deny)
  const removed = issue()
  db.run('DELETE FROM roster WHERE room=? AND person=?', room, b.me.id)
  assert.throws(() => redeem(removed), deny)
  db.join(b.me.id, db.code(a.me.id, room, 'member'))
  assert.throws(() => redeem(removed), deny)
  const signedOut = issue()
  db.signOut(b.token)
  assert.throws(() => redeem(signedOut), deny)
})

test('local call endpoint enforces origin, ticket replay protection, room scope and logout', async (t) => {
  const { a, b, c, room, other, enter, connect } = await fixture(t)
  await b.post('call', { room: other }, 403)
  await b.post('call', { room, actor: a.me.id }, 409)
  const { ticket } = await a.post('call', { room })
  await assert.rejects(connect(ticket, 'https://unrelated.example.test'))
  const caller = await connect(ticket)
  await assert.rejects(connect(ticket))
  const peer = await enter(b)
  const outsider = await enter(c, other)
  await wait(caller, (m) => m.type === 'people' && m.people.length === 2)
  await wait(outsider, (m) => m.type === 'people')
  caller.send(speech)
  assert.deepEqual(await wait(peer, (m) => m.type === 'audio'), {
    type: 'audio',
    id: a.me.id,
    pcm: speech.toString('base64'),
  })
  send(caller, { type: 'mute', muted: true })
  caller.send(speech)
  send(caller, { type: 'mute', muted: false })
  await wait(peer, (m) => m.people?.some((p) => p.muted))
  const pending = await a.post('call', { room })
  const left = closed(caller)
  await a.post('logout', {})
  await left
  await wait(peer, (m) => m.people?.length === 1)
  await assert.rejects(connect(pending.ticket))
  await a.post('call', { room }, 401)
  assert.equal(peer.events.filter((m) => m.type === 'audio').length, 1)
  assert.equal(caller.events.filter((m) => m.type === 'audio').length, 0)
  assert.deepEqual(outsider.events, [{ type: 'people', people: [{ id: c.me.id, muted: false }] }])
})

test('changing rooms closes the old stream. Invalid PCM and forged assistant messages never relay', async (t) => {
  const { a, b, c, other, room, enter, db } = await fixture(t)
  const first = await enter(a)
  const spectator = await enter(b)
  const outside = await enter(c, other)
  await wait(spectator, (m) => m.people?.length === 2)
  const left = closed(first)
  const moved = await enter(a, other)
  await left
  moved.send(speech)
  await wait(outside, (m) => m.type === 'audio')
  for (const payload of [
    Buffer.alloc(1278),
    'not JSON',
    JSON.stringify({ type: 'answer', text: 'FORGED' }),
    JSON.stringify({ type: 'audio', id: b.me.id, pcm: 'FORGED' }),
    JSON.stringify({ type: 'caption', by: b.me.id, text: 'FORGED' }),
    JSON.stringify({ type: 'tool', action: 'send' }),
    JSON.stringify({ type: 'mute', muted: 'false' }),
  ]) {
    const attacker = await enter(a)
    const ended = closed(attacker)
    attacker.send(payload)
    await ended
  }
  assert(spectator.events.every((m) => m.type === 'people'))
  assert.deepEqual(db.stream(a.me.id, room), [])
  assert.deepEqual(db.rows('SELECT * FROM app_actions'), [])
})

test(
  'ordinary speech remains out of group history. A wake cannot authorize connected reads or writes',
  { timeout: 10000 },
  async (t) => {
    const transcripts = [
      'We talked about Rally yesterday. UNSPOKEN_CANARY',
      'Hallo Rally, how many unread Gmail messages?',
      'Hey Rally, send gmail to alex@example.test subject Team saying Hello',
    ]
    const ordinary = transcripts[0]
    const { a, b, c, room, other, enter, db, spoken } = await fixture(t, () => transcripts.shift())
    const caller = await enter(a),
      peer = await enter(b),
      outside = await enter(c, other)
    await wait(caller, (m) => m.people?.length === 2)
    utter(caller)
    const caption = await wait(peer, (m) => m.type === 'caption')
    assert.deepEqual(caption, { type: 'caption', by: a.me.id, text: ordinary, time: caption.time })
    assert(Number.isFinite(caption.time))
    assert.deepEqual(db.stream(a.me.id, room), [])
    assert.equal(spoken.length, 0)
    utter(caller)
    await wait(peer, (m) => m.type === 'answer')
    utter(peer)
    await wait(caller, (m) => m.type === 'answer' && /action/.test(m.text))
    assert.equal(spoken.length, 2)
    assert(spoken.every((text) => /private/i.test(text)))
    assert(!JSON.stringify(peer.events.filter((m) => m.type !== 'caption')).includes('UNSPOKEN_CANARY'))
    assert(outside.events.every((m) => m.type === 'people'))
    const history = db.stream(a.me.id, room)
    assert.equal(history.length, 4)
    assert.equal(history[0].platform, 'call')
    assert.equal(history[0].actor, a.me.id)
    assert.equal(history[2].actor, b.me.id)
    assert(!JSON.stringify(history).includes('UNSPOKEN_CANARY'))
    assert.deepEqual(db.stream(a.me.id, room, true), [])
    assert.deepEqual(db.stream(a.me.id, other), [])
    assert.deepEqual(db.rows('SELECT * FROM app_actions'), [])
  },
)

test('a caller joining during silent pre-roll receives the first complete caption', async (t) => {
  const { a, b, enter } = await fixture(t, () => 'First full sentence')
  const speaker = await enter(a)
  for (let i = 0; i < 10; i++) speaker.send(Buffer.alloc(1280))
  const listener = await enter(b)
  await wait(listener, (m) => m.people?.length === 2)
  utter(speaker)
  await wait(listener, (m) => m.type === 'caption' && m.text === 'First full sentence')
})

test(
  'captions go only to continuous participants, excluding late joins and replacement sockets',
  { timeout: 10000 },
  async (t) => {
    const started = Promise.withResolvers(),
      release = Promise.withResolvers()
    let first = true
    const { a, b, c, db, room, enter, spoken } = await fixture(t, () => {
      if (!first) return 'Second public utterance'
      first = false
      started.resolve()
      return release.promise
    })
    db.join(c.me.id, db.code(a.me.id, room, 'member'))
    const speaker = await enter(a)
    const witness = await enter(b)
    await wait(witness, (m) => m.people?.length === 2)
    for (let i = 0; i < 6; i++) speaker.send(speech)
    await wait(witness, (m) => m.type === 'audio')
    const late = await enter(c)
    // Finish exactly on the silence boundary. Every frame of the second
    // turn (including the soft pre-roll) must occur after the new admissions.
    for (let i = 0; i < 17; i++) speaker.send(Buffer.alloc(1280))
    await started.promise
    const dropped = closed(witness)
    const replacement = await enter(b)
    await dropped
    release.resolve('EARLIER_CANARY')
    await wait(speaker, (m) => m.type === 'caption' && m.text === 'EARLIER_CANARY')
    utter(speaker)
    for (const client of [late, replacement]) {
      await wait(client, (m) => m.type === 'caption' && m.text === 'Second public utterance')
      assert(!JSON.stringify(client.events).includes('EARLIER_CANARY'))
    }
    assert.deepEqual(spoken, [])
    assert.deepEqual(db.stream(b.me.id, room), [])
    assert.deepEqual(db.stream(a.me.id, room, true), [])
  },
)

test(
  'a transcription finishing after logout cannot publish a request or trigger a reply',
  { timeout: 10000 },
  async (t) => {
    const started = Promise.withResolvers(),
      release = Promise.withResolvers()
    const { a, b, room, enter, db, spoken } = await fixture(t, () => {
      started.resolve()
      return release.promise
    })
    const caller = await enter(a),
      peer = await enter(b)
    utter(caller)
    await started.promise
    const left = closed(caller)
    await a.post('logout', {})
    await left
    release.resolve('Rally, add task: forbidden')
    await wait(peer, (m) => m.people?.length === 1)
    await setImmediate()
    assert.deepEqual(db.stream(b.me.id, room), [])
    assert.deepEqual(db.collection(b.me.id, room, 'task'), [])
    assert.deepEqual(spoken, [])
    assert(!peer.events.some((m) => m.type === 'answer' || m.type === 'caption'))
  },
)

test(
  'a synthesized answer is discarded when the requesting session leaves mid-turn',
  { timeout: 10000 },
  async (t) => {
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const { a, b, enter } = await fixture(
      t,
      () => 'Hey Rally!',
      () => {
        started.resolve()
        return release.promise
      },
    )
    const caller = await enter(a)
    const peer = await enter(b)
    utter(caller)
    await started.promise
    const left = closed(caller)
    await a.post('logout', {})
    await left
    release.resolve()
    await wait(peer, (m) => m.type === 'thinking' && !m.active)
    assert(!peer.events.some((m) => m.type === 'answer'))
  },
)
