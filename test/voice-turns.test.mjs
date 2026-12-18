import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { voice } from '../service/voice.mjs'
import { application } from '../service/http.mjs'
import { Ledger } from '../service/ledger.mjs'
import { createWorkspace } from '../service/workspace.mjs'
import { hostedApi } from '../cloud/http.mjs'

const env = { OPENAI_API_KEY: 'synthetic' }
const turn = {
  op: 'turn',
  room: 'studio',
  actor: 'river',
  nonce: randomUUID(),
  pcm: Buffer.alloc(16000, 7).toString('base64'),
}
const stt = 'https://api.openai.com/v1/audio/transcriptions'
const tts = 'https://api.openai.com/v1/audio/speech'
const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200)])
const text = 'Tell everyone I can make 7'
const preview = { id: 'preview-id', text: 'I can make 7' }
const answer = 'Can I share this with the group?'

test('one spoken turn dispatches only the transcript privately and speaks only the answer', async () => {
  const events = []
  const transport = async (url, request) => {
    events.push({ url, request })
    if (url === stt) return Response.json({ text: ' ' + text + ' ', private: false, extra: 'DO_NOT_FORWARD' })
    return new Response(mp3)
  }
  const dispatch = async (fields) => {
    events.push({ fields })
    return { answer, preview, raw: 'DO_NOT_FORWARD' }
  }
  const result = await voice(env, turn, transport, dispatch)
  assert.deepEqual(result, { text, answer, preview, audio: mp3.toString('base64') })
  assert.deepEqual(
    events.map((item) => item.url || 'dispatch'),
    [stt, 'dispatch', tts],
  )
  assert.deepEqual([...events[0].request.body.keys()].sort(), ['file', 'model'])
  assert.deepEqual(events[1].fields, {
    room: turn.room,
    nonce: 'voice-' + turn.nonce,
    spoken: true,
    private: true,
    text,
  })
  const request = events[2].request
  assert.equal(request.redirect, 'error')
  assert.equal(request.method, 'POST')
  const payload = JSON.parse(request.body)
  assert.equal(payload.input, answer)
  assert.equal(payload.response_format, 'mp3')
  assert.doesNotMatch(request.body, /DO_NOT_FORWARD|I can make 7|preview-id|river|studio/)
})

test('untrusted options, bad nonces and invalid PCM are rejected before contacting a provider', async () => {
  let calls = 0
  const unexpected = async () => calls++
  for (const override of [
    { private: false },
    { spoken: false },
    { text },
    { accountId: 'other' },
    { preview },
    { yes: true },
    { agent_id: 'other' },
    { model: 'other' },
    { voice: 'other' },
    { url: 'https://example.test' },
    { nonce: undefined },
    { nonce: ' ' },
    { nonce: 'x'.repeat(71) },
    { pcm: 'bad' },
    { pcm: '' },
  ])
    await assert.rejects(voice(env, { ...turn, ...override }, unexpected, unexpected), { publicStatus: 400 })
  await assert.rejects(voice({}, turn, unexpected, unexpected), { publicStatus: 503 })
  await assert.rejects(voice(env, turn, unexpected), { publicStatus: 503 })
  assert.equal(calls, 0)
})

test('failed transcription never dispatches, synthesizes or returns provider diagnostics', async () => {
  for (const [response, expected] of [
    [() => new Response('PRIVATE_ERROR', { status: 401 }), 1],
    [() => Response.json({ text: '  ', debug: 'PRIVATE_ERROR' }), 2],
    [() => Response.json({ text: 'bad\0text' }), 2],
    [
      () => {
        throw Error('PRIVATE_ERROR')
      },
      2,
    ],
  ]) {
    const calls = []
    await assert.rejects(
      voice(
        env,
        turn,
        async (url) => {
          calls.push(url)
          return response()
        },
        async () => calls.push('dispatch'),
      ),
      (e) => e.publicStatus === 503 && !e.message.includes('PRIVATE_ERROR'),
    )
    assert.deepEqual(calls, Array(expected).fill(stt))
  }
})

test('speech retries never repeat a private action and preserve the answer when audio is unavailable', async () => {
  const full = '**Reply** https://example.test/PRIVATE_URL ' + 'word '.repeat(180)
  for (const [reply, expected, success] of [
    [(attempt) => (attempt === 1 ? new Response('error', { status: 503 }) : new Response(mp3)), 2, true],
    [() => new Response('PRIVATE_ERROR', { status: 403 }), 1, false],
    [() => new Response('not an audio file '.repeat(10)), 2, false],
    [() => new Response(Buffer.alloc(2 * 1024 * 1024 + 1)), 1, false],
    [
      () => {
        throw Error('PRIVATE_ERROR')
      },
      2,
      false,
    ],
  ]) {
    const requests = []
    let dispatches = 0,
      transcriptions = 0
    const result = await voice(
      env,
      turn,
      async (url, req) => {
        if (url === stt) {
          transcriptions++
          return Response.json({ text })
        }
        requests.push(JSON.parse(req.body))
        return reply(requests.length)
      },
      async () => {
        dispatches++
        return { answer: full, preview }
      },
    )
    assert.deepEqual(result, {
      text,
      answer: full,
      preview,
      audio: success ? mp3.toString('base64') : undefined,
    })
    assert.equal(dispatches, 1)
    assert.equal(transcriptions, 1)
    assert.equal(requests.length, expected)
    assert.equal(new Set(requests.map((r) => r.model)).size, expected)
    for (const request of requests) {
      assert.match(request.input, /^Reply word/)
      assert.doesNotMatch(request.input, /PRIVATE_URL|\*\*/)
      assert(request.input.length <= 700)
    }
  }
})

// Drive the hosted handler with in-memory Requests, actual session cookies and
// an isolated ledger. The only speech provider is a local fetch stand-in.
async function hosted(t) {
  const origin = 'https://rally.example.test'
  const directory = mkdtempSync(join(tmpdir(), 'rally-turn-'))
  const db = new Ledger(directory)
  const config = { ...env, RALLY_PUBLIC_ORIGIN: origin, RALLY_FRONTEND_ORIGIN: origin }
  const offline = async () => assert.fail('Unexpected tool call')
  const rooms = createWorkspace(() => ({ close() {} }), db, config, offline, offline)
  const api = hostedApi({ db, rooms, env: config, computer: offline })
  t.after(() => {
    rooms.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  async function signup(name) {
    const token = await db.authenticate({ name, email: name + '@example.test', password: randomUUID() }, true)
    const me = db.who(token)
    return { token, id: me.id }
  }
  const caller = await signup('River'),
    peer = await signup('Sam')
  const room = db.create(caller.id, 'Studio')
  const other = db.create(caller.id, 'Other')
  db.join(peer.id, db.code(caller.id, room, 'member'))
  const post = async (user, fields = {}, path = 'voice') => {
    const body = { ...(path === 'voice' ? turn : {}), room, actor: user?.id, ...fields }
    const res = await api(
      new Request(origin + '/api/' + path, {
        method: 'POST',
        headers: {
          origin,
          cookie: user ? '__Host-rally=' + user.token : '',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    )
    assert.match(res.headers.get('cache-control'), /no-store/)
    return { status: res.status, data: await res.json() }
  }
  const calls = []
  const provider = { text, spoken: [] }
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push(url)
    provider.beforeResponse?.(url)
    if (url === stt) return Response.json({ text: provider.text })
    if (url === tts) {
      provider.spoken.push(JSON.parse(opts.body).input)
      return new Response(mp3)
    }
    throw Error('Unexpected request')
  })
  return {
    caller,
    peer,
    room,
    other,
    post,
    db,
    calls,
    provider,
    state: (person, id = room) => rooms.state(db.who(person.token), id).room,
  }
}

test('hosted voice isolates members, rejects impersonation, and binds approval to the speaker and room', async (t) => {
  const { caller, peer, other, post, calls, state } = await hosted(t)
  assert.equal((await post(null)).status, 401)
  assert.equal((await post(peer, { actor: caller.id })).status, 409)
  assert.equal((await post(peer, { room: other })).status, 403)
  assert.equal((await post(caller, { private: false })).status, 400)
  assert.deepEqual(calls, [])
  const { status, data } = await post(caller)
  assert.equal(status, 200)
  assert.equal(data.preview.text, preview.text)
  assert.deepEqual(calls, [stt, tts])
  assert.deepEqual(state(caller).messages, [])
  assert.deepEqual(
    state(caller).private.map((m) => m.text),
    [text, answer],
  )
  for (const hidden of [state(peer), state(caller, other)]) {
    assert.deepEqual(hidden.private, [])
    assert.equal(hidden.share, undefined)
    assert(!JSON.stringify(hidden).includes(preview.text))
  }
  const approve = { id: data.preview.id, yes: true }
  assert.equal((await post(peer, approve, 'share')).status, 409)
  assert.equal((await post(caller, { ...approve, room: other }, 'share')).status, 409)
  assert.deepEqual(state(peer).messages, [])
  assert.equal((await post(caller, approve, 'share')).status, 200)
  assert.equal((await post(caller, approve, 'share')).status, 409)
  assert.deepEqual(
    state(peer).messages.map((m) => m.text),
    [preview.text],
  )
})

test('racing and replayed voice nonces have one effect, scoped to the speaker and room', async (t) => {
  const { caller, peer, other, post, calls, state } = await hosted(t)
  const pair = await Promise.all([post(caller), post(caller)])
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409])
  const original = pair.find((r) => r.status === 200).data.preview
  const replay = await post(caller, { nonce: ' ' + turn.nonce + ' ' })
  assert.equal(replay.status, 409)
  assert.deepEqual(Object.keys(replay.data), ['error'])
  assert.deepEqual(calls, [stt, tts])
  assert.deepEqual(
    state(caller).private.map((m) => m.text),
    [text, answer],
  )
  assert.deepEqual(state(caller).share, original)
  for (const copy of [await post(peer), await post(caller, { room: other })]) {
    assert.equal(copy.status, 200)
    assert.notEqual(copy.data.preview.id, original.id)
  }
  assert.deepEqual(state(caller).messages, [])
})

test('local retries release failed transcription, suppress concurrent calls and survive restart', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'rally-local-turn-'))
  const db = new Ledger(directory)
  const token = await db.authenticate(
    { name: 'Sam', email: 'sam@example.test', password: randomUUID() },
    true,
  )
  const actor = db.who(token).id
  const room = db.create(actor, 'Studio')
  db.close()
  const calls = []
  let app, origin
  const entered = Promise.withResolvers()
  const proceed = Promise.withResolvers()
  async function provider(url) {
    calls.push(url)
    if (url === tts) return new Response(mp3)
    if (calls.length === 1) return new Response(null, { status: 401 })
    if (calls.length === 2) {
      entered.resolve()
      await proceed.promise
    }
    return Response.json({ text })
  }
  async function start() {
    app = application({ directory, env, provider })
    origin = await app.listen()
  }
  async function request() {
    const response = await fetch(origin + '/api/voice', {
      method: 'POST',
      headers: { origin, cookie: 'room_session=' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ ...turn, actor, room }),
    })
    await response.body.cancel()
    return response.status
  }
  t.after(async () => {
    proceed.resolve()
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  })
  await start()
  assert.equal(await request(), 503)
  const retry = request()
  assert.equal(
    await Promise.race([entered.promise, retry]),
    undefined,
    'The retry did not reach transcription',
  )
  assert.equal(await request(), 409)
  proceed.resolve()
  assert.equal(await retry, 200)
  await app.close()
  await start()
  assert.equal(await request(), 409)
  assert.deepEqual(calls, [stt, stt, tts])
})

test('authorization is checked again after transcription and after synthesis', async (t) => {
  const { caller, peer, post, calls, provider, db, room } = await hosted(t)
  provider.beforeResponse = (url) => {
    if (url === stt) db.run('DELETE FROM roster WHERE room=? AND person=?', room, peer.id)
  }
  const removed = await post(peer)
  assert.equal(removed.status, 403)
  assert.deepEqual(calls, [stt])
  assert.equal(db.one('SELECT 1 FROM posts WHERE recipient=?', peer.id), undefined)
  provider.beforeResponse = (url) => {
    if (url === tts) db.signOut(caller.token)
  }
  const expired = await post(caller)
  assert.equal(expired.status, 401)
  assert.deepEqual(Object.keys(expired.data), ['error'])
  assert.deepEqual(calls, [stt, stt, tts])
  assert.equal(db.one("SELECT 1 FROM posts WHERE room=? AND recipient=''", room), undefined)
})

test('a spoken spending limit applies only to the caller in this room and stays out of shared activity and synthesis', async (t) => {
  const { caller, peer, post, provider, db, room, other, state, calls } = await hosted(t)
  provider.text = 'Rally, my max is €18. Keep this private.'
  const { status, data } = await post(caller)
  assert.equal(status, 200)
  assert.equal(data.preview, undefined)
  assert.equal(db.prefs(caller.id, room, 'limits').cost, 18)
  assert.equal(db.prefs(caller.id, other, 'limits'), undefined)
  assert.equal(db.prefs(peer.id, room, 'limits'), undefined)
  assert.deepEqual(calls, [stt, tts])
  assert.deepEqual(provider.spoken, [data.answer])
  assert(!data.answer.includes('€18'))
  assert(!JSON.stringify(state(peer)).includes('€18'))
  assert(!JSON.stringify(state(caller, other)).includes('€18'))
  assert.deepEqual(state(caller).messages, [])
})
