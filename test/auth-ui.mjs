import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { application } from '../service/http.mjs'

const wk = process.argv.includes('--webkit')
const directory = mkdtempSync(join(tmpdir(), 'rally-auth-ui-'))
const app = application({ directory, env: {} })
const failures = []
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const field = (page, name) => page.getByLabel(name, { exact: true })
let browser, url

async function state(page, room = '', status = 200) {
  const res = await page.request.get(url + '/api/state' + (room ? '?room=' + encodeURIComponent(room) : ''))
  assert.equal(res.status(), status)
  return res.json()
}

async function checkForm(page, signup, email, password) {
  await field(page, 'Email').waitFor()
  assert.equal(await field(page, 'Display name').isVisible(), signup)
  assert.equal(await field(page, 'Invite code').count(), 0)
  assert.equal(await page.locator('form input[name="access"]').count(), 0)
  await field(page, 'Email').fill(email)
  const input = field(page, 'Password')
  assert.equal(await input.getAttribute('type'), 'password')
  await input.fill(password)
  await button(page, 'Show password').click()
  assert.equal(await input.getAttribute('type'), 'text')
  await button(page, 'Hide password').click()
  assert.equal(await input.getAttribute('type'), 'password')
  assert.ok((await input.inputValue()) === password, 'Toggling visibility should preserve the password')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}

async function authenticate(name, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => failures.push(error.message))
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue()
    failures.push('Blocked a non-local request')
    return route.abort()
  })
  const email = name.toLowerCase() + '@example.test'
  const password = randomUUID()
  await page.goto(url + '/?start')
  await button(page, 'Rally home').click()
  await button(page, 'Start now').click()
  await field(page, 'Display name').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await button(page, 'Switch to light mode').click()
  await page.reload()
  await field(page, 'Display name').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  await button(page, 'Switch to dark mode').click()
  await page.locator('html[data-theme="dark"]').waitFor({ state: 'attached' })

  const examples = page.locator('[aria-label="Rally examples"]')
  assert.equal(await examples.isVisible(), !mobile)
  for (const action of ['Next example', 'Previous example']) {
    assert.equal(await button(page, action).isVisible(), !mobile)
  }
  if (!mobile) {
    const first = await examples.innerText()
    await button(page, 'Next example').click()
    await page.waitForFunction(
      (original) => document.querySelector('[aria-label="Rally examples"]').innerText !== original,
      first,
    )
    await button(page, 'Previous example').click()
    assert.equal(await examples.innerText(), first)
  }

  await field(page, 'Display name').fill(name)
  await checkForm(page, true, email, password)
  await button(page, 'Create account').click()
  await button(page, 'New group').waitFor()
  const account = (await state(page)).me
  assert.equal(account.email, email)
  assert.equal(account.name, name)
  if (mobile) await button(page, 'Open navigation').tap()
  await button(page, 'Sign out').click()
  await button(page, 'Start now').waitFor()
  assert.ok(!(await state(page)).me)
  assert.ok(!(await page.locator('body').innerText()).includes(email))
  // A second visit to an invitation can change only the URL fragment.
  await page.goto(url + '/#join=123456ABCDEF')
  await button(page, 'Skip invite').click()
  assert(!page.url().includes('#join'))
  await page.reload()
  await field(page, 'Display name').waitFor()
  assert.equal(await button(page, 'Skip invite').count(), 0)
  await button(page, 'Sign in').click()
  await checkForm(page, false, email, password)
  await button(page, 'Sign in').click()
  await button(page, 'New group').waitFor()
  assert.equal((await state(page)).me.id, account.id)
  return page
}

try {
  url = await app.listen()
  browser = wk
    ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
    : await chromium.launch(
        process.env.RALLY_CHROME_PATH
          ? { executablePath: process.env.RALLY_CHROME_PATH }
          : { channel: 'chrome' },
      )
  const owner = await authenticate('Hamed', false)
  await button(owner, 'New group').click()
  await field(owner, 'Group name').fill('Launch crew')
  await button(owner, 'Create group').click()
  await button(owner, 'Private agent chat').click()
  const marker = 'private-' + randomUUID()
  const composer = field(owner, 'Private message')
  await composer.fill(marker)
  await composer.press('Enter')
  await owner.getByText(marker, { exact: true }).waitFor()
  const { room, me } = await state(owner)
  assert.ok(JSON.stringify(room.private).includes(marker))

  const guest = await authenticate('Mate', true)
  const outsider = await state(guest)
  assert.notEqual(outsider.me.id, me.id)
  assert.deepEqual(outsider.groups, [])
  assert.ok(!JSON.stringify(await state(guest, room.id, 403)).includes(marker))
  await button(owner, 'Invite people').click()
  await button(owner, 'Generate invite link').click()
  const invitation = await field(owner, 'Generated code').inputValue()
  assert.equal(new URL(invitation).origin, new URL(url).origin)
  await guest.goto(invitation)
  await button(guest, 'Join group').click()
  await button(guest, 'Private agent chat').click()
  await field(guest, 'Private message').waitFor()
  const joined = await state(guest, room.id)
  assert.equal(joined.room.id, room.id)
  assert.ok(!JSON.stringify(joined).includes(marker))
  assert.ok(!(await guest.locator('body').innerText()).includes(marker))
  assert.deepEqual(failures, [])
  console.log(wk ? 'WebKit' : 'Chrome', '· Local desktop and mobile authentication and isolation passed')
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
