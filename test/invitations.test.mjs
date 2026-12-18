import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../service/ledger.mjs'
import { hostedApi } from '../cloud/http.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rally-invites-'))
  const db = new Ledger(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const room = db.create('owner', 'Group')
  return { db, room }
}

test('reusable member invitations are owner-only, revocable and separate from one-time invites and pairing', (t) => {
  const { db, room } = fixture(t)
  const other = db.create('owner', 'Other')
  const single = db.code('owner', room, 'member')
  const pairing = db.code('owner', room, 'discord')
  const issued = Date.now()
  const { code, expires } = db.sharedInvite('owner', room)
  assert.match(code, /^[A-F0-9]{24}$/)
  assert(expires >= issued + 86400000 && expires <= Date.now() + 86400000)
  assert.equal(db.sharedInviteExpiry('owner', room), expires)
  assert.equal(db.validMemberCode(pairing), false)
  assert.equal(db.validMemberCode(single), true)
  assert.equal(db.validMemberCode(code), true)
  assert.equal(db.pair({ platform: 'discord', chat: '12', code }), null)
  assert.equal(db.join('a', code.toLowerCase()), room)
  assert.equal(db.join('b', code), room)
  const rev = db.require('b', room).revision
  assert.equal(db.join('b', code), room)
  assert.equal(db.require('b', room).revision, rev)
  assert.equal(db.sharedInviteExpiry('b', room), null)
  assert.throws(() => db.sharedInvite('a', room), { publicStatus: 403 })
  assert.throws(() => db.revokeSharedInvite('a', room), { publicStatus: 403 })
  assert.throws(() => db.sharedInviteExpiry('a', other), { publicStatus: 403 })
  assert(!JSON.stringify(db.rows('SELECT * FROM passes')).includes(code))
  const next = db.sharedInvite('owner', room)
  const unrelated = db.sharedInvite('owner', other)
  assert.equal(db.validMemberCode(code), false)
  assert.throws(() => db.join('c', code), { publicStatus: 400 })
  assert.equal(db.join('c', next.code), room)
  assert.deepEqual(db.revokeSharedInvite('owner', room), { revoked: true })
  assert.equal(db.sharedInviteExpiry('owner', room), null)
  assert.throws(() => db.join('d', next.code), { publicStatus: 400 })
  assert.equal(db.require('c', room).id, room)
  assert.equal(db.join('d', single), room)
  assert.throws(() => db.join('e', single), { publicStatus: 400 })
  assert.equal(db.join('e', unrelated.code), other)
  assert.equal(db.pair({ platform: 'discord', chat: '12', code: pairing }), room)
})

test('the 24-hour limit never slides on use and the owner must still own the group', (t) => {
  const { db, room } = fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { code, expires } = db.sharedInvite('owner', room)
  now = expires - 1
  assert.equal(db.join('a', code), room)
  now = expires
  assert.equal(db.sharedInviteExpiry('owner', room), null)
  assert.equal(db.validMemberCode(code), false)
  assert.throws(() => db.join('b', code), { publicStatus: 400 })
  const next = db.sharedInvite('owner', room)
  db.run('UPDATE rooms SET creator=? WHERE id=?', 'a', room)
  assert.throws(() => db.join('b', next.code), { publicStatus: 403 })
})

test('hosted signup admits multiple accounts on one shared link, and revocation during signup rolls back', async (t) => {
  const { db } = fixture(t)
  const origin = 'https://rally.example.test'
  const api = hostedApi({ db, env: { RALLY_PUBLIC_ORIGIN: origin, RALLY_FRONTEND_ORIGIN: origin } })
  const owner = await db.authenticate(
    { name: 'Owner', email: 'owner@example.test', password: randomUUID() },
    true,
  )
  const ownerId = db.who(owner).id
  const room = db.create(ownerId, 'Test')
  const invite = (token, options) =>
    api(
      new Request(origin + '/api/invite', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', cookie: '__Host-rally=' + token },
        body: JSON.stringify({ actor: db.who(token).id, room, ...options }),
      }),
    )
  const { code } = await (await invite(owner, { reusable: true })).json()
  assert.equal(code.length, 24)
  const signup = async (name) => {
    const res = await api(
      new Request(origin + '/api/signup', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ name, email: name + '@example.test', password: randomUUID(), access: code }),
      }),
    )
    if (!res.ok) {
      assert(!res.headers.has('set-cookie'))
      return res.status
    }
    assert.deepEqual(await res.json(), { joined: true })
    const token = res.headers.get('set-cookie').match(/^__Host-rally=([\w-]+)/)[1]
    const me = db.who(token)
    assert.equal(me.name, name)
    assert.equal((await invite(token, { reusable: true })).status, 403)
    assert.equal((await invite(token, { revoke: true })).status, 403)
    assert.deepEqual(
      db.groups(me.id).map((g) => [g.id, g.admin]),
      [[room, false]],
    )
    return res.status
  }
  assert.deepEqual(await Promise.all([signup('Alex'), signup('Kai')]), [200, 200])
  const authenticate = db.authenticate.bind(db)
  t.mock.method(db, 'authenticate', (...args) => {
    db.revokeSharedInvite(ownerId, room)
    return authenticate(...args)
  })
  assert.equal(await signup('Robin'), 400)
  assert.equal(await signup('Casey'), 403)
  assert.equal(db.one('SELECT count(*) AS n FROM people').n, 3)
  assert.equal(db.one('SELECT count(*) AS n FROM tickets').n, 3)
  await invite(owner, { reusable: true })
  assert.deepEqual(await (await invite(owner, { revoke: true })).json(), { revoked: true })
  assert.equal(db.sharedInviteExpiry(ownerId, room), null)
})
