import {
  publicUrl,
  publicDocument,
  plain,
  ViewerError,
  viewerMessage,
  offersFromCards,
} from './browser-public.mjs'
import { MENU_HTML, MENU_URL } from './menu.mjs'

const IDLE_MS = 5 * 60_000
const DOCUMENT = 'https://reader.rally.invalid/'
const POLICY = [
  'sandbox',
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ')
// Give Chrome one synthetic document under a throwaway origin. Every other
// request is aborted, including same-host assets, frames and refreshes.
async function render(context, document) {
  const page = await context.newPage()
  await page.setViewport({ width: 1200, height: 760, deviceScaleFactor: 1 })
  await page.setJavaScriptEnabled(false)
  await page.setBypassServiceWorker(true)
  await page.setCacheEnabled(false)
  await page.setOfflineMode(true)
  await page.setRequestInterception(true)
  let served = false
  page.on('request', async (request) => {
    try {
      if (
        served ||
        request.url() !== DOCUMENT ||
        request.method() !== 'GET' ||
        !request.isNavigationRequest() ||
        request.frame() !== page.mainFrame()
      ) {
        await request.abort('blockedbyclient')
        return
      }
      served = true
      await request.respond({
        status: 200,
        contentType: document.type + '; charset=utf-8',
        headers: {
          'content-security-policy': POLICY,
          'cache-control': 'no-store',
          'x-dns-prefetch-control': 'off',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        },
        body: document.body,
      })
    } catch {
      // Requests can be cancelled by Stop or by the renderer itself.
      await request.abort().catch(() => {})
    }
  })
  await page.goto(DOCUMENT, { waitUntil: 'domcontentloaded', timeout: 10_000 })
  if (!served) throw new Error()
  return page
}

function pageLinks(items, origin) {
  const links = new Map()
  for (const { href, label } of items) {
    if (!label || !href || href.startsWith('#') || /[\\@\u0000-\u001f]/.test(href)) continue
    try {
      const url = publicUrl(new URL(href, origin).href)
      if (url !== origin && !links.has(url)) links.set(url, { url, label: plain(label, 90) })
    } catch {
      // Ignore private paths, non-web links and malformed targets.
    }
    if (links.size === 24) break
  }
  return [...links.values()]
}

async function extract(page, url, dy) {
  const {
    title,
    text,
    anchors = [],
    cards = [],
  } = await page.evaluate((delta) => {
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' })
    const body = document.body
    const primary = document.querySelector('main, [role=main], article')
    const content = primary?.innerText?.trim()
    const anchors = []
    const cards = []
    const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
    for (const anchor of document.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href')
      if (!href || href.length > 2048 || !visible(anchor)) continue
      const label = anchor.innerText.trim()
      if (label) anchors.push({ href, label: label.slice(0, 130) })
      if (anchors.length >= 100) break
    }
    for (const article of Array.from(document.querySelectorAll('article,section')).slice(0, 40)) {
      const heading = article.querySelector(':scope > :is(h2,h3):first-child')
      if (!heading || !visible(heading) || !visible(article)) continue
      const statement = article.innerText.trim()
      const name = heading.innerText.trim()
      if (name.length <= 100 && statement.startsWith(name) && statement.length <= 640)
        cards.push({ title: name, details: statement.slice(name.length) })
    }
    return {
      title: document.title.slice(0, 512),
      text: ((content?.length >= 100 ? content : body?.innerText) || '').slice(0, 12_000),
      anchors,
      cards,
    }
  }, dy)
  if (page.url() !== DOCUMENT) throw new Error()
  if (!text.trim())
    throw new ViewerError(
      'This page has no readable text with scripts off. Try the site’s article or print view.',
    )
  return {
    title: plain(title, 120) || new URL(url).hostname,
    text: plain(text, 6000),
    links: pageLinks(anchors, url),
    offers: offersFromCards(cards),
  }
}

// A public group request never opens, consults or modifies anyone's private
// browser. Only the text and validated menu facts cross this boundary.
export async function readGroupPage({ input, fetchPublic, launch, guard }) {
  guard()
  const document = await publicDocument(input, fetchPublic, new AbortController())
  guard()
  const browser = await launch()
  try {
    guard()
    const page = await render(await browser.createBrowserContext(), document)
    const { title, text, offers } = await extract(page, document.url)
    guard()
    return { title, text, offers }
  } finally {
    await dispose(browser)
  }
}

async function snapshot(page, url, dy) {
  const { title, text, links } = await extract(page, url, dy)
  const image = await page.screenshot({ type: 'jpeg', quality: 76, encoding: 'base64', fullPage: false })
  if (page.url() !== DOCUMENT || typeof image !== 'string' || !image.startsWith('/9j/')) throw new Error()
  return {
    active: true,
    provider: 'Cloudflare Browser Run',
    image: 'data:image/jpeg;base64,' + image,
    title,
    text,
    links,
    url,
  }
}

async function dispose(resource) {
  try {
    await resource?.close()
  } catch {
    // A disconnected browser has no usable session to recover.
  }
}

// One instance per authenticated owner. The host schedules an alarm at expires.
// Status is read-only and expiry is also enforced here on every interaction.
export function createComputer({ launch, now = Date.now, fetchPublic }) {
  let browser, current, pending
  let history = []
  let generation = 0

  async function close() {
    generation++
    const old = browser
    pending?.abort()
    browser = current = pending = undefined
    history = []
    await dispose(old)
  }

  async function handle(input) {
    const { op, url, dy } = input ?? {}
    if (
      !['status', 'open', 'scroll', 'back', 'refresh', 'stop'].includes(op) ||
      Object.keys(input).some(
        (key) => key !== 'op' && !(op === 'open' && key === 'url') && !(op === 'scroll' && key === 'dy'),
      )
    )
      throw new ViewerError('Unsupported browser action.')
    if (op === 'stop') {
      await close()
      return { active: false }
    }
    if (current && (now() >= current.view.expires || browser.connected === false)) {
      // Stop can arrive while a timed-out browser is being disposed. An Open
      // from before that Stop must not wake up and launch a replacement.
      const expected = generation + 1
      await close()
      if (expected !== generation) return { active: false }
    }
    if (op === 'status') return current ? { ...current.view } : { active: false }
    if (pending) throw new ViewerError('Wait for the current page to finish loading.')
    if (op !== 'open' && !current) throw new ViewerError('Open a page first.')
    if (op === 'back' && !history.length) throw new ViewerError('There is no previous page.')
    if (op === 'scroll' && (!Number.isFinite(dy) || !dy || Math.abs(dy) > 2000)) {
      throw new ViewerError('Use a smaller scroll distance.')
    }

    let target = current?.view.url
    if (op === 'open') {
      const bare = typeof url === 'string' && /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}(?:[/?]|$)/i.test(url)
      target = url === MENU_URL ? MENU_URL : publicUrl(bare ? 'https://' + url : url)
    }
    if (op === 'back') target = history.at(-1)
    const controller = new AbortController()
    pending = controller
    let next
    try {
      let page = current?.page
      if (op !== 'scroll') {
        const document =
          target === MENU_URL
            ? { body: MENU_HTML, type: 'text/html', url: MENU_URL }
            : await publicDocument(target, fetchPublic, controller)
        target = document.url
        controller.signal.throwIfAborted()
        if (!browser) {
          const launched = await launch()
          if (controller.signal.aborted) {
            await dispose(launched)
            throw new Error()
          }
          browser = launched
        }
        next = await browser.createBrowserContext()
        controller.signal.throwIfAborted()
        page = await render(next, document)
      }
      const view = await snapshot(page, target, dy)
      controller.signal.throwIfAborted()
      const previous = current
      if (op === 'back') history.pop()
      if (op === 'open' && previous && previous.view.url !== target) {
        history = [...history, previous.view.url].slice(-12)
      }
      view.expires = now() + IDLE_MS
      current = { view, page, context: next || previous.context }
      if (next) await dispose(previous?.context)
      controller.signal.throwIfAborted()
      return { ...view }
    } catch (error) {
      await dispose(next)
      if (pending === controller && !current) await close()
      throw new ViewerError(viewerMessage(error))
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  return { handle, close }
}
