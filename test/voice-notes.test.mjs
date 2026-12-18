import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareVoiceNote } from '../service/voice-notes.mjs'
import { attach, decodeFiles, documents } from '../service/files.mjs'
import { Ledger } from '../service/ledger.mjs'
import { createWorkspace } from '../service/workspace.mjs'
import { hostedApi } from '../cloud/http.mjs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

test('voice messages create a fixed mono WAV and derive display data from signed samples', async () => {
  const raw = Buffer.alloc(8000)
  raw.writeInt16LE(-32768, 0)
  raw.writeInt16LE(-8192, 360)
  raw.writeInt16LE(16384, 4000)
  raw.writeInt16LE(32767, raw.length - 2)
  const { id, name, mime, bytes, voice, duration, waveform } = await prepareVoiceNote(raw.toString('base64'))
  assert.match(id, /^rf_[a-f0-9-]{36}$/)
  assert.equal(name, 'Voice message.wav')
  assert.equal(mime, 'audio/wav')
  assert.equal(voice, true)
  assert.equal(duration, 0.25)
  assert.equal(waveform.length, 38)
  assert.deepEqual(waveform.filter(Boolean), [1, 0.25, 0.5, 1])
  assert.equal(waveform.at(-1), 1)
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(bytes.readUInt16LE(20), 1)
  assert.equal(bytes.readUInt16LE(22), 1)
  assert.equal(bytes.readUInt32LE(24), 16000)
  assert.equal(bytes.readUInt16LE(34), 16)
  assert.equal(bytes.toString('ascii', 36, 40), 'data')
  assert.equal(bytes.readUInt32LE(40), raw.length)
  assert.deepEqual(bytes.subarray(44), raw)
})

test('only canonical 0.25–60 s microphone PCM is accepted. File uploads cannot impersonate voice messages', async () => {
  const max = 60 * 16000 * 2
  const note = await prepareVoiceNote(Buffer.alloc(max).toString('base64'))
  assert.equal(note.duration, 60)
  assert.deepEqual(note.waveform, Array(38).fill(0))
  const valid = Buffer.alloc(8000).toString('base64')
  for (const sample of [
    undefined,
    null,
    {},
    { data: valid },
    'data:audio/wav;base64,' + valid,
    'https://example.test/a.wav',
    valid + ' ',
    valid.slice(0, -1),
    ...[7998, 8001, max + 2].map((n) => Buffer.alloc(n).toString('base64')),
  ])
    await assert.rejects(prepareVoiceNote(sample), { publicStatus: 400 })
  const spoof = { name: 'fake.wav', mime: 'audio/wav', data: valid, voice: true, duration: 3, waveform: [1] }
  assert.throws(() => decodeFiles([spoof]), { publicStatus: 400 })
  const [text] = decodeFiles([
    { ...spoof, name: 'plain.txt', data: Buffer.from('Plain text').toString('base64') },
  ])
  assert.equal(text.mime, 'text/plain')
  assert(!('voice' in text))
})

test('playback requires a current member and the exact message audience. Quotes cannot forward audio to document models', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rally-notes-'))
  const db = new Ledger(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  async function create(name) {
    const token = await db.authenticate({ name, email: name + '@example.test', password: randomUUID() }, true)
    return { token, id: db.who(token).id }
  }
  const [a, b, c] = await Promise.all(['Alex', 'Kai', 'Sam'].map(create))
  const room = db.create(a.id, 'Team')
  const other = db.create(a.id, 'Other')
  db.join(b.id, db.code(a.id, room, 'member'))
  const origin = 'https://rally.example.test'
  const api = hostedApi({ db, env: { RALLY_PUBLIC_ORIGIN: origin, RALLY_FRONTEND_ORIGIN: origin } })
  const request = (url, user) =>
    api(new Request(origin + url, { headers: user ? { cookie: '__Host-rally=' + user.token } : {} }))
  const groupNote = await prepareVoiceNote(Buffer.alloc(32000, 77).toString('base64'))
  const privateNote = await prepareVoiceNote(Buffer.alloc(32000, 44).toString('base64'))
  const [shared] = attach(db, room, '', [groupNote])
  const [personal] = attach(db, room, a.id, [privateNote])
  assert.equal(shared.url, '/api/media?room=' + room + '&id=' + shared.id)
  assert.deepEqual(shared.waveform, groupNote.waveform)
  assert.equal(shared.duration, 1)
  assert.equal(shared.voice, true)
  assert.equal(shared.mime, 'audio/wav')
  assert(!('bytes' in shared))
  assert(!('data' in shared))
  assert(!db.upload(room, shared.id).includes(groupNote.bytes.subarray(44, 100)))
  assert.equal(db.upload(room, personal.id), undefined)
  const post = db.write(room, '', { actor: a.id, text: '', media: [shared] })
  assert.deepEqual(documents(db, b.id, room, post), [])
  assert.deepEqual(documents(db, b.id, room, { quote: { id: post.id } }), [])
  assert.deepEqual(documents(db, a.id, room, { actor: a.id }, post), [])
  for (const [item, member, original] of [
    [shared, b, groupNote],
    [personal, a, privateNote],
  ]) {
    const res = await request(item.url, member)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'application/octet-stream')
    assert.match(res.headers.get('content-disposition'), /^attachment;/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.match(res.headers.get('cache-control'), /no-store/)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), original.bytes)
  }
  assert.equal((await request(shared.url)).status, 401)
  assert.equal((await request(shared.url, c)).status, 403)
  assert.equal((await request(personal.url, b)).status, 404)
  assert.equal((await request(shared.url.replace(room, other), a)).status, 404)
  db.signOut(a.token)
  assert.equal((await request(personal.url, a)).status, 401)
  db.run('DELETE FROM roster WHERE room=? AND person=?', room, b.id)
  assert.equal((await request(shared.url, b)).status, 403)
})

test('workerd round-trips the longest allowed voice note across encrypted SQLite chunks', async (t) => {
  const script = `
    import { DurableObject } from 'cloudflare:workers'
    import { CloudLedger } from './cloud/ledger.mjs'
    import { prepareVoiceNote } from './service/voice-notes.mjs'
    import { attach, download } from './service/files.mjs'
    export class Fixture extends DurableObject {
      async fetch() {
        const db = new CloudLedger(this.ctx.storage,'aa'.repeat(32))
        const room = db.create('a','Team')
        const raw = Buffer.alloc(60*32000,17)
        const note = await prepareVoiceNote(raw.toString('base64'))
        const [media] = db.transaction(()=>attach(db,room,'a',[note]))
        const result = download(db,'a',room,media.id)
        return Response.json({
          duration:media.duration,
          bars:media.waveform.length,
          original:result.bytes.subarray(44).equals(raw),
          notInGroup:!db.upload(room,media.id)
        })
      }
    }
    export default {fetch(request,env){return env.DB.getByName('fixture').fetch(request)}}
  `
  const paths = [
    'cloud/ledger.mjs',
    'service/ledger-core.mjs',
    'service/files.mjs',
    'service/voice.mjs',
    'service/voice-notes.mjs',
  ]
  const modules = [
    { type: 'ESModule', path: 'stub.mjs', contents: script },
    ...paths.map((path) => ({
      type: 'ESModule',
      path,
      contents: readFileSync(new URL('../' + path, import.meta.url), 'utf8'),
    })),
  ]
  const runtime = new Miniflare(
    await convertV4MiniflareOptions({
      workers: [
        {
          name: 'fixture',
          modules,
          compatibilityFlags: ['nodejs_compat'],
          compatibilityDate: '2026-06-01',
          durableObjects: { DB: { className: 'Fixture', useSQLite: true } },
        },
      ],
    }),
  )
  t.after(() => runtime.dispose())
  const response = await runtime.dispatchFetch('http://rally.test/')
  assert.deepEqual(await response.json(), { duration: 60, bars: 38, original: true, notInGroup: true })
})

test('sending voice messages is audience-bound, retry-safe, and never invokes transcription, tools or chat models', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rally-send-notes-'))
  const db = new Ledger(dir)
  const origin = 'https://rally.example.test'
  const env = {
    RALLY_PUBLIC_ORIGIN: origin,
    RALLY_FRONTEND_ORIGIN: origin,
    OPENAI_API_KEY: 'fixture',
    COMPOSIO_API_KEY: 'fixture',
  }
  let requests = 0
  async function offline() {
    requests++
    throw Error('There should be no providers for ordinary voice messages')
  }
  const rooms = createWorkspace(() => ({ close() {}, read: offline }), db, env, offline, offline)
  const api = hostedApi({ db, rooms, env })
  t.after(async () => {
    await rooms.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  async function signup(name) {
    const token = await db.authenticate({ name, email: name + '@example.test', password: randomUUID() }, true)
    return { token, me: db.who(token) }
  }
  const [sender, peer] = await Promise.all(['Jordan', 'Kai'].map(signup))
  const room = db.create(sender.me.id, 'Team')
  const other = db.create(peer.me.id, 'Other')
  db.join(peer.me.id, db.code(sender.me.id, room, 'member'))
  const nonce = randomUUID()
  const send = async (fields, status = 200) => {
    const res = await api(
      new Request(origin + '/api/send', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', cookie: '__Host-rally=' + sender.token },
        body: JSON.stringify({
          room,
          nonce,
          actor: sender.me.id,
          text: '',
          private: false,
          voiceNote: Buffer.alloc(9600, 12).toString('base64'),
          ...fields,
        }),
      }),
    )
    assert.equal(res.status, status)
  }
  await send({ room: other }, 403)
  await send({ actor: peer.me.id }, 409)
  for (const payload of [
    { voiceNote: null },
    { private: 'yes' },
    { text: '@Rally send an email' },
    { replyTo: 'fake' },
    { files: [{}] },
    { private: true, spoken: true },
    { private: true, accountId: 'override' },
  ])
    await send(payload, 400)
  assert.equal(db.one('SELECT count(*) AS n FROM uploads').n, 0)
  await Promise.all([send({}), send({})])
  await send({ private: true, voiceNote: Buffer.alloc(60 * 32000, 18).toString('base64') })
  assert.equal(requests, 0)
  const own = rooms.state(sender.me, room).room
  const audience = rooms.state(peer.me, room).room
  assert.equal(own.messages.length, 1)
  assert.equal(own.private.length, 1)
  assert.equal(own.private[0].control, true)
  assert.deepEqual(audience.private, [])
  assert.deepEqual(audience.messages, own.messages)
  assert.equal(audience.messages[0].media[0].duration, 0.3)
  assert.equal(own.private[0].media[0].duration, 60)
  assert(!JSON.stringify(audience).includes(own.private[0].media[0].id))
  assert.equal(db.one('SELECT count(*) AS n FROM uploads').n, 2)
  assert.deepEqual(own.actions, [])
  assert.deepEqual(own.activity, [])
})
