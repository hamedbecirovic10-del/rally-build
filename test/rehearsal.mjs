import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

// A real local rehearsal without any channel, provider or real workspace access.
const directory = mkdtempSync(join(tmpdir(), 'rally-stage-'))
const server = application({ directory, env: { RALLY_CHROME_PATH: process.env.RALLY_CHROME_PATH } })
const url = await server.listen()
const film = process.argv.includes('--record')
const wait = (ms) => delay(film ? ms : Math.min(260, ms))
const size = { width: 1560, height: 1080 }
const issues = []
mkdirSync('qa', { recursive: true })
let browser, page
async function api(ctx, name, body) {
  const res = await ctx.request.fetch(url + '/api/' + name, { method: body ? 'POST' : 'GET', data: body })
  if (!res.ok()) throw Error(name + ' returned ' + res.status())
  return res.json()
}
const button = (name, p = page) => p.getByRole('button', { name, exact: true }).first()
const click = async (name, p = page) => {
  await button(name, p).click()
  await wait(600)
}
const snap = async (name, p = page) => {
  await p.screenshot({ path: 'qa/' + name + '.png' })
  console.log('Checked', name)
}
async function say(text, privateView = false) {
  const input = page.getByRole('textbox', { name: privateView ? 'Private message' : 'Group message' })
  await input.pressSequentially(text, { delay: film ? 36 : 4 })
  await wait(500)
  await input.press('Enter')
  await wait(850)
}
const expectPlan = (text) => page.locator('#proposal').getByText(text).first().waitFor()
try {
  browser = await chromium.launch(
    process.env.RALLY_CHROME_PATH ? { executablePath: process.env.RALLY_CHROME_PATH } : { channel: 'chrome' },
  )
  const host = await browser.newContext({
    viewport: size,
    ...(film ? { recordVideo: { dir: 'qa', size } } : {}),
  })
  const guest = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const hostApi = (a, b) => api(host, a, b)
  for (const [client, name] of [
    [host, 'Hamed'],
    [guest, 'Mate'],
  ]) {
    await api(client, 'signup', { name, email: name.toLowerCase() + '@team.test', password: randomUUID() })
  }
  const actor = (await hostApi('state')).me.id
  for (const name of ['Launch crew', 'Summer trip', 'Friday dinner']) await hostApi('create', { actor, name })
  const room = (await hostApi('state')).room.id
  const { code } = await hostApi('invite', { room, actor })
  await api(guest, 'join', { code, actor: (await api(guest, 'state')).me.id })
  const mobile = await guest.newPage()
  page = await host.newPage()
  for (const p of [page, mobile]) {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (err) => issues.push(err.message))
    p.on('request', (req) => {
      if (!req.url().startsWith(url + '/') && !req.url().startsWith('data:')) issues.push('External request')
    })
    await p.goto(url)
    if (p === mobile) await p.getByRole('button', { name: /Friday dinner/ }).tap()
    await button('Group chat', p).waitFor()
  }
  await wait(1150)
  await snap('rooms')
  await click('Try a sample')
  await click('Share a restaurant link')
  await click('Add a group budget')
  await wait(1000)
  assert.equal((await hostApi('state')).room.messages.length, 2)
  await page.keyboard.press('Escape')
  await wait(1300)
  await say('@Rally plan dinner')
  await expectPlan(/18:00 – 19:00/)
  assert.equal((await hostApi('state')).room.activity[0].title, 'Selected set menu')
  await wait(1000)
  await click('Evidence & sources')
  await wait(1700)
  await snap('sources')
  await page.getByAltText('View browser snapshot').first().click()
  await wait(2000)
  await snap('browser')
  await page.keyboard.press('Escape')
  await wait(550)
  await click('Private agent chat')
  await say('My max is €16. Please keep this private.', true)
  await page.getByText('Saved privately.', { exact: false }).first().waitFor()
  await wait(1300)
  await snap('private')
  assert.doesNotMatch(JSON.stringify(await api(guest, 'state')), /€16|keep this private/)
  await click('Group chat')
  await say('@Rally replan')
  await expectPlan(/Early menu/)
  assert.equal((await hostApi('state')).room.activity[0].title, 'Selected early menu')
  await wait(1500)
  await click('Try a sample')
  await click('Request a later time')
  await wait(1400)
  await say('@Rally replan')
  await expectPlan(/18:30 – 19:30/)
  await wait(1400)
  await snap('new-time')
  await button('Approve plan', mobile).scrollIntoViewIfNeeded()
  await wait(500)
  await snap('phone', mobile)
  await click('Approve plan')
  await wait(1300)
  await click('Approve plan', mobile)
  await expectPlan(/approved/i)
  await wait(1800)
  await snap('agreed')
  await click('Save to calendar')
  await button('Simulate save').waitFor()
  await wait(1800)
  assert.deepEqual((await api(guest, 'state')).room.actions, [])
  await click('Simulate save')
  await page.locator('.action-simulated').waitFor()
  await wait(850)
  await click('Group chat')
  await click('Try a sample')
  await click('Introduce a conflict')
  await wait(1000)
  await say('@Rally replan')
  await expectPlan(/No valid slot/)
  await wait(1900)
  await snap('conflict')
  await page.locator('.groups button').filter({ hasText: 'Launch crew' }).click()
  await page.locator('.heading').getByText('Launch crew').waitFor()
  await wait(1100)
  await click('Try a sample')
  await click('Start a hackathon checklist')
  await wait(1000)
  await say('@Rally add task Upload the final video')
  await page.getByRole('checkbox').first().click()
  await wait(1100)
  await say('@Rally remember Mate presents first, Hamed runs the demo')
  await page.getByText('Saved the decision', { exact: false }).first().waitFor()
  await wait(1700)
  await snap('sprint')
  await say('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  await expectPlan(/Pitch rehearsal/)
  await expectPlan(/No invite sent/)
  await wait(1500)
  await snap('meeting')
  await click('Switch to light mode')
  await wait(1800)
  await snap('meeting-light')
  await click('Switch to dark mode')
  await click('Connected apps')
  await page.getByText('Directory preview', { exact: true }).waitFor()
  await wait(2100)
  await page.getByLabel('Search apps').pressSequentially('Google', { delay: film ? 130 : 4 })
  await wait(1200)
  assert.equal(await page.getByRole('tab', { name: 'Group access' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Connected', exact: true }).count(), 1)
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('[data-app]')]
    return cards.length > 20 && cards.every((card) => card.querySelector('.app-mark img')?.naturalWidth > 0)
  })
  await click('About Google Drive')
  await page.getByText('What Rally can do', { exact: true }).waitFor()
  await wait(1900)
  await page.keyboard.press('Escape')
  await wait(650)
  await click('Try a sample')
  await click('Preview an email')
  await button('Simulate send').waitFor()
  await wait(2150)
  await click('Simulate send')
  await page.locator('.action-simulated').waitFor()
  await wait(1900)
  assert.equal((await api(guest, 'state')).room.tasks.length, 0)
  assert.deepEqual(issues, [])
  if (film) console.log(await page.video().path())
  await host.close()
  await guest.close()
} catch (error) {
  if (page) await snap('check-failed')
  throw error
} finally {
  await browser?.close()
  await server.close()
  rmSync(directory, { recursive: true, force: true })
}
