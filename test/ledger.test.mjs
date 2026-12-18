import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../service/ledger.mjs'
test('membership, feed binding, purpose checks, vaults and votes survive restarts', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rally-ledger-'))
  let db = new Ledger(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const register = async (name) =>
    db.who(await db.authenticate({ name, password: 'room-fixture', email: name + '@fixture.test' }, true)).id
  const a = await register('a'),
    b = await register('b')
  const r = db.create(a, 'room'),
    s = db.create(a, 'other')
  assert.throws(() => db.stream(b, r))
  const invite = db.code(a, r, 'member')
  const input = { platform: 'telegram', chat: '-1', code: invite }
  assert.equal(db.pair(input), null)
  db.join(b, invite)
  assert.throws(() => db.join(b, invite))
  assert.throws(() => db.code(b, r, 'telegram'))
  assert.equal(db.pair({ ...input, code: db.code(a, r, 'telegram') }), r)
  db.write(r, b, { text: 'keep secret' })
  db.prefs(b, r, 'limits', { max: 14 })
  assert.equal(db.one('SELECT body FROM posts').body.includes('keep secret'), false)
  assert.equal(db.prefs(a, r, 'limits'), undefined)
  db.close()
  db = new Ledger(dir)
  assert.deepEqual(db.stream(a, r, true), [])
  assert.deepEqual(db.stream(a, r), [])
  assert.throws(() => db.stream(b, s, true))
  assert.equal(db.stream(b, r, true)[0].text, 'keep secret')
  assert.equal(db.prefs(b, r, 'limits').max, 14)
  const detail = { id: 'p', date: '2099-01-01', start: '18:00', verified: true }
  db.run('INSERT INTO proposals VALUES(?,?,?,?)', 'p', r, db.require(a, r).revision, JSON.stringify(detail))
  db.vote(a, r, 'p', true)
  assert.throws(() => db.vote(a, r, 'p', true))
  db.vote(b, r, 'p', true)
  assert.equal(db.proposal(a, r).status, 'approved')
  const before = db.require(a, s).revision
  db.syncCalendar(a, [{ slug: 'googlecalendar', id: 'primary' }])
  assert.equal(db.require(a, s).revision, before + 1)
  db.syncCalendar(a, [])
  assert.equal(db.calendarLink(a), undefined)
  assert.equal(db.proposal(a, r).status, 'stale')
  assert.throws(() => db.vote(a, r, 'p', true))
})
