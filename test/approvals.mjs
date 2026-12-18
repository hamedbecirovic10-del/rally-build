import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

mkdirSync('qa', { recursive: true })
const problems = []
const wk = process.argv.includes('--webkit')
const browser = wk
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch(
      process.env.RALLY_CHROME_PATH
        ? { executablePath: process.env.RALLY_CHROME_PATH }
        : { channel: 'chrome' },
    )
async function run(live = false) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-cards-'))
  const writes = []
  const appTransport = async (target, opts) => {
    assert(live)
    const u = new URL(target)
    assert.equal(u.host, 'backend.composio.dev')
    if (u.pathname.endsWith('/connected_accounts'))
      return Response.json({
        items: ['studio', 'personal'].map((id) => ({
          id,
          toolkit: { slug: 'gmail' },
          user_id: u.searchParams.get('user_ids'),
          status: 'ACTIVE',
          state: { val: { displayName: id === 'studio' ? 'Studio' : 'Personal' } },
        })),
      })
    assert(u.pathname.endsWith('/tools/execute/proxy'))
    const payload = JSON.parse(opts.body)
    const { method, connected_account_id, endpoint } = payload
    assert(['studio', 'personal'].includes(connected_account_id))
    if (method === 'GET') {
      assert(endpoint.endsWith('profile?fields=emailAddress'))
      return Response.json({ status: 200, data: { emailAddress: connected_account_id + '@example.test' } })
    }
    assert.equal(method, 'POST')
    assert(endpoint.endsWith('messages/send'))
    writes.push(payload)
    return Response.json({ status: 200, data: { id: 'fixture_message_1' } })
  }
  const server = application({
    directory,
    env: live ? { COMPOSIO_API_KEY: 'fake-for-test', RALLY_DEMO: '0' } : {},
    appTransport,
  })
  const url = await server.listen()
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (err) => problems.push(err.message))
  const snap = async (name) => {
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('.action-card,.action-compose')).every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
      ),
    )
    await page.screenshot({ path: 'qa/' + (wk ? 'webkit-' : '') + name + '.png', animations: 'disabled' })
  }
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => btn(name).click()
  const field = (name) => page.getByLabel(name, { exact: true })
  const send = async (text) => {
    await field('Private message').fill(text)
    await field('Private message').press('Enter')
  }
  try {
    const post = async (path, data) => {
      const r = await page.request.post(url + '/api/' + path, { data, headers: { origin: url } })
      assert.equal(r.status(), 200)
    }
    await post('signup', { name: 'Hamed', email: 'hamed@example.test', password: randomUUID() })
    const { me } = await (await page.request.get(url + '/api/state')).json()
    await post('create', { name: 'Launch crew', actor: me.id })
    await page.goto(url)
    if (live) {
      await click('Private agent chat')
      await send('Email mate@example.test saying Ready for the demo?')
      await click('Finish draft')
      const sender = field('Sending account')
      await sender.locator('option[value="studio"]').waitFor({ state: 'attached' })
      assert.equal(await sender.inputValue(), '')
      await sender.selectOption('studio')
      await click('Review changes')
      await page.getByText('studio@example.test', { exact: false }).first().waitFor()
      await click('Edit')
      await sender.selectOption('personal')
      await click('Review changes')
      await page.getByText('personal@example.test', { exact: false }).first().waitFor()
      assert.equal(writes.length, 0)
      await snap('approval-connected')
      await click('Approve & send')
      await page.locator('.action-sent').waitFor()
      await page.reload()
      await click('Private agent chat')
      await page.locator('.action-sent').waitFor()
      assert.equal(await btn('Approve & send').count(), 0)
      assert.equal(writes.length, 1)
      assert.equal(writes[0].connected_account_id, 'personal')
      return
    }
    await click('Try a sample')
    await click('Preview an email')
    await btn('Simulate send').waitFor()
    await snap('approval')
    await click('Edit')
    await click('Cc / Bcc')
    await field('Cc').fill('team@example.test')
    await field('Bcc').fill('archive@example.test')
    await field('Subject').fill('Rehearsal at 18:30')
    await snap('approval-editor')
    await click('Connect Gmail')
    await page.locator('.apps-detail[data-connector="gmail"]').waitFor()
    await click('Close')
    assert.equal(await field('Bcc').inputValue(), 'archive@example.test')
    assert.equal(await field('Subject').inputValue(), 'Rehearsal at 18:30')
    await click('Review changes')
    await page.locator('.action-preview').getByText('archive@example.test').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await btn('Simulate send').scrollIntoViewIfNeeded()
    await snap('approval-mobile')
    await click('Simulate send')
    await page.getByText('Demo complete. Nothing was sent or created.').waitFor()
    await click('Chat actions')
    await click('App actions')
    await page.getByText('Recent actions').waitFor()
    await snap('action-menu')
    await page.locator('.action-recent').first().click()
    await page.getByRole('dialog').getByText('archive@example.test').waitFor()
    await click('Close')
    await click('Chat actions')
    await click('App actions')
    await page.getByRole('button', { name: /Open issue GitHub/i }).click()
    await field('Repository').fill('example/rally')
    await field('Title').fill('Test the mobile demo')
    await click('Review draft')
    await btn('Simulate open issue').waitFor()
    await click('Decline')
    await page.locator('.action-declined').waitFor()
    await click('Group chat')
    assert.equal(await page.locator('.action-card').count(), 0)
    assert.equal(writes.length, 0)
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-900))
    throw e
  } finally {
    await page.close()
    await server.close()
    rmSync(directory, { recursive: true, force: true })
  }
}
try {
  await run()
  await run(true)
  assert.deepEqual(problems, [])
  console.log(
    (wk ? 'WebKit' : 'Chrome') +
      ' · Private draft, Cc/Bcc, mobile, simulate, history, decline, change mailbox and single mocked send passed.',
  )
} finally {
  await browser.close()
}
