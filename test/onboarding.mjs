import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rally-first-run-'))
const app = application({ directory, env: {} })
const url = await app.listen()
const events = []
mkdirSync('qa', { recursive: true })
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const capture = async (page, name) => {
  await page.screenshot({ path: 'qa/' + name + '.png' })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Overflow at ' + name,
  )
}
async function checkTheme(page, theme) {
  await page.locator('html[data-theme="' + theme + '"]').waitFor({ state: 'attached' })
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme)
}
async function toggle(page, theme) {
  const selector = page.getByTestId('theme-toggle').filter({ visible: true }).first()
  if (!(await selector.isVisible())) await button(page, 'Open navigation').click()
  assert.equal(await selector.getAttribute('aria-label'), 'Switch to ' + theme + ' mode')
  await selector.click()
  await checkTheme(page, theme)
  await page.keyboard.press('Escape')
}
async function signup(page, name) {
  await page.getByLabel('Display name').fill(name)
  await page.getByLabel('Email').fill(name + '@team.test')
  await page.getByLabel('Password').fill(randomUUID())
  await button(page, 'Create account').click()
}
let browser
try {
  browser = await chromium.launch(
    process.env.RALLY_CHROME_PATH ? { executablePath: process.env.RALLY_CHROME_PATH } : { channel: 'chrome' },
  )
  const owner = await browser.newPage({ viewport: { width: 1440, height: 940 }, colorScheme: 'light' })
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  for (const p of [owner, guest]) {
    p.setDefaultTimeout(6000)
    p.on('pageerror', (err) => events.push(err.message))
    p.on('response', (resp) => {
      if (resp.status() >= 400) events.push([new URL(resp.url()).pathname, resp.status()])
    })
    p.on('console', (msg) => {
      if (msg.type() === 'error') events.push(msg.text())
    })
  }
  await owner.goto(url)
  await button(owner, 'Create account').waitFor()
  await checkTheme(owner, 'dark')
  await capture(owner, 'auth')
  await toggle(owner, 'light')
  await owner.reload()
  await button(owner, 'Create account').waitFor()
  await checkTheme(owner, 'light')
  await capture(owner, 'auth-light')
  await signup(owner, 'Hamed')
  await button(owner, 'New group').waitFor()
  await checkTheme(owner, 'light')
  await button(owner, 'New group').click()
  await owner.getByLabel('Group name').fill('Launch crew')
  await button(owner, 'Create group').click()
  await button(owner, 'Invite people').click()
  await button(owner, 'Generate invite link').click()
  const invitation = await owner.getByLabel('Generated code').inputValue()
  assert.ok(invitation.startsWith(url + '/#join='))
  await owner.keyboard.press('Escape')
  await guest.goto(invitation)
  await button(guest, 'Create account').waitFor()
  await checkTheme(guest, 'dark')
  await capture(guest, 'auth-mobile')
  await signup(guest, 'Mate')
  await button(guest, 'Join group').waitFor()
  assert.equal(await guest.getByLabel('Invite code or link').inputValue(), invitation.split('=')[1])
  await button(guest, 'Join group').click()
  await button(guest, 'Group chat').waitFor()
  await owner.locator('.heading').getByText('2 members').waitFor()
  await capture(owner, 'room-light')
  await toggle(guest, 'light')
  await guest.reload()
  await button(guest, 'Group chat').waitFor()
  await checkTheme(guest, 'light')
  await capture(guest, 'mobile-light')
  await toggle(guest, 'dark')
  await toggle(owner, 'dark')
  await owner.reload()
  await button(owner, 'Private agent chat').click()
  await checkTheme(owner, 'dark')
  const composer = owner.getByRole('textbox', { name: 'Private message' })
  await composer.fill('Draft for me only')
  await button(owner, 'Group chat').click()
  assert.equal(await owner.getByRole('textbox', { name: 'Group message' }).inputValue(), '')
  await button(owner, 'Private agent chat').click()
  await composer.fill('Tell them I can make 7 because of work')
  await composer.press('Enter')
  await button(owner, 'Keep private').waitFor()
  await capture(owner, 'consent')
  await button(owner, 'Keep private').click()
  await owner.getByText('Kept private.', { exact: true }).waitFor()
  await guest.reload()
  await button(guest, 'Group chat').waitFor()
  assert.doesNotMatch(await guest.locator('body').innerText(), /because of work|make 7|Draft for me/)
  await checkTheme(guest, 'dark')
  assert.deepEqual(events, [])
  console.log(
    'Passed sign-up, join by link, desktop and mobile appearance, reloads, isolated drafts and private consent',
  )
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
