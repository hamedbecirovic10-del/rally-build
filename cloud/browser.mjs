import puppeteer from '@cloudflare/puppeteer'
import { MENU_HTML, MENU_URL } from '../service/menu.mjs'
import { readerAgent } from '../service/browser-public.mjs'
import { readGroupPage } from '../service/computer.mjs'
import { privateScope } from '../service/commands.mjs'
import { check } from '../service/ledger-core.mjs'

export function launchBrowser(binding) {
  return puppeteer.launch(binding, {
    keep_alive: 300000,
    recording: false,
    guardrails: { allowedDomains: [] },
  })
}

// Deployed Worker fetch enforces edge IP protections on every request.
// Keep this path unavailable in local Worker simulation.
export function edgeReader(env) {
  if (env.RALLY_PUBLIC_WEB !== '1' || env.LOCAL_SIMULATION) return undefined
  return (url, options) =>
    fetch(url, {
      ...options,
      headers: { ...options.headers, 'user-agent': readerAgent },
    })
}

// Only synthetic, explicitly shared menu evidence is eligible for the group
// timeline. This throwaway browser cannot select or see a private session.
export function cloudBrowser(db, computer) {
  return ({ env, guard, activity }) => {
    const fetchPublic = edgeReader(env)
    const readShared = (person, room, input) =>
      readGroupPage({
        input,
        fetchPublic,
        guard: () => guard(person, room),
        launch: () => launchBrowser(env.BROWSER),
      })
    async function inspect(user, room, url) {
      guard(user, room)
      const publish = async (title, detail, image) => {
        guard(user, room)
        await activity(room, { at: Date.now(), title, detail, ...(image && { image }) })
      }
      if (url !== MENU_URL) {
        check(env.RALLY_DEMO === '0' && fetchPublic, 'Only the sample menu is available.', 400)
        const result = await readShared(user, room, url)
        await publish('Read a public page', 'Static HTML · No reservation made')
        return { ...result, sample: false, verified: result.offers.length > 0 }
      }
      await publish('Opening Ember', 'Sample menu · Isolated browser')
      let browser
      try {
        browser = await launchBrowser(env.BROWSER)
        const page = await browser.newPage()
        await page.setViewport({ width: 900, height: 600 })
        await page.setJavaScriptEnabled(false)
        await page.setOfflineMode(true)
        await page.setContent(MENU_HTML)
        const title = await page.title()
        const text = await page.$eval('main', (el) => el.innerText)
        const offers = await page.$$eval('article', (articles) =>
          articles.map((article) => ({
            title: article.querySelector('h2').innerText,
            price: Number(article.querySelector('b').innerText.slice(1)),
            duration: parseInt(article.querySelector('small').innerText, 10),
            slots: [...article.querySelectorAll('time')].map((t) => t.innerText),
            evidence: article.innerText.replace(/\s+/g, ' ').trim(),
          })),
        )
        const proofs = new Map()
        for (const [i, offer] of offers.entries()) {
          await page.$$eval('article', (articles, n) => articles[n].focus(), i)
          const image =
            'data:image/jpeg;base64,' +
            (await page.screenshot({ type: 'jpeg', quality: 82, encoding: 'base64' }))
          proofs.set(offer, image)
          await publish(
            'Read ' + offer.title.toLowerCase(),
            '€' + offer.price + ' per guest · ' + offer.slots.length + ' sample times',
            image,
          )
        }
        const menu = { title, text, offers, sample: true, verified: offers.length > 0 }
        Object.defineProperty(menu, 'showChoice', {
          value: async (offer) => {
            if (!proofs.has(offer)) return false
            await publish(
              'Selected ' + offer.title.toLowerCase(),
              '€' + offer.price + ' per guest · Sample menu',
              proofs.get(offer),
            )
            return true
          },
        })
        return menu
      } finally {
        await browser?.close().catch(() => {})
      }
    }
    return {
      inspect,
      async read(person, room, url, priv) {
        guard(person, room)
        const result = priv
          ? await computer(privateScope(db, person, room), { op: 'open', url })
          : url === MENU_URL
            ? await inspect(person, room, url)
            : await readShared(person, room, url)
        guard(person, room)
        return { title: result.title, text: result.text }
      },
      async close() {},
    }
  }
}
