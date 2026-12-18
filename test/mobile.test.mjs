import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../service/http.mjs'

async function serve(t, env = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-mobile-'))
  const app = application({ directory, env, provider: assert.fail })
  const base = await app.listen()
  t.after(async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return () => {
    let cookie = ''
    return async (path, body, tag) => {
      const result = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie,
          origin: base,
          'content-type': 'application/json',
          ...(tag ? { 'If-None-Match': tag } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (result.headers.has('set-cookie')) cookie = result.headers.get('set-cookie').split(';')[0]
      return result
    }
  }
}

test('mobile overview stays membership-scoped, contains no private content and revalidates the session', async (t) => {
  const client = await serve(t)
  const owner = client()
  const member = client()
  async function signup(call, name) {
    await call('signup', { name, email: name + '@team.test', password: randomUUID() })
    return (await (await call('state')).json()).me.id
  }
  assert.equal((await owner('preview', {})).status, 404)
  const actor = await signup(owner, 'Alex')
  const guest = await signup(member, 'Kim')
  const { room } = await (await owner('create', { actor, name: 'Dinner' })).json()
  await owner('create', { actor, name: 'Unrelated' })
  const { code } = await (await owner('invite', { actor, room })).json()
  await member('join', { actor: guest, code })
  await owner('task', { actor, room, text: 'Take notes' })
  await owner('send', {
    actor,
    room,
    text: '@Rally find 30 minutes tomorrow',
    nonce: randomUUID(),
    private: false,
  })
  await owner('send', {
    actor,
    room,
    text: 'Tell them I can make 7 because of work-marker',
    nonce: randomUUID(),
    private: true,
  })
  const path = 'state?overview=1'
  const first = await member(path)
  assert.equal(first.headers.get('cache-control'), 'no-store')
  const tag = first.headers.get('etag')
  assert.ok(tag)
  const state = await first.json()
  assert.equal(state.room, undefined)
  assert.doesNotMatch(JSON.stringify(state), /Unrelated|work-marker|sources|activity/)
  assert.equal(state.groups.length, 1)
  assert.equal(state.groups[0].plan.canVote, true)
  const task = state.groups[0].tasks[0]
  assert.equal(task.text, 'Take notes')
  assert.equal((await member(path, null, tag)).status, 304)
  await owner('task', { actor, room, id: task.id, done: true })
  const changed = await member(path, null, tag)
  assert.equal((await changed.json()).groups[0].tasks[0].done, true)
  await member('logout', { actor: guest })
  const signedOut = await member(path, null, changed.headers.get('etag'))
  assert.equal(signedOut.status, 200)
  assert.deepEqual((await signedOut.json()).groups, [])
})

test('personal preview is opt-in, isolated per browser and cannot use live providers', async (t) => {
  const client = await serve(t, {
    RALLY_MOBILE_PREVIEW: '1',
    RALLY_CHROME_PATH: process.env.RALLY_CHROME_PATH,
    OPENAI_API_KEY: 'fake',
  })
  const first = client(),
    second = client()
  assert.equal((await (await first('state')).json()).me, null)
  for (const call of [first, second]) assert.equal((await call('preview', {})).status, 200)
  assert.equal((await first('preview', {})).status, 409)
  const a = await (await first('state')).json()
  const b = await (await second('state')).json()
  assert.equal(a.guest, true)
  assert.equal(a.model, 'Local')
  assert.notEqual(a.me.id, b.me.id)
  assert.equal(a.groups.length, 5)
  assert.equal((await second('state?room=' + a.groups[0].id)).status, 403)
  assert.equal(a.groups.find((g) => g.name === 'Dinner crew').plan.canVote, true)
  assert.equal(a.groups.find((g) => g.name === 'Launch crew').plan.status, 'approved')
  const trip = a.groups.find((g) => g.name === 'Summer trip')
  assert.equal(trip.memoryPreview, true)
  const actor = a.me.id
  const map = { room: trip.id, actor, private: false }
  assert.equal((await (await first('memory', map)).json()).cards.length, 44)
  assert.equal((await second('memory', { ...map, actor: b.me.id })).status, 404)
  assert.equal((await first('invite', map)).status, 403)
  assert.equal((await first('invite', { ...map, reusable: true })).status, 403)
  assert.equal((await first('pair', { ...map, platform: 'telegram' })).status, 403)
  const question = { ...map, text: '@Rally Where do we meet for the ferry?', nonce: randomUUID() }
  await first('send', question)
  const seeded = (await (await first('state?room=' + trip.id)).json()).room
  assert.equal(seeded.memoryPreview, true)
  assert.match(seeded.messages.at(-1).text, /Pier 7/)
  assert.ok(seeded.messages.at(-1).memory.sources.length)
  const { room } = await (await first('create', { actor, name: 'Ordinary group' })).json()
  await first('send', { ...question, room })
  const ordinary = (await (await first('state?room=' + room)).json()).room
  assert.equal(ordinary.memoryPreview, undefined)
  assert.equal(ordinary.messages.at(-1).memory, undefined)
  assert.equal((await first('memory', { ...map, room })).status, 404)
  assert.equal((await first('invite', { actor, room })).status, 200)
  const sample = await (await first('meetupDemo', { actor })).json()
  assert.equal(sample.view.sample, true)
  assert.equal(sample.view.members.length, 5)
  assert.equal((await first('invite', { actor, room: sample.room })).status, 403)
  assert.equal((await first('memory', { ...map, room: sample.room })).status, 404)

  const imposter = client()
  const email = 'alex@preview.rally.invalid'
  await imposter('signup', { name: 'Alex', email, password: randomUUID() })
  const account = await (await imposter('state')).json()
  assert.equal(account.guest, false)
  for (const action of ['memoryDemo', 'meetupDemo'])
    assert.equal((await imposter(action, { actor: account.me.id })).status, 403)
})

test('local rehearsal cannot activate with a public origin or live mode', async (t) => {
  for (const options of [{ RALLY_PUBLIC_ORIGIN: 'https://rally.example.test' }, { RALLY_DEMO: '0' }]) {
    const client = await serve(t, { RALLY_MOBILE_PREVIEW: '1', ...options })
    const call = client()
    assert.equal((await (await call('state')).json()).preview, undefined)
    assert.equal((await call('preview', {})).status, 404)
  }
})
