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
const sampleSprint = (page) => button(page, 'Try a sample sprint')
const state = async (page) => (await page.request.get(url + '/api/state' + new URL(page.url()).search)).json()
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
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await button(page, 'Create account').click()
}
let browser
try {
  browser = await chromium.launch(
    process.env.RALLY_CHROME_PATH ? { executablePath: process.env.RALLY_CHROME_PATH } : { channel: 'chrome' },
  )
  const host = await browser.newContext({ viewport: { width: 1440, height: 940 }, colorScheme: 'light' })
  const owner = await host.newPage()
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  const solo = await browser.newPage({
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  for (const p of [owner, guest, solo]) {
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
  await button(owner, 'Start now').waitFor()
  await capture(owner, 'landing')
  await button(owner, 'Try a sample').click()
  await button(owner, '18:30').click()
  await owner.getByText('18:30 – 19:30').waitFor()
  await button(owner, '19:30').click()
  await owner.getByText('No time works').waitFor()
  await button(owner, 'Back to top ↑').click()
  await button(owner, 'Start now').click()
  await button(owner, 'Create account').waitFor()
  await checkTheme(owner, 'dark')
  await capture(owner, 'auth')
  await toggle(owner, 'light')
  await owner.reload()
  await button(owner, 'Create account').waitFor()
  await checkTheme(owner, 'light')
  await capture(owner, 'auth-light')
  await signup(owner, 'Hamed')
  await sampleSprint(owner).waitFor()
  await checkTheme(owner, 'light')
  await capture(owner, 'first-run-light')
  assert.equal((await state(owner)).groups.length, 0)
  await sampleSprint(owner).press('Enter')
  await owner.getByRole('checkbox', { name: 'Test the projector and audio' }).waitFor()
  const sprint = await state(owner)
  assert.equal(sprint.groups.length, 1)
  assert.equal(sprint.room.members.length, 1)
  assert.equal(sprint.room.tasks.length, 3)
  assert.ok(sprint.room.messages.every((m) => m.sample))
  assert.equal(sprint.room.id, new URL(owner.url()).searchParams.get('room'))
  await capture(owner, 'sample-sprint')
  await button(owner, 'Private vote').press('Enter')
  const groupDraft = owner.getByRole('textbox', { name: 'Group message' })
  assert.equal(await groupDraft.inputValue(), 'Choose Format: Slides | Live build | Video')
  assert.equal(await button(owner, 'Mention Rally').getAttribute('aria-pressed'), 'true')
  assert.equal(await groupDraft.evaluate((e) => e === document.activeElement), true)
  await button(owner, 'Invite someone to vote with you').waitFor()
  assert.equal((await state(owner)).room.messages.length, 3, 'A shortcut only prepares an editable draft')
  await groupDraft.fill('')
  await button(owner, 'Remove Rally mention').click()
  const task = owner.getByRole('checkbox', { name: 'Test the projector and audio' })
  await task.click()
  await owner.getByRole('checkbox', { checked: true }).waitFor()
  await button(owner, 'Catch me up').press('Enter')
  assert.equal(await groupDraft.inputValue(), 'Catch me up')
  await groupDraft.press('Enter')
  const reply = owner.locator('.message.from-agent').first()
  await reply.waitFor()
  assert.match(await reply.innerText(), /Open tasks[\s\S]*Completed\s+• Test the projector and audio/)
  await capture(owner, 'sample-briefing')
  await button(owner, 'New group').click()
  await owner.getByLabel('Group name').fill('Launch crew')
  await button(owner, 'Create group').click()
  await button(owner, 'Invite people').click()
  const real = await state(owner)
  assert.notEqual(real.room.id, sprint.room.id)
  assert.equal(real.room.tasks.length, 0)
  assert.equal(await groupDraft.inputValue(), '')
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
  assert.deepEqual(
    (await state(guest)).groups.map((g) => g.id),
    [real.room.id],
  )
  await button(guest, 'Private vote').click()
  assert.equal(await button(guest, 'Mention Rally').getAttribute('aria-pressed'), 'true')
  assert.equal(await button(guest, 'Invite someone to vote with you').count(), 0)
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
  const otherTab = await owner.context().newPage()
  await otherTab.goto(url)
  await button(otherTab, 'Sign out').click()
  await button(owner, 'Start now').waitFor()
  assert.doesNotMatch(await owner.locator('body').innerText(), /because of work|Kept private/)
  await button(guest, 'Group chat').waitFor()
  // Neither half of a failed setup may cause sample messages to land in a fallback room.
  await solo.goto(url + '/?start')
  await signup(solo, 'Robin')
  await sampleSprint(solo).waitFor()
  await capture(solo, 'first-run-mobile')
  const attempts = []
  await solo.route('**/api/create', (route) => route.fulfill({ json: { error: 'Creation interrupted' } }), {
    times: 1,
  })
  await solo.route(
    '**/api/sample',
    (route) => {
      attempts.push(route.request().postDataJSON().room)
      return route.fulfill({ json: { error: 'Sample interrupted' } })
    },
    { times: 1 },
  )
  await sampleSprint(solo).tap()
  await solo.getByText('Creation interrupted').waitFor()
  assert.deepEqual(attempts, [])
  await sampleSprint(solo).tap()
  await solo.getByText('Sample interrupted').waitFor()
  await solo.getByText('Welcome to Sample sprint').waitFor()
  const interrupted = await state(solo)
  assert.deepEqual(attempts, [interrupted.room.id])
  assert.equal(interrupted.room.tasks.length, 0)
  await button(solo, 'Dismiss error').click()
  await button(solo, 'Try a sample').click()
  await button(solo, 'Start a hackathon checklist').click()
  await solo.locator('.messages').getByText('Test the projector and audio').waitFor()
  assert.equal((await state(solo)).groups.length, 1)
  await capture(solo, 'sample-sprint-mobile')
  assert.deepEqual(events, [])
  console.log(
    'Passed sign-up, isolated sprint setup and recovery, editable shortcuts, joining, themes, reloads, drafts and private consent',
  )
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
