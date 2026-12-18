import { chromium } from 'playwright-core'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rally-memory-'))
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
    [
      ...document.querySelectorAll(
        'dialog[open],.memory-panel,.memory-graph,.memory-filters,.memory-search,.memory-meter,.memory-heading',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className),
  )
  assert.deepEqual(overflow, [], name + ' overflow')
  await page.screenshot({ path: 'qa/memory-' + name + '.png' })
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
  page.on('pageerror', (err) => events.push(err.message))
  page.on('response', (resp) => {
    if (resp.status() >= 400) events.push([resp.url(), resp.status()])
  })
  page.setDefaultTimeout(7500)
  await page.goto(url + '/?memory=1')
  await check('44 notes')
  await snap('map')
  const stars = page.locator('.memory-star')
  assert.equal(await stars.count(), 44)
  const graph = page.locator('.memory-graph svg[role="group"] > g')
  const identity = await graph.getAttribute('transform')
  await tap('Zoom in')
  assert.notEqual(await graph.getAttribute('transform'), identity)
  await tap('Fit graph')
  assert.equal(await graph.getAttribute('transform'), identity)
  await tap(/^Ferry ·/)
  await check('Clear')
  await snap('topic')
  assert.ok((await page.locator('.memory-note').count()) < 44)
  await tap('Clear')
  await stars.first().tap()
  await check('Back to map')
  await snap('original')
  await tap('Back to map')
  const question = 'Where do we meet for the ferry?'
  await tap(question)
  await check('Recall preview')
  await snap('recall')
  const first = page.locator('.memory-note').first()
  assert.match(await first.innerText(), /Pier 7/)
  await first.tap()
  await check('Back to map')
  assert.match(await page.locator('blockquote').innerText(), /08:15/)
  await tap('Back to map')
  await tap('Clear memory search')
  await check('44 notes')
  await tap('Mine')
  await check('Your private map is empty')
  await tap('Group')
  await tap(question)
  await tap('Draft in group')
  assert.equal(await page.getByLabel('Group message').inputValue(), question)
  assert.equal(await button('Mention Rally').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.memory-receipt').count(), 0)
  const send = async (label, text) => {
    await page.getByLabel(label).fill(text)
    await tap('Send message')
    await page.waitForFunction(() => document.querySelector('.composer textarea').value === '')
  }
  await send('Group message', question)
  await page.locator('.memory-receipt').last().waitFor()
  await snap('chat')
  await page.locator('.memory-receipt').last().tap()
  await check('Context for this reply')
  await snap('sources')
  assert.match(await first.innerText(), /blue clock/)
  await tap('Close')
  await tap('Private agent chat')
  await send('Private message', 'Remember I’m bringing a spare camera for the long walk.')
  await check('Saved to your private memory.')
  await tap('Chat actions')
  await page.locator('dialog').getByRole('button', { name: 'Memory map' }).tap()
  await check(/spare camera/)
  await snap('mine')
  await tap('Group')
  await check('46 notes')
  assert.doesNotMatch(await page.locator('dialog').innerText(), /spare camera/)
  await page.getByLabel('Search memory').fill('dinner')
  await tap('Preview recall')
  await check('Recall preview')
  assert.match(await first.innerText(), /Olive Yard/)
  await tap('Clear memory search')
  await check('46 notes')
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1280, 920],
  ]) {
    await page.setViewportSize({ width, height })
    await snap('layout-' + width)
  }
  await page.goto(url + '/?memory=1')
  await check('46 notes')
  await tap('Close')
  await snap('home')
  await tap('Memory map')
  await check('46 notes')
  await page.getByLabel('Memory group').selectOption({ label: 'Game night' })
  await check('2 notes')
  await tap('Add a sample trip with 44 notes')
  await check('44 notes')
  await tap('Mine')
  await check('Your private map is empty')
  await page.getByLabel('Search memory').fill('Spare camera?')
  await tap('Preview recall')
  await tap('Draft privately')
  assert.equal(await page.getByLabel('Private message').inputValue(), 'Spare camera?')
  await tap('Group chat')
  assert.equal(await page.getByLabel('Group message').inputValue(), '')
  assert.deepEqual(events, [])
  console.log(
    'Verified memory graph, zoom, source navigation, live chat recall, visibility boundaries and phone layouts.',
  )
} catch (error) {
  if (page) {
    await page.screenshot({ path: 'qa/memory-failure.png' })
    console.log(events, (await page.locator('body').innerText()).slice(0, 650))
  }
  throw error
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
