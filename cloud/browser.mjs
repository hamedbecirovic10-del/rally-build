import puppeteer from '@cloudflare/puppeteer'
import { MENU_HTML, MENU_URL } from '../service/menu.mjs'
import { privateScope } from '../service/commands.mjs'
import { check } from '../service/ledger-core.mjs'

export function launchBrowser(binding) {
  return puppeteer.launch(binding, {
    keep_alive: 300000,
    recording: false,
    guardrails: { allowedDomains: [] },
  })
}

// Only synthetic, explicitly shared menu evidence is eligible for the group
// timeline. This throwaway browser cannot select or see a private session.
export function cloudBrowser(db, computer) {
  return ({ env, guard, activity }) => {
    async function inspect(user, room, url) {
      guard(user, room)
      check(url === MENU_URL, 'Only the sample menu is available.', 400)
      const publish = async (title, detail, image) => {
        guard(user, room)
        await activity(room, { at: Date.now(), title, detail, ...(image && { image }) })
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
          : await inspect(person, room, url)
        guard(person, room)
        return { title: result.title, text: result.text }
      },
      async close() {},
    }
  }
}
