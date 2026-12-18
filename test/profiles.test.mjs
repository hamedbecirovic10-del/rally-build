import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hostedApi } from '../cloud/http.mjs'
import { application } from '../service/http.mjs'
import { Ledger } from '../service/ledger.mjs'
import { createWorkspace } from '../service/workspace.mjs'

const identity = (name, username) => ({
  name,
  username,
  email: name + '@example.test',
  password: randomUUID(),
})
const valid = /^[a-zA-Z0-9_]{3,24}$/
function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-profiles-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('existing accounts gain stable, independent handles without replacing their sessions or memberships', async (t) => {
  const directory = temporary(t)
  let db = new Ledger(directory)
  const first = identity('Sam')
  const a = await db.authenticate(first, true)
  const b = await db.authenticate({ ...identity('Second'), name: first.name }, true)
  const id = db.who(a).id
  const room = db.create(id, 'Team')
  db.join(db.who(b).id, db.code(id, room, 'member'))
  // Reopen a local fixture with the old schema and live tickets.
  db.run('DROP TABLE member_profiles')
  db.close()
  db = new Ledger(directory)
  const usernames = [db.who(a).username, db.who(b).username]
  for (const username of usernames) assert.match(username, valid)
  assert.notEqual(usernames[0], usernames[1])
  assert.equal(db.members(room).length, 2)
  db.updateProfile(id, { name: 'Sam A', username: 'Sam_Lead', bio: 'On call' })
  db.close()
  db = new Ledger(directory)
  try {
    assert.equal(db.who(a).username, 'Sam_Lead')
    assert.equal(db.who(b).username, usernames[1])
    assert.equal(db.who(await db.authenticate(first, false)).bio, 'On call')
    assert.equal(db.members(room).find((m) => m.id === id).name, 'Sam A')
  } finally {
    db.close()
  }
})

async function client(t, hosted) {
  const directory = temporary(t)
  let origin, send, close
  if (hosted) {
    origin = 'https://rally.example.test'
    const env = { RALLY_PUBLIC_ORIGIN: origin, RALLY_FRONTEND_ORIGIN: origin }
    const db = new Ledger(directory)
    const rooms = createWorkspace(() => ({ close() {} }), db, env, assert.fail, assert.fail)
    const api = hostedApi({ db, rooms, env })
    send = (url, options) => api(new Request(url, options))
    close = () => {
      rooms.close()
      db.close()
    }
  } else {
    const server = application({ directory, env: {} })
    origin = await server.listen()
    send = fetch
    close = () => server.close()
  }
  t.after(close)
  async function request(path, cookie = '', body, status = 200) {
    const response = await send(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(response.status, status, path)
    const result = await response.json()
    if (path === 'signup' && status === 200) return response.headers.get('set-cookie').split(';')[0]
    return result
  }
  return request
}

for (const hosted of [false, true])
  test((hosted ? 'hosted' : 'local') + ' signup, profile edits and group-scoped member views', async (t) => {
    const request = await client(t, hosted)
    const owner = await request('signup', '', identity('Robin', 'robin_dev'))
    const { me } = await request('state', owner)
    assert.equal(me.username, 'robin_dev')
    assert.equal(me.bio, '')
    const change = { actor: me.id, name: 'Robin R.', username: 'Robin_Dev', bio: 'Shipping 🎉\nCoding 👩‍💻' }
    const { actor, ...profile } = change
    assert.deepEqual(
      await request('profile', owner, { ...change, bio: change.bio.replace('\n', '\r\n') }),
      profile,
    )
    await request('profile', '', change, 401)
    const peer = identity('Peer', 'ROBIN_DEV')
    await request('signup', '', peer, 409)
    const second = await request('signup', '', { ...peer, username: '' })
    const { me: other } = await request('state', second)
    assert.match(other.username, valid)
    await request('profile', second, change, 409)
    await request('profile', second, { ...change, actor: other.id }, 409)
    assert.deepEqual((await request('state', second)).me, other)
    for (const invalid of [
      { username: 'aa' },
      { username: 'x'.repeat(25) },
      { username: 'a-b' },
      { username: 'rALLy' },
      { username: 'äbc' },
      { username: 123 },
      { bio: 'foo\0bar' },
      { bio: '\u202e' },
      { bio: 'x'.repeat(161) },
      { name: '' },
      { name: 'x'.repeat(49) },
      { email: peer.email },
      { id: other.id },
    ]) {
      await request('profile', owner, { ...change, ...invalid }, 400)
    }
    const { room } = await request('create', owner, { actor, name: 'Release crew' })
    const { code } = await request('invite', owner, { actor, room })
    await request('join', second, { actor: other.id, code })
    const state = await request('state?room=' + room, second)
    assert.deepEqual(
      state.room.members.find((m) => m.id === actor),
      { id: actor, ...profile },
    )
    assert.ok(!JSON.stringify(state).includes(me.email))
    const outsider = await request('signup', '', identity('Other', 'unique_3'))
    await request('state?room=' + room, outsider, undefined, 403)
    await request('profile?id=' + actor, outsider, undefined, 404)
    assert.ok(!JSON.stringify(await request('state', outsider)).includes(profile.username))
    const renamed = { actor, username: 'New_Username', name: 'New name' }
    assert.equal((await request('profile', owner, renamed)).bio, profile.bio)
    await request('profile', owner, { ...renamed, bio: '' })
    assert.deepEqual(
      (await request('state?room=' + room, second)).room.members.find((m) => m.id === actor),
      { id: actor, username: renamed.username, name: renamed.name, bio: '' },
    )
  })
