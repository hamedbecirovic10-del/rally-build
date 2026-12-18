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
})
