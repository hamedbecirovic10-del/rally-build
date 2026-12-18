import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { application } from '../service/http.mjs'

const wk = process.argv.includes('--webkit')
const remote = process.argv.find((arg) => arg.startsWith('--url='))?.slice(6)
if (remote !== undefined) assert.equal(new URL(remote).href, 'https://rally.empyre.site/')
const destinations = ['memory', 'example', 'vote', 'integrations', 'computer']
const button = (root, name) => root.getByRole('button', { name, exact: true })

async function exercise(browser, url, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: mobile ? 'reduce' : 'no-preference',
    serviceWorkers: 'block',
  })
  const failures = []
  const origin = new URL(url).origin
  // Apply the guard before navigation, including in a fresh public-page context.
  // The anonymous session lookup is the only allowed API operation.
  await context.route('**/*', (route) => {
    const request = route.request()
    const target = new URL(request.url())
    const read = ['GET', 'HEAD'].includes(request.method())
    const asset = target.pathname.startsWith('/assets/') || /^\/rally[^/]*\.(svg|png)$/.test(target.pathname)
    if (read && target.origin === origin && (asset || ['/', '/api/state'].includes(target.pathname))) {
      return route.continue()
    }
    failures.push(`Blocked unexpected ${request.method()} request to ${target.origin}${target.pathname}`)
    return route.abort()
  })
  await context.routeWebSocket('**/*', (socket) => {
    failures.push('Blocked unexpected WebSocket')
    return socket.close()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(remote ? 18000 : 8000)
  page.on('pageerror', (error) => failures.push(error.message))
  const landing = page.locator('.landing')
  const bots = landing.locator('.camp-party > button')
  const speech = landing.locator('button.camp-speech')
  const activate = (item) => (mobile ? item.tap() : item.click())

  async function checkLayout(stage) {
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html, body, .landing, .landing-hero, .camp-speech, .landing section[id]',
        ),
      ]
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.id || node.className || node.tagName),
    )
    assert.deepEqual(overflow, [], 'Horizontal overflow at ' + stage)
    assert.deepEqual(failures, [])
  }
  async function selected(index) {
    await speech.waitFor({ state: index === null ? 'hidden' : 'visible' })
    assert.deepEqual(
      await bots.evaluateAll((items) => items.map((item) => item.getAttribute('aria-pressed'))),
      destinations.map((_, i) => String(i === index)),
    )
    if (index === null) return
    assert.equal(await landing.locator('.camp-party .camp-speech').count(), 0)
    assert((await speech.innerText()).trim(), 'Companion should have a message')
    assert(
      await speech.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        return (
          rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1
        )
      }),
      'Speech bubble should fit on screen',
    )
  }

  try {
    await page.goto(url + '#vote')
    const vote = landing.locator('#vote')
    const outcome = vote.locator('.vote-public')
    const slides = vote.getByRole('checkbox', { name: 'Slides' })
    const live = vote.getByRole('checkbox', { name: 'Live build' })
    await outcome.getByText('Slides', { exact: true }).waitFor()
    await page.waitForFunction(() => {
      const box = document.querySelector('#vote h2').getBoundingClientRect()
      return box.bottom > 0 && box.top < innerHeight
    })
    await activate(slides)
    await outcome.getByText('Live build', { exact: true }).waitFor()
    assert.doesNotMatch(await outcome.innerText(), /Slides|Video|private|ballot/i)
    await activate(live)
    await outcome.getByText('No overlap').waitFor()
    assert.doesNotMatch(await outcome.innerText(), /Slides|Live build|Video/i)
    assert.equal(await outcome.locator('.bot').count(), 1)
    await checkLayout('private vote conflict')
    await button(vote, 'Reset ballot').press('Enter')
    assert.equal(await slides.getAttribute('aria-checked'), 'true')
    assert.equal(await live.getAttribute('aria-checked'), 'true')
    await outcome.getByText('Slides', { exact: true }).waitFor()
    await landing.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
    await bots.first().waitFor()
    assert.equal(await bots.count(), 5)
    await selected(null)
    await checkLayout('hero')
    await activate(bots.first())
    await selected(0)
    await activate(bots.nth(1))
    await selected(1)
    await activate(bots.nth(1))
    await selected(null)
    await bots.first().press('ArrowLeft')
    await selected(4)
    await page.keyboard.press('ArrowRight')
    await selected(0)
    await page.keyboard.press('Escape')
    await selected(null)

    for (const [i, id] of destinations.entries()) {
      const bot = bots.nth(i)
      await bot.focus()
      await page.keyboard.press(i % 2 ? 'Space' : 'Enter')
      await selected(i)
      await page.keyboard.press('Escape')
      await selected(null)
      await activate(bot)
      await selected(i)
      await checkLayout('companion ' + i)
      await activate(speech)
      // Check actual scroll position before interacting with anything that
      // Playwright might automatically bring into view.
      await page.waitForFunction((id) => {
        const target = document.getElementById(id)
        if (!target) return false
        const box = target.getBoundingClientRect()
        const visible = Math.min(innerHeight, box.bottom) - Math.max(box.top, 0)
        return visible >= Math.min(box.height, innerHeight) * 0.8
      }, id)
      await page.keyboard.press('Escape')
      await landing.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
      await selected(null)
    }

    const memory = landing.locator('#memory')
    const tasks = memory.getByRole('checkbox')
    assert.equal(await tasks.count(), 3)
    for (const task of await tasks.all()) assert.equal(await task.getAttribute('aria-checked'), 'false')
    for (const task of await tasks.all()) {
      await activate(task)
      assert.equal(await task.getAttribute('aria-checked'), 'true')
    }
    await checkLayout('completed tasks')
    await activate(tasks.first())
    assert.equal(await tasks.first().getAttribute('aria-checked'), 'false')
    assert.equal(await tasks.nth(1).getAttribute('aria-checked'), 'true')

    const example = landing.locator('#example')
    await activate(button(example, '18:30'))
    await example.getByText('18:30 – 19:30', { exact: true }).waitFor()
    await activate(button(example, '19:30'))
    await example.getByText('No time works', { exact: true }).waitFor()
    await checkLayout('conflict')
    await activate(button(example, '18:00'))
    await activate(button(example, '€14'))
    await example.getByText('No time works', { exact: true }).waitFor()
    assert(!/€14|budget|arrival/i.test(await example.locator('.landing-plan').innerText()))
    await activate(button(example, '€16'))
    await example.getByText('18:00 – 19:00', { exact: true }).waitFor()
    await activate(button(memory, 'Show source from Hamed'))
    await memory.getByText(/I’ve got the invite link/).waitFor()

    const apps = landing.locator('#integrations')
    await activate(button(apps, 'Approve sample'))
    await apps.getByText('Approved', { exact: true }).first().waitFor()
    await checkLayout('sample approval')
    await activate(button(apps, 'Reset sample'))
    await activate(button(apps, 'Google Calendar'))
    await apps.getByText('Everyone is free at 16:00.').waitFor()
    await activate(button(apps, 'GitHub'))
    await apps.getByText('You have 3 open issues.').waitFor()
    await activate(button(apps, 'Gmail'))
    await button(apps, 'Approve sample').waitFor()

    const computer = landing.locator('#computer')
    await activate(button(computer, 'Terminal'))
    await computer.locator('pre').filter({ hasText: 'Linux' }).waitFor()
    await checkLayout('terminal')
    await activate(button(computer, 'Chrome'))
    await computer.getByText('Ember').waitFor()
    const call = button(landing, 'Call the crew')
    await activate(call)
    assert.equal(await call.getAttribute('aria-pressed'), 'true')
    assert.equal(await call.locator('.bot-success').count(), 5)
    await checkLayout('curtain call')
    await activate(call)
    assert.equal(await call.getAttribute('aria-pressed'), 'false')

    await landing.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
    await activate(button(landing.locator('.landing-hero'), 'Start now'))
    await button(page, 'Create account').waitFor()
    await checkLayout('sign-up screen')
    console.log(wk ? 'WebKit' : 'Chrome', mobile ? 'touch' : 'mouse', '· Landing interactions passed')
  } finally {
    await context.close()
    assert.deepEqual(failures, [])
  }
}

let server, browser, directory
try {
  if (!remote) {
    directory = mkdtempSync(join(tmpdir(), 'rally-landing-'))
    server = application({ directory, env: {} })
  }
  const url = remote ?? (await server.listen())
  browser = wk
    ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
    : await chromium.launch(
        process.env.RALLY_CHROME_PATH
          ? { executablePath: process.env.RALLY_CHROME_PATH }
          : { channel: 'chrome' },
      )
  for (const mobile of [false, true]) await exercise(browser, url, mobile)
} finally {
  await browser?.close()
  await server?.close()
  if (directory) rmSync(directory, { recursive: true, force: true })
}
