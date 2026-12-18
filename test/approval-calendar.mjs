import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { application } from '../service/http.mjs'

const useWebkit = process.argv.includes('--webkit')
const options = useWebkit
  ? { executablePath: process.env.RALLY_WEBKIT_PATH }
  : process.env.RALLY_CHROME_PATH
    ? { executablePath: process.env.RALLY_CHROME_PATH }
    : { channel: 'chrome' }
const problems = []
const directory = mkdtempSync(join(tmpdir(), 'rally-calendar-card-'))
const server = application({
  directory,
  env: {},
  appTransport: async () => {
    problems.push('Demo attempted an app request')
    throw Error('App calls are disabled in this test.')
  },
})
const url = await server.listen()
const screenshot = 'qa/' + (useWebkit ? 'webkit-' : '') + 'calendar-card.png'
const button = (root, name) => root.getByRole('button', { name, exact: true })
let browser
mkdirSync('qa', { recursive: true })

try {
  browser = await (useWebkit ? webkit : chromium).launch(options)
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 } })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (err) => problems.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text())
  })
  await page.context().route('**/*', (route) => {
    if (
      route
        .request()
        .url()
        .startsWith(url + '/')
    )
      return route.continue()
    problems.push('Unexpected external request')
    return route.abort()
  })
  async function api(path, data) {
    const result = await page.request.fetch(url + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin: url },
      data,
    })
    assert.equal(result.status(), 200, path)
    return result.json()
  }
  await api('signup', { name: 'Noor', email: 'noor@example.test', password: randomUUID() })
  const { me, demo } = await api('state')
  assert.equal(demo, true)
  await api('create', { name: 'Launch crew', actor: me.id })
  await page.goto(url)
  const input = page.getByRole('textbox', { name: 'Group message' })
  await input.fill('@Rally find 30 minutes tomorrow for a demo rehearsal')
  await input.press('Enter')
  const proposal = page.locator('#proposal')
  await button(proposal, 'Approve plan').waitFor()
  assert.equal(await button(proposal, 'Save to calendar').count(), 0)
  const { plan, members } = (await api('state')).room
  assert.equal(members.length, 1)
  assert.equal(plan.status, 'pending')
  assert.equal(plan.duration, 30)
  assert.equal(plan.title, 'Demo rehearsal')
  const details = ['title', 'date', 'start', 'end', 'zone']
  const checkDetails = async (node) => {
    const text = await node.innerText()
    for (const key of details) {
      assert(plan[key] && text.includes(plan[key]), 'Missing or changed plan ' + key)
    }
  }
  await checkDetails(proposal)
  await button(proposal, 'Approve plan').click()
  const save = button(proposal, 'Save to calendar')
  await save.waitFor()
  const approved = (await api('state')).room
  assert.equal(approved.plan.id, plan.id)
  assert.equal(approved.plan.status, 'approved')
  assert.equal(approved.actions.length, 0, 'Voting alone cannot save an event')

  await save.click()
  const card = page.locator('.conversation.direct .action-card.action-pending')
  const simulate = button(card, 'Simulate save')
  await simulate.waitFor()
  await button(card, 'Decline').waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await button(page, 'Private agent chat').getAttribute('aria-pressed'), 'true')
  await checkDetails(card)
  assert.match(await card.innerText(), /No guests/i)
  const pending = (await api('state')).room
  assert.equal(pending.actions.length, 1)
  const action = pending.actions[0]
  assert.equal(action.kind, 'googlecalendar')
  assert.equal(action.planId, plan.id)
  assert.equal(action.status, 'pending')
  assert.equal(action.demo, true)
  assert.equal(await card.getAttribute('data-action'), action.id)
  assert(pending.private.some((message) => message.actionId === action.id))
  assert.deepEqual(pending.messages, approved.messages, 'Calendar review must stay private')
  await simulate.scrollIntoViewIfNeeded()
  await page.evaluate(() => document.fonts.ready)
  assert(
    await card.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      return (
        node.scrollWidth <= node.clientWidth + 1 &&
        rect.left >= 0 &&
        rect.right <= innerWidth &&
        rect.top >= 0 &&
        rect.bottom <= innerHeight &&
        document.documentElement.scrollWidth <= innerWidth
      )
    }),
    'Calendar preview should fit the viewport',
  )
  // Thread changes must not collapse grid children to their intrinsic content height.
  const shortPanels = await page.evaluate(() => {
    const bounds = document.querySelector('.workspace').getBoundingClientRect()
    return ['.center', '.sidebar', '.rail', '.composer-wrap'].filter((selector) => {
      const area = document.querySelector(selector).getBoundingClientRect()
      return Math.abs(area.bottom - bounds.bottom) > 1
    })
  })
  assert.deepEqual(shortPanels, [], 'Desktop panels should extend to the bottom after switching threads')
  await page.screenshot({ path: screenshot, animations: 'disabled' })

  await simulate.click()
  const complete = page.locator('.action-card.action-simulated')
  await complete.waitFor()
  assert.match(await complete.innerText(), /nothing was sent or created/i)
  assert.equal(await button(page, 'Simulate save').count(), 0)
  const after = (await api('state')).room
  assert.equal(after.actions.length, 1)
  assert.equal(after.actions[0].id, action.id)
  assert.equal(after.actions[0].status, 'simulated')
  assert.deepEqual(after.messages, approved.messages)
  await button(page, 'Group chat').click()
  await proposal.waitFor()
  assert.equal(await page.locator('.action-card').count(), 0)
  await page.reload()
  await button(page, 'Private agent chat').click()
  await complete.waitFor()
  assert.equal(await button(page, 'Simulate save').count(), 0)
  assert.deepEqual(problems, [])
  console.log(
    (useWebkit ? 'WebKit' : 'Chrome') +
      ' · Exact approved plan, private calendar review and persisted simulation passed.',
  )
} finally {
  await browser?.close()
  await server.close()
  rmSync(directory, { recursive: true, force: true })
}
