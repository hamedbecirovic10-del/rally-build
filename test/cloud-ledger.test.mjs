import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { CloudLedger } from '../cloud/ledger.mjs'
import { Ledger } from '../service/ledger.mjs'

test('CloudLedger rejects missing and malformed secrets before touching storage', () => {
  for (const invalid of [
    undefined,
    null,
    '',
    '0'.repeat(63),
    'x'.repeat(64),
    'aa'.repeat(33),
    Buffer.alloc(32),
  ]) {
    assert.throws(() => new CloudLedger(null, invalid), /32-byte/)
  }
})

// Run these assertions against both adapters. The worker receives only
// in-memory fixture modules and an isolated, temporary SQLite namespace.
async function exercise(open) {
  let db = open()
  const owner = { name: 'Robin', email: 'robin@example.test', password: 'fixture passphrase' }
  const member = { ...owner, name: 'Sam', email: 'sam@example.test' }
  const token = await db.authenticate(owner, true)
  const a = db.who(token).id
  const room = db.create(a, 'Demo')
  const other = db.create(a, 'Other')
  const code = db.code(a, room, 'member')
  const redeem = (id) => db.join(id, code)
  await assert.rejects(
    db.authenticate(member, true, (id) => {
      redeem(id)
      throw Error('Rejected after joining')
    }),
    /Rejected after joining/,
  )
  assert.equal(db.one('SELECT id FROM people WHERE email=?', member.email), undefined)
  assert.equal(db.members(room).length, 1)
  await assert.rejects(db.authenticate(owner, true, redeem), (e) => e.publicStatus === 409)
  const b = db.who(await db.authenticate(member, true, redeem)).id
  assert.equal(db.members(room).length, 2)
  await assert.rejects(
    db.authenticate({ ...member, email: 'second@example.test' }, true, redeem),
    (e) => e.publicStatus === 400,
  )
  assert.equal(db.rows('SELECT id FROM people').length, 2)

  db.prefs(b, room, 'limits', { max: 18 })
  const secret = db.write(room, b, { text: 'Private note' })
  const stored = db.one('SELECT body FROM posts WHERE id=?', secret.id).body
  assert.ok(!stored.includes('Private note'))
  assert.throws(() => db.open(room + a + secret.id, stored))
  const shared = db.write(room, '', { text: 'Shared note' }, 'stable')
  assert.equal(db.write(room, '', { text: 'Duplicate' }, 'stable'), null)
  assert.equal(db.groups(b)[0].preview.text, shared.text)
  assert.equal(db.run("INSERT OR IGNORE INTO calendar_saves VALUES('slot','draft')").changes, 1)
  assert.equal(db.run("INSERT OR IGNORE INTO calendar_saves VALUES('slot','draft')").changes, 0)
  db.run("INSERT INTO app_actions(id,status) VALUES('pending','sending')")

  const source = Buffer.from('other data / image bytes / other data')
  const url = db.setPhoto(a, 'profile', undefined, source.subarray(13, 24))
  const photoQuery = new URL(url, 'https://rally.test').searchParams
  const file = Buffer.alloc(10 * 1024 * 1024 + 53)
  for (let offset = 0; offset < file.length; offset += 1024 * 1024) file[offset] = offset / (1024 * 1024) + 1
  file[file.length - 1] = 199
  assert.throws(
    () =>
      db.transaction(() => {
        db.saveUpload(room, 'rollback', file.subarray(0, 200))
        throw Error('Canceled')
      }),
    /Canceled/,
  )
  assert.equal(db.upload(room, 'rollback'), undefined)
  db.transaction(() => db.saveUpload(room, 'media', file))
  db.close()
  db = open()
  try {
    assert.equal(db.who(token).id, a)
    assert.equal(db.who(await db.authenticate(owner, false)).id, a)
    await assert.rejects(
      db.authenticate({ ...owner, password: 'wrong password' }, false),
      (e) => e.publicStatus === 401,
    )
    assert.equal(db.one("SELECT status FROM app_actions WHERE id='pending'").status, 'uncertain')
    assert.equal(db.stream(b, room, true)[0].text, secret.text)
    assert.equal(db.stream(a, room, true).length, 0)
    assert.throws(() => db.stream(b, other, true))
    assert.equal(db.prefs(b, room, 'limits').max, 18)
    assert.equal(db.prefs(a, room, 'limits'), undefined)
    assert.equal(db.write(room, '', { text: 'Replay' }, 'stable'), null)
    assert.equal(Buffer.from(db.photo(a, photoQuery)).toString(), 'image bytes')
    assert.throws(() => db.photo(b, photoQuery))
    assert.equal(db.upload(other, 'media'), undefined)
    assert.ok(db.upload(room, 'media').equals(file))
    db.signOut(token)
    assert.equal(db.who(token), null)
  } finally {
    db.close()
  }
}

test('signup and one-time room invite roll back together on local SQLite', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rally-cloud-parity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await exercise(() => new Ledger(dir))
})

test('SQLite Durable Object preserves ledger behavior and large uploads in workerd', async (t) => {
  const script = `
    import { DurableObject } from 'cloudflare:workers'
    import assert from 'node:assert/strict'
    import { CloudLedger } from './cloud/ledger.mjs'
    ${exercise.toString()}
    export class Fixture extends DurableObject {
      async fetch() {
        try {
          const key='aa'.repeat(32)
          await exercise(()=>new CloudLedger(this.ctx.storage,key))
          return new Response('ok')
        } catch (error) {
          return new Response(error.stack,{status:500})
        }
      }
    }
    export default {fetch(request,env){return env.DB.getByName('fixture').fetch(request)}}
  `
  const modules = [
    { type: 'ESModule', path: 'stub.mjs', contents: script },
    ...['cloud/ledger.mjs', 'service/ledger-core.mjs'].map((path) => ({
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
          compatibilityDate: '2026-04-01',
          durableObjects: { DB: { className: 'Fixture', useSQLite: true } },
        },
      ],
    }),
  )
  t.after(() => runtime.dispose())
  const response = await runtime.dispatchFetch('http://rally.test/')
  assert.equal(await response.text(), 'ok')
})
