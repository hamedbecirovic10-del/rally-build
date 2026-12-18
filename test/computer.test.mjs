import test from 'node:test'
import assert from 'node:assert/strict'
import { createComputer } from '../service/computer.mjs'
import { MENU_HTML, MENU_URL } from '../service/menu.mjs'

const menu = { op: 'open', url: MENU_URL }
const site = { op: 'open', url: 'https://public.example.org/menu' }
const status = { op: 'status' }
const scroll = { op: 'scroll', dy: -480 }
const inactive = { active: false }
const idle = 300_000
const failure = /Unable to display this page/

function fixture(options = {}) {
  const calls = { launches: 0, closed: 0, pages: [], frames: 0, rejected: [], now: 100 }
  async function launch() {
    calls.launches++
    const browser = {
      connected: true,
      async close() {
        calls.closed++
        browser.connected = false
      },
      async createBrowserContext() {
        const page = {
          settings: {},
          setViewport(viewport) {
            this.settings.viewport = viewport
          },
          setJavaScriptEnabled(enabled) {
            this.settings.javascript = enabled
          },
          setBypassServiceWorker(enabled) {
            this.settings.bypass = enabled
          },
          setCacheEnabled(enabled) {
            this.settings.cache = enabled
          },
          setOfflineMode(enabled) {
            this.settings.offline = enabled
          },
          setRequestInterception(enabled) {
            this.settings.intercept = enabled
          },
          on(event, handler) {
            assert.equal(event, 'request')
            this.intercept = handler
          },
          mainFrame() {
            return this
          },
          url() {
            return this.location
          },
          async goto(url) {
            this.location = url
            const request = {
              url: () => url,
              method: () => 'GET',
              frame: () => this,
              isNavigationRequest: () => true,
              abort: async () => calls.rejected.push(true),
              respond: async (response) => {
                this.response = response
              },
            }
            // Even before the synthetic document is served, unrelated requests cannot slip through.
            await this.intercept({ ...request, url: () => 'https://127.0.0.1/' })
            await this.intercept({ ...request, method: () => 'POST' })
            await this.intercept({ ...request, frame: () => null })
            await this.intercept({ ...request, isNavigationRequest: () => false })
            await this.intercept(request)
            await this.intercept(request)
            await this.intercept({ ...request, url: () => site.url })
          },
          async evaluate(fn, dy) {
            this.dy = dy
            return { title: 'Title\u202e   text', text: 'Book\n a  table\u0000' + 'a'.repeat(6500) }
          },
          async screenshot(config) {
            calls.frames++
            this.config = config
            if (calls.fail) throw new Error('ws://fake-secret/session/42')
            return '/9j/AAAA'
          },
        }
        calls.pages.push(page)
        return {
          newPage: async () => page,
          close: async () => {
            page.closed = true
          },
        }
      },
    }
    calls.browser = browser
    return browser
  }
  return { calls, ...createComputer({ launch, now: () => calls.now, ...options }) }
}

test('lazy private sessions cache only their own frames and expire on interaction time', async () => {
  const a = fixture()
  const b = fixture()
  assert.deepEqual(await a.handle(status), inactive)
  assert.equal(a.calls.launches, 0)
  const frame = await a.handle(menu)
  assert.equal(frame.active, true)
  assert.equal(frame.expires, a.calls.now + idle)
  assert.equal(frame.image, 'data:image/jpeg;base64,/9j/AAAA')
  assert.equal(frame.title, 'Title text')
  assert.equal(frame.text.length, 6000)
  assert.match(frame.text, /^Book a table /)
  assert.equal(a.calls.pages[0].response.body, MENU_HTML)
  frame.text = 'mutated'
  a.calls.now += idle - 1
  assert.notEqual((await a.handle(status)).text, frame.text)
  assert.equal(a.calls.frames, 1)
  assert.deepEqual(await b.handle(status), inactive)
  await assert.rejects(b.handle(scroll), /Open a page/)
  assert.equal(b.calls.launches, 0)
  const moved = await a.handle(scroll)
  assert.equal(a.calls.pages[0].dy, scroll.dy)
  assert.equal(moved.expires, a.calls.now + idle)
  a.calls.now = moved.expires - 1
  assert.deepEqual(await a.handle(status), moved)
  a.calls.now++
  assert.deepEqual(await a.handle(status), inactive)
  assert.equal(a.calls.closed, 1)
  await assert.rejects(a.handle({ op: 'refresh' }), /Open a page/)
  await a.handle(menu)
  assert.equal(a.calls.launches, 2)
  a.calls.browser.connected = false
  assert.deepEqual(await a.handle(status), inactive)
  assert.equal(a.calls.closed, 2)
})

test('anonymous HTML loads in an offline context with one synthetic response and no origin headers', async () => {
  const calls = []
  const { handle, calls: browser } = fixture({
    fetchPublic: async (url, options) => {
      calls.push({ url, options })
      return new Response('<title>Public</title>', {
        headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'fake', refresh: '0' },
      })
    },
  })
  await handle(menu)
  const frame = await handle(site)
  assert.equal(frame.url, site.url)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, site.url)
  const { signal, ...request } = calls[0].options
  assert.ok(signal instanceof AbortSignal)
  assert.deepEqual(request, {
    method: 'GET',
    redirect: 'manual',
    headers: { accept: 'text/html,text/plain' },
  })
  const [sample, page] = browser.pages
  assert.equal(sample.closed, true)
  assert.equal(browser.launches, 1)
  assert.deepEqual(page.settings, {
    viewport: { width: 1200, height: 760, deviceScaleFactor: 1 },
    javascript: false,
    bypass: true,
    cache: false,
    offline: true,
    intercept: true,
  })
  assert.equal(browser.rejected.length, 12)
  assert.match(page.location, /\.invalid\/$/)
  assert.equal(page.response.body, '<title>Public</title>')
  assert.equal(page.response.headers['set-cookie'], undefined)
  assert.equal(page.response.headers.refresh, undefined)
  assert.match(page.response.headers['content-security-policy'], /sandbox; default-src 'none'/)
  assert.match(page.response.headers['content-security-policy'], /form-action 'none'/)
  assert.equal(page.config.type, 'jpeg')
  await handle(scroll)
  assert.equal(calls.length, 1)
  await handle({ op: 'refresh' })
  assert.equal(calls.length, 2)
  assert.equal(page.closed, true)
  assert.equal((await handle({ op: 'back' })).url, MENU_URL)
  await assert.rejects(handle({ op: 'back' }), /previous page/)
  assert.deepEqual(await handle({ op: 'stop' }), inactive)
  assert.deepEqual(await handle(status), inactive)
  assert.equal(browser.closed, 1)
})

test('rejects private, non-HTTPS, credentialed and malformed URLs and unrecognized controls before launch', async () => {
  let fetched = 0
  const { handle, calls } = fixture({
    fetchPublic: async () => {
      fetched++
    },
  })
  for (const url of [
    null,
    {},
    'file:///etc/hosts',
    'javascript:1',
    'data:text/html,test',
    'http://example.org',
    'https://user:pass@example.org/',
    'https://@example.org/',
    'https://example.org:8080/',
    'https://localhost',
    'https://anything.localhost/',
    'https://a.internal',
    'https://printer.local',
    'https://home.arpa/',
    'https://metadata.google.internal/',
    'https://example.org./',
    'https://127.1/',
    'https://2130706433',
    'https://0x7f000001/',
    'https://169.254.169.254/',
    'https://192.168.1.1/',
    'https://[::1]/',
    'https://[::ffff:7f00:1]/',
    'https://127.0.0.1.nip.io/',
    'https://example.org/login',
    'https://example.org/%6cogin',
    'https://example.org/account/reset',
    'https://example.org/?token=private',
    'https://example.org/#password',
    MENU_URL + '/fake',
    'https://example.org/' + 'a'.repeat(2050),
  ])
    await assert.rejects(handle({ op: 'open', url }), /direct public HTTPS/)
  for (const input of [
    null,
    {},
    { op: 'click' },
    { op: 'execute' },
    { op: 'status', sessionId: 'other' },
    { ...menu, method: 'POST' },
    { ...menu, headers: { cookie: 'fake' } },
    { ...menu, script: '1' },
    { ...scroll, url: site.url },
  ])
    await assert.rejects(handle(input), /Unsupported/)
  assert.equal(fetched, 0)
  assert.equal(calls.launches, 0)
  await assert.rejects(fixture().handle(site), /Only the sample/)
  await handle(menu)
  for (const dy of [0, NaN, Infinity, -2001, '480', undefined]) {
    await assert.rejects(handle({ op: 'scroll', dy }), /scroll distance/)
  }
  assert.equal(calls.frames, 1)
})

test('rejects redirects, unexpected documents and oversized streams without changing the last good session', async () => {
  const responses = [
    new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/' } }),
    new Response('PDF', { headers: { 'content-type': 'application/pdf' } }),
    new Response('Error', { status: 403 }),
    new Response('Huge', { headers: { 'content-length': '1048577' } }),
    new Response('a'.repeat(1048577)),
    new Response(''),
  ]
  const { handle, calls } = fixture({ fetchPublic: async () => responses.shift() })
  const original = await handle(menu)
  calls.now++
  for (let count = 0; count < 6; count++) await assert.rejects(handle(site), failure)
  assert.equal(calls.pages.length, 1)
  assert.deepEqual(await handle(status), original)
  calls.fail = true
  await assert.rejects(handle({ op: 'refresh' }), failure)
  assert.equal(calls.pages[1].closed, true)
  assert.deepEqual(await handle(status), original)
  await assert.rejects(handle({ op: 'back' }), /previous page/)
})

test('launch and renderer errors do not expose endpoints or leave a browser running', async () => {
  const { handle, calls } = fixture()
  calls.fail = true
  await assert.rejects(
    handle(menu),
    (error) => failure.test(error.message) && !error.message.includes('secret'),
  )
  assert.equal(calls.closed, 1)
  assert.deepEqual(await handle(status), inactive)
  const viewer = fixture({
    launch: async () => {
      throw new Error('ws://fake-secret/session/42')
    },
  })
  await assert.rejects(viewer.handle(menu), failure)
  assert.deepEqual(await viewer.handle(status), inactive)
})

test('Stop cancels late launches and cannot restore a previous owner view', async () => {
  const started = Promise.withResolvers()
  const result = Promise.withResolvers()
  const { handle, close } = fixture({
    launch: () => {
      started.resolve()
      return result.promise
    },
  })
  const opening = handle(menu)
  await started.promise
  await assert.rejects(handle(menu), /Wait for the current page/)
  assert.deepEqual(await handle(status), inactive)
  assert.deepEqual(await handle({ op: 'stop' }), inactive)
  let closed = 0
  result.resolve({ close: async () => closed++ })
  await assert.rejects(opening, failure)
  assert.equal(closed, 1)
  assert.deepEqual(await handle(status), inactive)
  await close()
  assert.equal(closed, 1)
})

test('Stop during expiry cleanup invalidates a queued Open', async () => {
  const { handle, calls } = fixture()
  const frame = await handle(menu)
  const blocked = Promise.withResolvers()
  calls.browser.close = () => blocked.promise
  calls.now = frame.expires
  const opening = handle(menu)
  assert.deepEqual(await handle({ op: 'stop' }), inactive)
  blocked.resolve()
  assert.deepEqual(await opening, inactive)
  assert.equal(calls.launches, 1)
  assert.deepEqual(await handle(status), inactive)
})

test('Stop aborts pending requests without a late fetch replacing a newly opened page', async () => {
  const response = Promise.withResolvers()
  let signal
  const { handle, calls } = fixture({
    fetchPublic: async (url, options) => {
      signal = options.signal
      return response.promise
    },
  })
  await handle(menu)
  const opening = handle(site)
  assert.equal(signal.aborted, false)
  assert.deepEqual(await handle({ op: 'stop' }), inactive)
  assert.equal(signal.aborted, true)
  const current = await handle(menu)
  response.resolve(new Response('Late response'))
  await assert.rejects(opening, failure)
  assert.equal(calls.pages.length, 2)
  assert.deepEqual(await handle(status), current)
})

test('public navigation accepts brief search terms, strips tracking, and bounds canonical redirects', async () => {
  const requests = []
  const { handle } = fixture({
    fetchPublic: async (url, options) => {
      requests.push(url)
      assert.equal(options.redirect, 'manual')
      if (requests.length === 1)
        return new Response(null, { status: 308, headers: { location: '/public/?page=2' } })
      return new Response('Public page')
    },
  })
  const frame = await handle({ op: 'open', url: 'public.example.org/find?q=cheap+food+€2&fbclid=tracking' })
  assert.deepEqual(requests, [
    'https://public.example.org/find?q=cheap+food+%E2%82%AC2',
    'https://public.example.org/public/?page=2',
  ])
  assert.equal(frame.url, requests[1])
  for (const suffix of [
    '?key=secret',
    '?q=token+please',
    '?q=p%40ssword',
    '?q=hi&q=repeat',
    '?name=test',
    '?q=https%3A%2F%2Fprivate.org',
    '?q=' + 'a'.repeat(65),
  ]) {
    await assert.rejects(handle({ ...site, url: site.url + suffix }), /direct public HTTPS/)
  }
  assert.equal(requests.length, 2)
  for (const location of [
    'https://unrelated.org',
    '//127.0.0.1',
    'http://public.example.org',
    '/auth',
    '/path?token=secret',
    '/menu',
  ]) {
    let count = 0
    const blocked = fixture({
      fetchPublic: async () => {
        count++
        return new Response(null, { status: 302, headers: { location } })
      },
    })
    await assert.rejects(blocked.handle(site), failure)
    assert.equal(count, 1)
    assert.equal(blocked.calls.launches, 0)
  }
  let count = 0
  const chain = fixture({
    fetchPublic: async () => new Response(null, { status: 307, headers: { location: '/menu/' + ++count } }),
  })
  await assert.rejects(chain.handle(site), /Too many redirects/)
  assert.equal(count, 4)
})
