import { chromium } from 'playwright-core'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rally-phone-'))
const app = application({
  directory,
  env: { RALLY_MOBILE_PREVIEW: '1', RALLY_CHROME_PATH: process.env.RALLY_CHROME_PATH },
})
const url = await app.listen()
const events = []
mkdirSync('qa', { recursive: true })
let browser, page
const button = (name, root = page) =>
  root.getByRole('button', { name, exact: typeof name === 'string' }).first()
const tap = (name, root) => button(name, root).tap()
const dialog = () => page.getByRole('dialog')
const snap = async (name) => {
  await page.evaluate(() => document.fonts.ready)
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '.phone,.home-scroll,.phone-head,.stream,dialog[open],.plan-page,.rail-scroll,.composer',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.tagName),
  )
  assert.deepEqual(overflow, [], name + ' has horizontal overflow ' + overflow.join(','))
  await page.screenshot({ path: 'qa/mobile-' + name + '.png' })
}
const send = async (name, text) => {
  const input = page.getByRole('textbox', { name })
  await input.fill(text)
  await tap('Send message')
  await page.waitForFunction(() => document.querySelector('.composer textarea').value === '')
}
const photo = async () => {
  await dialog().getByLabel('Photo file').setInputFiles('web/rally-180.png')
  await tap('Save photo')
  await dialog().waitFor({ state: 'hidden' })
}
try {
  browser = await chromium.launch(
    process.env.RALLY_CHROME_PATH ? { executablePath: process.env.RALLY_CHROME_PATH } : { channel: 'chrome' },
  )
  page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (err) => events.push(err.message))
  page.on('response', (resp) => {
    if (resp.status() >= 400) events.push([resp.url(), resp.status()])
  })
  page.on('request', (req) => {
    if (!req.url().startsWith(url + '/') && !/^(data:|blob:)/.test(req.url())) events.push(req.url())
  })
  await page.goto(url)
  await button(/View plan/).waitFor()
  await snap('home')
  for (const [width, height] of [
    [320, 568],
    [360, 740],
    [430, 932],
    [844, 390],
    [1280, 920],
  ]) {
    await page.setViewportSize({ width, height })
    await snap('home-' + width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await tap('Search')
  await page.getByLabel('Search groups').fill('lakeside')
  assert.equal(await page.locator('.chat-row').count(), 1)
  await tap('Close search')
  await tap(/View plan/)
  await tap('Evidence & sources')
  await snap('proposal')
  await tap('Approve plan')
  await page.locator('#proposal .approved').waitFor()
  await tap('Set a private preference')
  const privateDraft = page.getByLabel('Private message')
  await privateDraft.fill('Private draft')
  await tap('Group chat')
  assert.equal(await page.getByLabel('Group message').inputValue(), '')
  await tap('Private agent chat')
  assert.equal(await privateDraft.inputValue(), 'Private draft')
  await send('Private message', 'My max is €16. Keep this private.')
  await page.getByText(/Saved privately/).waitFor()
  await tap('Group chat')
  await tap('Ask Rally to replan')
  await page
    .locator('#proposal')
    .getByText(/€15 \/ person/)
    .waitFor()
  assert.doesNotMatch(await page.locator('.messages').innerText(), /€16|Private draft/)
  await send('Group message', 'Are we all set?')
  assert.ok(
    await page.getByText('Are we all set?').evaluate((node) => {
      const stream = node.closest('.stream').getBoundingClientRect()
      const bounds = node.getBoundingClientRect()
      return stream.top <= bounds.top && stream.bottom >= bounds.bottom
    }),
  )
  await snap('group')
  assert.ok(
    await page.locator('.phone-group').evaluate((header) => {
      const avatar = header.querySelector('.room-icon').getBoundingClientRect()
      const title = header.querySelector('b').getBoundingClientRect()
      return avatar.width > 0 && avatar.right <= title.left && avatar.bottom > title.top
    }),
    'The group name and avatar should stay on one row',
  )
  await tap('Agent panel')
  await dialog().getByRole('checkbox').first().tap()
  await dialog().locator('[aria-checked=true]').waitFor()
  await snap('agent')
  await tap('View task source')
  await page.locator('.message.flash').waitFor()
  await tap('Back to groups')
  await tap('Tasks')
  await tap('Done · 1')
  await page.getByRole('checkbox', { name: 'Check the vegetarian options' }).waitFor()
  await tap('Open · 4')
  await tap('Add task')
  await dialog().getByLabel('Group').selectOption({ label: 'Game night' })
  await dialog().getByLabel('Task', { exact: true }).fill('Bring an extra controller')
  await tap('Add task', dialog())
  await page.getByRole('checkbox', { name: 'Bring an extra controller' }).waitFor()
  await snap('tasks')
  await tap('Plans')
  await tap('New plan')
  await dialog().getByLabel('Group').selectOption({ label: 'Game night' })
  await dialog().getByLabel('Meeting name').fill('Weekly game')
  await dialog().getByLabel('Length').selectOption('45')
  await tap('Ask Rally to plan')
  await page.locator('#proposal').getByText('Weekly game', { exact: true }).waitFor()
  await page.getByText('45 min', { exact: true }).waitFor()
  await tap('Back to groups')
  await tap('Settings')
  await tap('Switch to light mode')
  await tap(/Alex/)
  await tap('Change profile photo')
  await photo()
  await page.locator('.phone-account img').waitFor()
  await tap('Chats')
  await snap('light')
  await page.setViewportSize({ width: 320, height: 568 })
  await tap('New group')
  const name = 'A very long group name with a verylongword'.padEnd(60, 'a')
  await page.getByLabel('Group name').fill(name)
  await tap('Create group')
  await button('Group chat').waitFor()
  await snap('narrow')
  // An ordinary group in this local session is outside the synthetic dataset.
  const unseeded = new URL(page.url())
  unseeded.searchParams.set('memory', '1')
  await page.goto(unseeded.href)
  await button('Group chat').waitFor()
  assert.equal(await dialog().count(), 0)
  await tap('Chat actions')
  assert.equal(await button('Memory map', dialog()).count(), 0)
  await tap('Close')
  await tap('Private agent chat')
  await page.getByLabel('Upload files').setInputFiles({
    name: 'personal-note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Draft only'),
  })
  await page.locator('.queued-files').getByText('personal-note.txt').waitFor()
  await tap('Group chat')
  assert.equal(await page.locator('.queued-files').count(), 0)
  await tap('Private agent chat')
  await page.locator('.queued-files').getByText('personal-note.txt').waitFor()
  await tap('Group chat')
  await page.locator('.phone-group').tap()
  await tap('Edit group photo')
  await photo()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.phone-group img').waitFor()
  await page.setViewportSize({ width: 320, height: 568 })
  await tap('Chat actions')
  await tap('Save a decision')
  assert.equal(await page.getByLabel('Group message').inputValue(), 'remember ')
  assert.equal(await button('Mention Rally').getAttribute('aria-pressed'), 'true')
  await send('Group message', 'remember Bring the map')
  await tap('Agent panel')
  await dialog().getByText('Bring the map', { exact: true }).waitFor()
  await tap('Close agent panel')
  await tap('Invite people')
  await tap('Generate invite link')
  await page.getByLabel('Generated code').waitFor()
  await snap('invite')
  await tap('Close')
  await tap('Back to groups')
  await tap('Settings')
  await tap('Sign out')
  await tap('Sign out', dialog())
  await button('Start a fresh demo').waitFor()
  await page.reload()
  await button('Create account').waitFor()
  assert.deepEqual(events, [])
  console.log(
    'Passed phone layouts, preview, search, approvals, private replanning, drafts, tasks, scheduling, photos, invitations, settings and sign-out.',
  )
} catch (error) {
  await page?.screenshot({ path: 'qa/mobile-failed.png' })
  throw error
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
