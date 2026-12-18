import { MENU_HTML, MENU_URL } from './menu.mjs'

const IDLE_MS = 5 * 60_000
const MAX_BYTES = 1024 * 1024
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
const blockedNames =
  /(?:^|\.)(?:arpa|corp|example|home|internal|intranet|invalid|lan|local|localdomain|localhost|onion|private|test|nip\.io|sslip\.io|lvh\.me|localtest\.me)$/i
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const privatePath =
  /(?:^|\/)(?:accounts?|admin|auth|authorize|oauth2?|log[-_]?in|log[-_]?out|sign[-_]?(?:in|up|out)|session|password|token|reset|unsubscribe)(?:[\/.;_-]|$)/i

class ViewerError extends Error {}

function publicUrl(input) {
  const invalid = new ViewerError('Use a direct public HTTPS page without credentials, queries or fragments.')
  if (
    typeof input !== 'string' ||
    input.length > 2048 ||
    !/^https:\/\//i.test(input) ||
    /[\s\\?#@\u0000-\u001f\u007f]/u.test(input)
  )
    throw invalid
  let url, path
  try {
    url = new URL(input)
    path = decodeURIComponent(url.pathname)
  } catch {
    throw invalid
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hostname.length > 253 ||
    !hostPattern.test(url.hostname) ||
    blockedNames.test(url.hostname) ||
    /[%\\?#@\u0000-\u001f\u007f]/u.test(path) ||
    privatePath.test(path)
  )
    throw invalid
  return url.href
}

// fetchPublic must be the deployed Worker's public fetch, with its edge IP
// protections. Local runtimes must leave it unset. No DNS check followed by a
// separate browser lookup, ambient request headers or automatic redirects.
async function documentFor(url, fetchPublic, controller) {
  if (url === MENU_URL) return { body: MENU_HTML, type: 'text/html' }
  if (!fetchPublic) throw new ViewerError('Only the sample menu is available in this environment.')
  const timeout = setTimeout(() => controller.abort(), 10_000)
  let reader
  try {
    const response = await fetchPublic(url, {
      method: 'GET',
      headers: { accept: 'text/html,text/plain' },
      redirect: 'manual',
      signal: controller.signal,
    })
    reader = response.body?.getReader()
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (
      !reader ||
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== url) ||
      !['text/html', 'text/plain'].includes(type) ||
      Number(response.headers.get('content-length')) > MAX_BYTES
    )
      throw new Error()
    let bytes = 0
    let body = ''
    const decoder = new TextDecoder()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BYTES) throw new Error()
      body += decoder.decode(value, { stream: true })
    }
    if (!bytes) throw new Error()
    return { type, body: body + decoder.decode() }
  } finally {
    clearTimeout(timeout)
    await reader?.cancel().catch(() => {})
  }
}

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

function plain(value, limit) {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit)
}

async function snapshot(page, url, dy) {
  const { title, text } = await page.evaluate((delta) => {
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' })
    return { title: document.title.slice(0, 512), text: (document.body?.innerText || '').slice(0, 12_000) }
  }, dy)
  const image = await page.screenshot({ type: 'jpeg', quality: 76, encoding: 'base64', fullPage: false })
  if (page.url() !== DOCUMENT || typeof image !== 'string' || !image.startsWith('/9j/')) throw new Error()
  return {
    active: true,
    provider: 'Cloudflare Browser Run',
    image: 'data:image/jpeg;base64,' + image,
    title: plain(title, 120) || new URL(url).hostname,
    text: plain(text, 6000),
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
    if (op === 'open') target = url === MENU_URL ? MENU_URL : publicUrl(url)
    if (op === 'back') target = history.at(-1)
    const controller = new AbortController()
    pending = controller
    let next
    try {
      let page = current?.page
      if (op !== 'scroll') {
        const document = await documentFor(target, fetchPublic, controller)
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
      if (error instanceof ViewerError) throw error
      throw new ViewerError('Unable to display this page. Try a direct public HTTPS page.')
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  return { handle, close }
}
