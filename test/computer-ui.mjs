import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'
import { MENU_URL } from '../service/menu.mjs'

// Real local server + isolated local Chrome, sample page only. No account keys.
const wk = process.argv.includes('--webkit')
const directory = mkdtempSync(join(tmpdir(), 'rally-screen-'))
const env = { RALLY_CHROME_PATH: process.env.RALLY_CHROME_PATH }
const app = application({ directory, env })
const url = await app.listen()
const browser = wk
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch(
      env.RALLY_CHROME_PATH ? { executablePath: env.RALLY_CHROME_PATH } : { channel: 'chrome' },
    )
const page = await browser.newPage({ viewport: { width: 1512, height: 910 } })
const other = await browser.newContext()
const problems = []
const operations = []
page.setDefaultTimeout(15000)
page.on('pageerror', (err) => problems.push(err.message))
page.on('request', (req) => {
  if (req.url() === url + '/api/computer') operations.push(req.postDataJSON())
  if (!req.url().startsWith(url + '/') && !req.url().startsWith('data:'))
    problems.push('Unexpected request outside the app')
})
const dialog = page.getByRole('dialog', { name: 'My computer' })
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const address = page.getByRole('textbox', { name: 'Page address' })
async function api(context, path, data) {
  const res = await context.request.fetch(url + '/api/' + path, { method: data ? 'POST' : 'GET', data })
  assert.equal(res.status(), 200, path)
  return res.json()
}
async function signup(context, name) {
  await api(context, 'signup', { name, email: name + '@example.test', password: randomUUID() })
  return (await api(context, 'state')).me.id
}
async function operate(name, op) {
  const result = page.waitForResponse(
    (r) => r.url() === url + '/api/computer' && r.request().postDataJSON().op === op,
  )
  await click(name)
  const response = await result
  assert(response.ok(), name)
  return response.json()
}
async function snap(name) {
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll('dialog,.computer,.computer-tools,.computer-bar')).every(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
    ),
  )
  await page.screenshot({ path: 'qa/' + (wk ? 'webkit-' : '') + name + '.png', animations: 'disabled' })
}

// Terminal runs on the hosted backend only. Exercise the exact browser
// contract here without executing shell commands on the developer's machine.
async function terminalChecks(actor, room) {
  let active = false
  let expires
  let offline = false
  const calls = []
  const marker = 'private-shell-fixture'
  await page.route('**/api/terminal', async (route) => {
    const data = route.request().postDataJSON()
    calls.push(data)
    if (offline) return route.fulfill({ status: 503, json: { error: 'Sandbox unreachable' } })
    if (data.op === 'stop') active = false
    if (data.op === 'run') {
      active = true
      expires = Date.now() + (data.command === 'expiry' ? 1000 : 60000)
    }
    await route.fulfill({
      json: {
        active,
        expires,
        ...(data.op === 'run'
          ? {
              output:
                data.command === 'pwd'
                  ? '/workspace'
                  : data.command === 'silent'
                    ? ''
                    : '<img src=x> ' + marker,
              exitCode: ['pwd', 'silent'].includes(data.command) ? 0 : 2,
            }
          : {}),
      },
    })
  })
  const terminal = dialog.getByRole('tab', { name: 'Terminal' })
  const chrome = dialog.getByRole('tab', { name: 'Chrome' })
  const input = dialog.getByRole('textbox', { name: 'Command' })
  const log = dialog.getByRole('log', { name: 'Terminal output' })
  await terminal.click()
  await dialog.getByText('Private Linux sandbox').waitFor()
  await dialog.getByText('Idle', { exact: true }).waitFor()
  await snap('terminal-idle')
  await click('pwd')
  assert.equal(await input.inputValue(), 'pwd')
  assert(await input.evaluate((el) => document.activeElement === el))
  assert(!calls.some((c) => c.op === 'run'))
  await input.press('Enter')
  await log.getByText('/workspace').waitFor()
  await snap('terminal')
  await input.fill('test-output')
  await click('Run command')
  await log.getByText('Exit code 2').waitFor()
  assert((await log.innerText()).includes('<img src=x> ' + marker))
  assert.equal(await log.locator('img').count(), 0)
  await input.fill('draft')
  await input.press('ArrowUp')
  assert.equal(await input.inputValue(), 'test-output')
  await input.press('ArrowUp')
  assert.equal(await input.inputValue(), 'pwd')
  await input.press('ArrowDown')
  await input.press('ArrowDown')
  assert.equal(await input.inputValue(), 'draft')
  await chrome.click()
  await dialog.getByText('No active session', { exact: true }).waitFor()
  await terminal.click()
  await dialog.getByText('Active', { exact: true }).waitFor()
  assert((await log.innerText()).includes(marker))
  await click('Clear')
  await input.press('ArrowUp')
  assert.equal(await input.inputValue(), '')
  assert(!(await log.innerText()).includes(marker))
  await input.fill('silent')
  await input.press('Enter')
  await log.getByText('Done · no output').waitFor()
  await input.fill('expiry')
  await input.press('Enter')
  await log.getByText('Exit code 2').waitFor()
  await dialog.getByText('Idle', { exact: true }).waitFor()
  assert(!(await log.innerText()).includes(marker))
  await input.fill('test-output')
  await input.press('Enter')
  await log.getByText('Exit code 2').waitFor()
  await click('Stop terminal')
  await dialog.getByText('Idle', { exact: true }).waitFor()
  assert(!active)
  assert(!(await log.innerText()).includes(marker))
  assert.equal(
    await page.evaluate((m) => JSON.stringify([localStorage, sessionStorage]).includes(m), marker),
    false,
  )
  assert(!JSON.stringify(await api(page, 'state?room=' + room)).includes(marker))
  await page.setViewportSize({ width: 390, height: 844 })
  await input.fill('pwd')
  await input.press('Enter')
  await log.getByText('/workspace').waitFor()
  await snap('terminal-mobile')
  offline = true
  await click('Refresh terminal')
  await dialog.getByText('Sandbox unreachable').waitFor()
  assert(await input.isDisabled())
  assert(!(await log.innerText()).includes('/workspace'))
  offline = false
  await click('Refresh terminal')
  await dialog.getByText('Active', { exact: true }).waitFor()
  await input.fill('pwd')
  await input.press('Enter')
  await log.getByText('/workspace').waitFor()
  assert(calls.every((c) => c.actor === actor && c.room === room))
  assert.deepEqual(
    calls.filter((c) => c.op === 'run').map((c) => c.command),
    ['pwd', 'test-output', 'silent', 'expiry', 'test-output', 'pwd', 'pwd'],
  )
  await page.setViewportSize({ width: 1512, height: 910 })
  await click('Close')
  await click('Open my computer')
  await terminal.click()
  await dialog.getByText('Active', { exact: true }).waitFor()
  assert(!(await log.innerText()).includes('/workspace'))
  await input.fill('exit')
  await input.press('Enter')
  await dialog.getByText('Idle', { exact: true }).waitFor()
  await chrome.click()
  await dialog.getByText('No active session', { exact: true }).waitFor()
  await page.unroute('**/api/terminal')
  await chrome.press('ArrowRight')
  await dialog.getByText('Unavailable', { exact: true }).waitFor()
  assert(await input.isDisabled())
  await terminal.press('ArrowLeft')
  await dialog.getByText('No active session', { exact: true }).waitFor()
}

mkdirSync('qa', { recursive: true })
try {
  const actor = await signup(page, 'Hamed')
  const { room } = await api(page, 'create', { actor, name: 'Launch crew' })
  const second = (await api(page, 'create', { actor, name: 'Design review' })).room
  const guest = await signup(other, 'Mate')
  const { code } = await api(page, 'invite', { actor, room })
  await api(other, 'join', { actor: guest, code })
  await page.goto(url + '/?room=' + room)
  await click('My computer')
  await dialog.getByText('No active session', { exact: true }).waitFor()
  await dialog.getByText(/Private · Only you here/).waitFor()
  await snap('computer-start')
  const live = dialog.getByRole('link', { name: /Open live site/ })
  await address.fill('example.org/demo')
  assert.equal(await live.getAttribute('href'), 'https://example.org/demo')
  assert.equal(await live.getAttribute('rel'), 'noopener noreferrer')
  await address.fill('javascript:alert(1)')
  assert.equal(await live.count(), 0)
  await address.fill('find pizza Vienna')
  await click('Open page')
  await dialog.getByText(/To search the web/).waitFor()
  assert(!operations.some((op) => op.op === 'open'))
  await terminalChecks(actor, room)
  const result = await operate('Open sample menu', 'open')
  assert.equal(result.url, MENU_URL)
  assert(result.image.startsWith('data:image/jpeg;base64,'))
  const image = dialog.getByRole('img', { name: /Browser view/ })
  await image.waitFor()
  assert.equal(await image.getAttribute('src'), result.image)
  assert.equal(await address.inputValue(), MENU_URL)
  await image.evaluate((img) => img.decode())
  await snap('computer')
  assert.equal((await api(other, 'computer', { actor: guest, room, op: 'status' })).active, false)
  assert.equal((await api(page, 'computer', { actor, room: second, op: 'status' })).active, false)
  for (const context of [page, other]) {
    const state = await api(context, 'state?room=' + room)
    assert(!JSON.stringify(state).includes(MENU_URL))
    assert(!JSON.stringify(state).includes('data:image/jpeg'))
  }
  await operate('Scroll down', 'scroll')
  assert.equal(operations.filter((x) => x.op === 'scroll').at(-1).dy, 550)
  await operate('Scroll up', 'scroll')
  assert.equal(operations.filter((x) => x.op === 'scroll').at(-1).dy, -550)
  await operate('Reload page', 'refresh')
  await operate('Refresh view', 'status')
  await click('Back')
  await dialog.getByRole('alert').waitFor()
  await address.fill('https://example.org/a-private-view')
  await click('Open page')
  await dialog.getByRole('alert').waitFor()
  assert.equal(operations.filter((x) => x.op === 'open').at(-1).url, 'https://example.org/a-private-view')
  await click('Close')
  await dialog.waitFor({ state: 'detached' })
  assert(
    !(await page
      .locator('body')
      .evaluate(
        (el) =>
          el.innerHTML.includes('example.org/a-private-view') || el.innerHTML.includes('data:image/jpeg'),
      )),
  )
  assert(
    !(await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage]).includes('example.org/a-private-view'),
    )),
  )
  const before = operations.length
  await page.waitForTimeout(3300)
  assert.equal(operations.length, before, 'Polling must end when closed')
  await click('Open my computer')
  await image.waitFor()
  await click('Close')
  await click('Private agent chat')
  await click('Switch to light mode')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Chat actions')
  await click('Open my computer')
  await image.waitFor()
  await image.evaluate((img) => img.decode())
  await snap('computer-mobile')
  await click('Zoom in')
  await snap('computer-zoom')
  await click('Fit screen')
  // An update in a second window is reflected by polling, even while the user is editing.
  await address.fill('https://example.org/unsent')
  await api(page, 'computer', { actor, room, op: 'stop' })
  await dialog.getByText('No active session', { exact: true }).waitFor()
  assert.equal(await address.inputValue(), 'https://example.org/unsent')
  await operate('Open sample menu', 'open')
  await image.waitFor()
  await operate('End session', 'stop')
  await image.waitFor({ state: 'detached' })
  assert.equal((await api(page, 'computer', { actor, room, op: 'status' })).active, false)
  await page.evaluate((id) => {
    history.pushState(null, '', '?room=' + id)
    dispatchEvent(new PopStateEvent('popstate'))
  }, second)
  await dialog.waitFor({ state: 'detached' })
  await click('Chat actions')
  await click('Open my computer')
  await dialog.getByText('No active session', { exact: true }).waitFor()
  await api(page, 'logout', { actor, room: second })
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(problems, [])
  console.log(
    (wk ? 'WebKit' : 'Chrome') +
      ' · Private browser, simulated terminal, isolation, expiry, polling, stop and logout passed.',
  )
} catch (error) {
  await snap('computer-failure').catch(() => {})
  throw error
} finally {
  await browser.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
