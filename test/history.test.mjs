import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Ledger } from '../service/ledger.mjs'
import { hostedApi } from '../cloud/http.mjs'

test('one continuous timeline preserves imported dates and ties without mixing private or other group history', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'rally-pages-'))
  let db = new Ledger(directory)
  t.after(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const register = async (name) =>
    db.authenticate({ name, email: name + '@example.test', password: randomUUID() }, true)
  const session = await register('Alex'),
    otherSession = await register('Sam')
  const a = db.who(session).id,
    b = db.who(otherSession).id
  const room = db.create(a, 'Demo'),
    other = db.create(a, 'Other')
  db.join(b, db.code(a, room, 'member'))
  const foreign = db.write(other, '', { text: 'never shown' })
  const own = db.write(room, b, { text: 'other member' })
  db.transaction(() => {
    for (let i = 0; i < 368; i++) {
      db.write(room, '', { text: 'Public ' + i, time: 1000 + Math.floor(i / 4) })
      db.write(room, a, { text: 'Private ' + i, time: 1000 - i })
    }
  })
  // Out-of-order imported history belongs at the beginning of the public chat.
  db.write(room, '', { text: 'Before app signup', platform: 'telegram', time: 200 })
  db.close()
  db = new Ledger(directory)
  const origin = 'https://rally.example.test'
  const api = hostedApi({ db, env: { RALLY_PUBLIC_ORIGIN: origin, RALLY_FRONTEND_ORIGIN: origin } })
  async function page(before, priv, expected = 200, fields = {}, cookie = session) {
    const res = await api(
      new Request(origin + '/api/history', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', cookie: '__Host-rally=' + cookie },
        body: JSON.stringify({ room, actor: a, private: priv, before, ...fields }),
      }),
    )
    assert.equal(res.status, expected)
    assert.match(res.headers.get('cache-control'), /no-store/)
    return res.json()
  }
  for (const priv of [false, true]) {
    const all = db.stream(a, room, priv, -1)
    let rows = db.stream(a, room, priv)
    assert.equal(rows.length, 250)
    assert.equal(all[0].text, priv ? 'Private 0' : 'Before app signup')
    // Additional messages between page requests must never shift the cursor.
    db.write(room, priv ? a : '', { text: 'new' })
    for (;;) {
      const result = await page(rows[0].id, priv)
      assert(result.messages.length <= 60)
      rows = result.messages.concat(rows)
      if (!result.more) break
    }
    assert.deepEqual(rows, all)
  }
  await page(own.id, true, 404)
  await page(own.id, false, 404)
  await page(foreign.id, false, 404)
  await page(foreign.id, false, 403, { actor: b, room: other }, otherSession)
  await page(foreign.id, '1', 400)
  await page(foreign.id, false, 409, { actor: b })
})
