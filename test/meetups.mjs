import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rally-outings-'))
const app = application({
  directory,
  env: { RALLY_MOBILE_PREVIEW: '1', RALLY_CHROME_PATH: process.env.RALLY_CHROME_PATH },
})
const url = await app.listen()
const events = []
mkdirSync('qa', { recursive: true })
let browser, page
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first()
const tap = (name) => button(name).tap()
const check = async (text) =>
  page
    .getByText(text, { exact: typeof text === 'string' })
    .first()
    .waitFor()
const snap = async (name) => {
  await page.evaluate(() => document.fonts.ready)
  const overflow = await page.evaluate(() =>
    [...document.querySelectorAll('dialog[open],.mt,.mt-grid,.mt-box,.mt-est,.mt-pair')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className),
  )
  assert.deepEqual(overflow, [], name + ' overflow')
  await page.screenshot({ path: 'qa/meetup-' + name + '.png' })
}
const back = () => page.locator('.mt-back').tap()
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
  page.on('pageerror', (err) => events.push(err.message))
  page.on('response', (resp) => {
    if (resp.status() >= 400) events.push([resp.url(), resp.status()])
  })
  page.setDefaultTimeout(7500)
  await page.goto(url + '/?meetups=1')
  await check('Try with sample friends')
  await snap('intro')
  await tap('Try with sample friends')
  await check('Minimum Turnout')
  await snap('hub')
  await tap(/I’m in if/)
  await check('Find a time for everyone')
  await snap('private')
  await tap('Find a time for everyone')
  await check(/All 5 can make/)
  await snap('proposal')
  assert.equal(await button(/Join both/).count(), 0)
  await tap(/Join just/)
  await check(/Confirmed · 5 going · 3 staying/)
  await snap('confirmed')
  await tap('Change my private reply')
  await page.getByLabel('I can arrive at').fill('19:45')
  await tap('Save my reply')
  await check(/doesn’t fit everyone/)
  await tap('Change my private reply')
  await page.getByLabel('I can arrive at').fill('19:35')
  await page.getByLabel('Maximum total spend').fill('20')
  await tap('Save my reply')
  await tap(/Join both/)
  await check(/Confirmed · 5 going · 4 staying/)
  await back()
  await tap(/Minimum Turnout/)
  await check('2 of 3 needed')
  await tap(/Count me in/)
  await check(/Confirmed · 3 going/)
  await snap('turnout')
  await tap('Withdraw my RSVP')
  await check('2 of 3 needed')
  await back()
  await tap(/Quiet Invites/)
  await tap('Save private invite')
  await check('It’s a match')
  await tap('Accept this time')
  await check('Confirmed for two')
  await snap('quiet')
  await back()
  await tap(/Take Turns Traveling/)
  await check('Oak Street Café')
  await snap('travel')
  await page.locator('.mt-est input').first().fill('8')
  await tap('Save estimates')
  await check('Estimates saved')
  await page.getByLabel('Minutes', { exact: true }).fill('120')
  await tap('Log trip')
  await check('120 min')
  await tap(/Plan here/)
  await page.getByLabel('What should everyone join?').fill('Our next catch-up')
  await tap('Create meetup')
  await check('Our next catch-up')
  await tap('Find a time for everyone')
  await tap(/Approve meetup/)
  await check(/Confirmed · 5 going/)
  await page.reload()
  await check('Our next catch-up')
  await page.setViewportSize({ width: 320, height: 568 })
  await snap('small')
  await tap(/Take Turns Traveling/)
  await snap('small-travel')
  await back()
  await tap(/Quiet Invites/)
  await check('Confirmed for two')
  await snap('small-quiet')
  await tap('Withdraw invite')
  await check('Save private invite')
  await back()
  await tap(/Minimum Turnout/)
  await tap('New meetup')
  await snap('small-create')
  await page.getByLabel('Meetup name').fill('Table tennis')
  await page.getByLabel('Meeting spot').fill('Club court')
  await tap('Create meetup')
  await check('Table tennis')
  await tap(/Count me in/)
  await check(/Confirmed · 3 going/)
  await tap('Close meetup')
  await tap('Remove meetup')
  await check('Minimum Turnout')
  await tap('Close')
  await tap('Settings')
  await tap('Switch to light mode')
  await tap('Chats')
  await tap(/^Meetups/)
  await check('Minimum Turnout')
  await snap('light')
  // Check that two real sessions see each other's changes through normal polling.
  async function account(name, username = name) {
    const client = await browser.newPage({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    })
    client.setDefaultTimeout(7500)
    client.on('pageerror', (err) => events.push(err.message))
    const call = async (path, body) => {
      const response = await client.request.fetch(url + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        data: body,
        headers: { origin: url },
      })
      assert.equal(response.status(), 200)
      return response.json()
    }
    await call('signup', { name, username, email: username + '@friends.test', password: randomUUID() })
    const actor = (await call('state')).me.id
    return { client, post: (path, body) => call(path, { actor, ...body }) }
  }
  const ana = await account('Ana')
  const runner = await account('Pat', 'pat_runner')
  const { room } = await ana.post('create', { name: 'Runners' })
  const { code } = await ana.post('invite', { room })
  page = ana.client
  await page.goto(url + '/?meetups=1')
  await check('1 member')
  assert.ok(await button(/Quiet Invites/).isDisabled())
  await runner.post('join', { code })
  await check('2 members')
  assert.ok(await button(/Quiet Invites/).isEnabled())
  await runner.client.goto(url + '/?meetups=1')
  await tap(/Minimum Turnout/)
  await page.getByLabel('Meetup name').fill('Evening run')
  await page.getByLabel('Meeting spot').fill('North gate')
  await tap('Create meetup')
  await tap(/Count me in/)
  await check('1 of 2 needed')
  page = runner.client
  await tap(/Evening run/)
  await tap(/Count me in/)
  await check(/Confirmed · 2 going/)
  page = ana.client
  await check(/Confirmed · 2 going/)
  await back()
  const secondPat = await account('Pat', 'pat_walker')
  await secondPat.post('join', await ana.post('invite', { room }))
  await check('3 members')
  await tap(/Quiet Invites/)
  const friend = page.getByRole('combobox', { name: 'Friend', exact: true })
  await friend.waitFor()
  assert.deepEqual(await friend.locator('option').allTextContents(), [
    '@pat_runner · Pat',
    '@pat_walker · Pat',
  ])
  await friend.selectOption({ label: '@pat_runner · Pat' })
  await tap('Save private invite')
  await check('Only you can see this')
  await check('Coffee with @pat_runner · Pat')
  await snap('same-name')
  page = runner.client
  await back()
  await tap(/Quiet Invites/)
  assert.equal(await page.locator('.mt-match').count(), 0)
  await tap('Save private invite')
  await tap('Accept this time')
  page = ana.client
  await tap('Accept this time')
  await check('Confirmed for two')
  await check('Coffee with @pat_runner · Pat')
  page = runner.client
  await check('Confirmed for two')
  await tap('Withdraw invite')
  page = ana.client
  await check('Only you can see this')
  assert.deepEqual(events, [])
  console.log(
    'Passed the four phone meetup features, changes, privacy, confirmations, persistence and small screens.',
  )
} catch (error) {
  if (page) {
    await page.screenshot({ path: 'qa/meetup-failure.png' })
    console.log(
      events,
      await page
        .locator('dialog')
        .innerText({ timeout: 800 })
        .catch(() => ''),
    )
  }
  throw error
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
