import { chromium } from 'playwright-core'
import { readPublic, publicWebEnabled } from './browser-web.mjs'

import { MENU_HTML, MENU_URL } from './menu.mjs'
export { MENU_HTML, MENU_URL }

async function sample(page, publish) {
  await page.setContent(MENU_HTML)
  const title = await page.title()
  const text = await page.locator('main').innerText()
  if (!publish) return { title, text }
  const offers = []
  const proofs = new Map()
  for (const article of await page.locator('article').all()) {
    await article.focus()
    const label = await article.locator('h2').innerText()
    const price = Number((await article.locator('b').innerText()).slice(1))
    const duration = parseInt(await article.locator('small').innerText(), 10)
    const slots = await article.locator('time').allInnerTexts()
    const evidence = (await article.innerText()).replace(/\s+/g, ' ').trim()
    const offer = Object.freeze({ title: label, price, duration, slots: Object.freeze(slots), evidence })
    offers.push(offer)
    const frame = await page.screenshot({ type: 'jpeg', quality: 82, animations: 'disabled' })
    const image = 'data:image/jpeg;base64,' + frame.toString('base64')
    proofs.set(offer, image)
    await publish(
      'Read ' + label.toLowerCase(),
      '€' + price + ' per guest · ' + slots.length + ' sample times',
      image,
    )
  }
  // Only original offers captured by this inspection can select a frame.
  async function showChoice(offer) {
    const image = proofs.get(offer)
    if (!image) return false
    await publish(
      'Selected ' + offer.title.toLowerCase(),
      '€' + offer.price + ' per guest · Sample menu',
      image,
    )
    return true
  }
  return { title, text, offers, sample: true, verified: true, showChoice }
}

export function createBrowser({ guard, activity, env = process.env, privateReader }) {
  const running = new Set()
  let stopped = false

  async function visit(user, room, url, shared) {
    const check = () => {
      if (stopped) throw new Error('Browser closed.')
      guard(user, room)
    }
    const publish =
      shared &&
      (async (title, detail, image) => {
        check()
        await activity(room, { at: Date.now(), title, detail, ...(image && { image }) })
      })
    check()
    if (url !== MENU_URL) {
      if (!publicWebEnabled(env) || (shared && env.RALLY_DEMO !== '0'))
        throw new Error('Only the sample menu is available.')
      const result = await readPublic(url, check)
      check()
      if (publish) await publish('Read a public page', 'Static HTML · No reservation made')
      return { ...result, verified: result.offers.length > 0, sample: false }
    }
    if (running.size >= 4) throw new Error('Browser busy. Try again shortly.')
    // Each run has its own disposable process and profile. Never attach to a user's browser.
    const task = chromium.launch({
      ...(env.RALLY_CHROME_PATH ? { executablePath: env.RALLY_CHROME_PATH } : { channel: 'chrome' }),
      headless: true,
      chromiumSandbox: true,
      timeout: 10000,
      args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
      env: Object.fromEntries(
        ['HOME', 'TMPDIR', 'PATH', 'SYSTEMROOT', 'TEMP']
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      ),
    })
    running.add(task)
    try {
      if (publish) await publish('Opening Ember', 'Sample menu · Isolated browser')
      const browser = await task
      check()
      const context = await browser.newContext({
        offline: true,
        javaScriptEnabled: false,
        serviceWorkers: 'block',
        acceptDownloads: false,
        permissions: [],
        viewport: { width: 900, height: 600 },
        reducedMotion: 'reduce',
      })
      context.setDefaultTimeout(5000)
      await context.route('**/*', (route) => route.abort())
      const page = await context.newPage()
      const result = await sample(page, publish)
      check()
      return result
    } catch {
      check()
      if (publish) await publish('Could not inspect Ember', 'Check the local Chrome installation.')
      throw new Error('Sample browser unavailable. Install Chrome or set RALLY_CHROME_PATH.')
    } finally {
      await task.then((b) => b.close()).catch(() => {})
      running.delete(task)
    }
  }

  return {
    async inspect(user, room, url) {
      const { title, verified, sample, offers, showChoice } = await visit(user, room, url, true)
      guard(user, room)
      const menu = { title, verified, sample, offers }
      if (sample) Object.defineProperty(menu, 'showChoice', { value: showChoice })
      return menu
    },
    async read(user, room, url, priv) {
      if (stopped) throw new Error('Browser closed.')
      guard(user, room)
      const { title, text } =
        priv && privateReader ? await privateReader(user, room, url) : await visit(user, room, url, false)
      guard(user, room)
      return { title, text }
    },
    async close() {
      stopped = true
      await Promise.allSettled([...running].map(async (task) => (await task).close()))
    },
  }
}
