import test from 'node:test'
import assert from 'node:assert/strict'
import { voice, voiceBodyLimit } from '../service/voice.mjs'

const env = { OPENAI_API_KEY: 'synthetic', MAZED_API_KEY: 'test', MAZED_AGENT_ID: 'prj_123456abcdef' }
const session = {
  status: 'active',
  id: 'ses_123456abcdef',
  agent_id: env.MAZED_AGENT_ID,
  join_url: 'https://app.mazed.ai/session/ses_123456abcdef?k=synthetic',
  transcript: [
    { role: 'system', text: 'redact' },
    { role: 'tool', text: 'ignore' },
    { role: 'agent', text: 'Hello', extra: 'redact' },
    { role: 'end_user', text: 'Thanks' },
  ],
}
const owner = { actor: 'casey', room: 'r1' }
const endpoint = 'https://api.mazed.ai/v1/sessions'

test('dictation accepts bounded PCM audio and retries with a second transcription model', async () => {
  const models = []
  const payload = { op: 'transcribe', pcm: Buffer.alloc(32000, 7).toString('base64') }
  const result = await voice(env, payload, async (url, o) => {
    models.push(o.body.get('model'))
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal(o.headers.Authorization, 'Bearer synthetic')
    assert.equal(o.redirect, 'error')
    const wav = Buffer.from(await o.body.get('file').arrayBuffer())
    assert.equal(wav.subarray(0, 4).toString(), 'RIFF')
    assert.equal(wav.readUInt32LE(24), 16000)
    assert.equal(wav.readUInt16LE(22), 1)
    assert.equal(wav.length, 32044)
    if (models.length === 1) return new Response('private provider details', { status: 500 })
    return Response.json({ text: '  Hi Riley  ', extra: 'redact' })
  })
  assert.deepEqual(result, { text: 'Hi Riley' })
  assert.equal(new Set(models).size, 2)
  let calls = 0
  for (const pcm of [
    null,
    '',
    'data:',
    'https://example.test/',
    'a'.repeat(voiceBodyLimit),
    Buffer.alloc(12345).toString('base64'),
  ])
    await assert.rejects(
      voice(env, { op: 'transcribe', pcm }, async () => calls++),
      { publicStatus: 400 },
    )
  assert.equal(calls, 0)
})

test('Mazed gets only the designated agent, never a meeting or caller-selected destination', async () => {
  let runs = 0
  const body = {
    ...owner,
    op: 'mazed',
    meeting_url: 'https://example.test',
    agent_id: 'another',
    text: 'private',
  }
  const { join, call } = await voice(env, body, async (url, o) => {
    runs++
    assert.equal(url, endpoint)
    assert.equal(o.method, 'POST')
    assert.equal(o.redirect, 'error')
    assert.equal(o.headers.Authorization, 'Bearer test')
    assert.deepEqual(JSON.parse(o.body), { agent_id: env.MAZED_AGENT_ID })
    return Response.json(session)
  })
  assert.equal(join, session.join_url)
  for (const op of ['status', 'end']) {
    for (const override of [
      { actor: 'friend' },
      { room: 'r2' },
      { call: { ...call, id: 'ses_123456abcdee' } },
      { call: { ...call, expires: Date.now() - 1 } },
      { call: { ...call, proof: '123' } },
    ])
      await assert.rejects(
        voice(env, { ...owner, op, call, ...override }, async () => runs++),
        { publicStatus: 403 },
      )
  }
  assert.equal(runs, 1)
  const data = await voice(env, { ...owner, op: 'status', call }, async (url, o) => {
    assert.equal(url, endpoint + '/' + session.id)
    assert.equal(o.method, 'GET')
    return Response.json(session)
  })
  assert.deepEqual(data, {
    status: 'active',
    transcript: [
      { role: 'agent', text: 'Hello' },
      { role: 'end_user', text: 'Thanks' },
    ],
  })
  const done = await voice(env, { ...owner, op: 'end', call }, async (url, o) => {
    assert.equal(url, endpoint + '/' + session.id + '/end')
    assert.equal(o.method, 'POST')
    return new Response(null, { status: 204 })
  })
  assert.deepEqual(done, { ended: true })
})

test('Mazed calls fail closed without relaying private upstream errors or retrying session creation', async () => {
  const body = { ...owner, op: 'mazed' }
  let runs = 0
  const upstream = async () => {
    runs++
    return new Response('redact', { status: 401 })
  }
  assert.deepEqual(await voice({}, { op: 'options' }), { mazed: false, openai: false })
  await assert.rejects(voice({}, body, upstream), { publicStatus: 503 })
  await assert.rejects(
    voice(env, body, upstream),
    (e) => e.publicStatus === 503 && !e.message.includes('redact'),
  )
  assert.equal(runs, 1)
  for (const override of [
    { agent_id: 'unexpected' },
    { status: 'failed' },
    { join_url: 'https://evil.example' },
    { meeting: { url: 'https://example.test' } },
  ])
    await assert.rejects(
      voice(env, body, async () => Response.json({ ...session, ...override })),
      { publicStatus: 503 },
    )
})
