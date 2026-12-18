import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { Ledger } from '../service/ledger.mjs'
import { application } from '../service/http.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rally-history-ui-'))
const db = new Ledger(directory)
const identity = { name: 'Sam', email: 'sam@example.test', password: randomUUID() }
const actor = db.who(await db.authenticate(identity, true)).id
const room = db.create(actor, 'Group chat')
const now = new Date()
now.setHours(0, 0, 0, 0)
const older = new Date(now)
older.setDate(now.getDate() - 1)
const rows = db.transaction(() => {
  const rows = []
  for (let i = 0; i < 380; i++) {
    const time = i < 85 ? +older + i : +now + i
    rows.push(db.write(room, '', { author: 'Lee', actor: 'fixture', text: 'Row ' + i, time }))
    db.write(room, actor, { author: 'Sam', actor, text: 'Private ' + i, time })
  }
  return rows
})
db.close()
const server = application({ directory, env: {} })
const useWebkit = process.argv.includes('--webkit')
let browser
try {
  const origin = await server.listen()
  browser = await (useWebkit ? webkit : chromium).launch(
    useWebkit ? { executablePath: process.env.RALLY_WEBKIT_PATH } : { channel: 'chrome' },
  )
  const page = await browser.newPage({
    viewport: useWebkit ? { width: 390, height: 844 } : { width: 1400, height: 900 },
  })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const api = async (path, data) => {
    const res = await page.request.post(origin + '/api/' + path, { data })
    assert(res.ok())
  }
  await api('login', identity)
  await page.goto(origin + '/?room=' + room)
  const stream = page.locator('.stream')
  const goUp = () =>
    stream.evaluate((el) => {
      el.scrollTop = 0
    })
  const waitRows = (n) =>
    page.waitForFunction((count) => document.querySelectorAll('.stream .message').length === count, n)
  await waitRows(250)
  const anchor = page.locator('#msg-' + rows[130].id)
  const start = await anchor.evaluate((el) => el.offsetTop)
  await goUp()
  await waitRows(310)
  const delta = await anchor.evaluate((el) => el.offsetTop - el.closest('.stream').scrollTop)
  assert(Math.abs(delta - start) < 2, 'Prepending history moved the visible row')
  await goUp()
  await waitRows(370)
  await goUp()
  await waitRows(380)
  assert.equal(await stream.locator('.date').count(), 2)
  assert.equal(
    await stream
      .locator('.message')
      .first()
      .innerText()
      .then((s) => s.includes('Row 0')),
    true,
  )
  await api('send', { room, actor, text: 'New message', private: false, nonce: randomUUID() })
  await waitRows(381)
  assert.equal(await stream.locator('.date').count(), 2)
  assert(await page.locator('#msg-' + rows[0].id).count())
  await page.getByRole('button', { name: 'Jump to latest message' }).click()
  assert(await stream.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2))
  await page.getByRole('button', { name: 'Private agent chat' }).click()
  await waitRows(250)
  assert.doesNotMatch(await stream.innerText(), /Row 0|New message/)
  await goUp()
  await waitRows(310)
  assert.match(await stream.innerText(), /Private 70/)
  assert.deepEqual(errors, [])
  console.log(
    (useWebkit ? 'WebKit' : 'Chrome') +
      ' · Paging, stable viewport, calendar dates, live polling and audience switches passed.',
  )
} finally {
  await browser?.close()
  await server.close()
  rmSync(directory, { recursive: true, force: true })
}
