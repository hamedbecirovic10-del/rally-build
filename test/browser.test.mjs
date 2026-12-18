import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { existsSync } from 'node:fs'
import { createBrowser, MENU_URL } from '../service/browser.mjs'
import { readPublic } from '../service/browser-web.mjs'

const chrome =
  process.env.RALLY_CHROME_PATH ||
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
  ].find((path) => existsSync(path))

test(
  'Chrome reads the sample in a clean context. Only inspect emits frames',
  { skip: !chrome && 'Install Chrome or set RALLY_CHROME_PATH' },
  async (t) => {
    const events = []
    let member = true
    const browser = createBrowser({
      env: { RALLY_CHROME_PATH: chrome },
      guard(user, room) {
        if (!member || user !== room) throw new Error('Membership required')
      },
      activity: (room, event) => events.push({ room, ...event }),
    })
    t.after(() => browser.close())
    await assert.rejects(browser.inspect('A', 'B', MENU_URL), /Membership/)
    const [detail, privateData] = await Promise.all([
      browser.inspect('A', 'A', MENU_URL),
      browser.read('B', 'B', MENU_URL),
    ])
    assert.equal(detail.verified, true)
    assert.equal(detail.sample, true)
    assert.deepEqual(
      detail.offers.map((offer) => offer.title),
      ['Set menu', 'Early menu'],
    )
    assert.deepEqual(
      detail.offers.map(({ price, duration, slots }) => ({ price, duration, slots })),
      [
        { price: 18, duration: 60, slots: ['18:00', '18:30', '19:00', '19:30', '20:00'] },
        { price: 15, duration: 60, slots: ['18:00', '18:30'] },
      ],
    )
    assert.match(detail.offers[1].evidence, /€15/)
    assert.match(privateData.text, /No reservations/i)
    assert.equal(events.length, 3)
    assert.ok(events.every((e) => e.room === 'A' && e.at && e.title))
    assert.ok(events.slice(1).every((e) => e.image.startsWith('data:image/jpeg;base64,/9j/')))
    assert.notEqual(events[1].image, events[2].image)
    assert.equal(privateData.showChoice, undefined)
    assert.equal(structuredClone(detail).showChoice, undefined)
    assert.doesNotMatch(JSON.stringify(detail), /data:image|showChoice/)
    assert.equal(await detail.showChoice({ ...detail.offers[0] }), false)
    assert.throws(() => {
      detail.offers[0].price = 7
    }, TypeError)
    assert.equal(events.length, 3)
    for (const [index, offer] of detail.offers.entries()) {
      assert.equal(await detail.showChoice(offer), true)
      const latest = events.at(-1)
      assert.equal(latest.room, 'A')
      assert.equal(latest.title, 'Selected ' + offer.title.toLowerCase())
      assert.equal(latest.detail, '€' + offer.price + ' per guest · Sample menu')
      assert.equal(latest.image, events[index + 1].image)
    }
    member = false
    await assert.rejects(detail.showChoice(detail.offers[0]), /Membership/)
    assert.equal(events.length, 5)
    await browser.close()
    await assert.rejects(detail.showChoice(detail.offers[0]), /closed/)
    await assert.rejects(browser.inspect('A', 'A', MENU_URL), /closed/)
  },
)

test('live mode needs both switches and silent reads never publish', async () => {
  for (const env of [{}, { RALLY_LIVE_WEB: '1' }, { RALLY_DEMO: '0' }]) {
    const browser = createBrowser({ guard: () => {}, activity: assert.fail, env })
    await assert.rejects(browser.read('u', 'g', MENU_URL + '?fake'), /sample/)
    await assert.rejects(browser.inspect('u', 'g', 'https://public.com/'), /sample/)
  }
})

test('URLs cannot reach local targets, mixed answers or nonstandard protocols', async () => {
  let downloaded = false
  const get = () => {
    downloaded = true
  }
  for (const value of [
    'file:///private',
    'http://example.org',
    'https://0x7f000001',
    'https://[::1]',
    'https://localhost',
    'https://db.internal',
    'https://a.com:4000',
    'https://root@example.org',
  ]) {
    await assert.rejects(
      readPublic(
        value,
        () => {},
        async () => ['8.8.8.8'],
        get,
      ),
    )
  }
  for (const ip of [
    '127.0.0.1',
    '10.1.1.1',
    '172.16.0.1',
    '192.168.10.11',
    '100.100.100.200',
    '168.63.129.16',
    '169.254.169.254',
    '198.18.0.1',
    '::ffff:127.0.0.1',
    '224.0.0.1',
  ]) {
    await assert.rejects(
      readPublic(
        'https://example.org',
        () => {},
        async () => ['8.8.8.8', ip],
        get,
      ),
    )
  }
  assert.equal(downloaded, false)
})

function fixture(html, statusCode = 200) {
  return readPublic(
    'https://test.rally.org/x?q=1',
    () => {},
    async () => ['8.8.8.8'],
    async (options) => {
      assert.equal(options.hostname, '8.8.8.8')
      assert.equal(options.servername, 'test.rally.org')
      assert.equal(options.headers.host, 'test.rally.org')
      assert.equal(options.path, '/x?q=1')
      return Object.assign(Readable.from([Buffer.from(html)]), {
        statusCode,
        headers: { 'content-type': 'text/html;charset=UTF-8' },
      })
    },
  )
}

test('external cards require explicit prices, durations and available times in one card', async () => {
  const card =
    '<article><h2>Spring menu</h2><p>€21 per person</p><p>60 min</p><p>Available times: 18:00, 18:30</p></article>'
  const result = await fixture('<title>Title</title><script>leak</script><div hidden>private</div>' + card)
  assert.doesNotMatch(result.text, /leak|private/)
  assert.equal(result.title, 'Title')
  assert.deepEqual(result.offers, [
    {
      title: 'Spring menu',
      price: 21,
      duration: 60,
      slots: ['18:00', '18:30'],
      evidence: '€21 per person 60 min Available times: 18:00, 18:30',
    },
  ])
  for (const html of [
    card.replace('Available times', 'Opening hours'),
    card.replace('18:30', '26:00'),
    card.replace('€21', 'From €21'),
    card.replace('60 min', ''),
    card.replace('article>', 'article hidden>'),
  ]) {
    assert.deepEqual((await fixture('<p>Menu</p>' + html)).offers, [])
  }
  await assert.rejects(fixture(card, 302))
  await assert.rejects(fixture('x'.repeat(530000)))
})

test('each canonical hop pins a fresh reviewed address and never sends tracking data or cookies', async () => {
  const requests = []
  const queries = []
  const results = [
    {
      statusCode: 301,
      headers: {
        location: 'https://www.example.org/menu/?q=Vienna+food&utm_medium=share',
        'set-cookie': 'sid=bad',
      },
    },
    { statusCode: 200, headers: { 'content-type': 'text/plain' } },
  ]
  const page = await readPublic(
    'https://example.org/menu?utm_source=private',
    () => {},
    async (host) => {
      queries.push(host)
      return [queries.length === 1 ? '8.8.8.8' : '8.8.4.4']
    },
    async (options) => {
      requests.push(options)
      return Object.assign(Readable.from([Buffer.from('Public page')]), results.shift())
    },
  )
  assert.equal(page.text, 'Public page')
  assert.deepEqual(queries, ['example.org', 'www.example.org'])
  assert.deepEqual(
    requests.map(({ hostname, path }) => [hostname, path]),
    [
      ['8.8.8.8', '/menu'],
      ['8.8.4.4', '/menu/?q=Vienna+food'],
    ],
  )
  assert.match(requests[0].headers['user-agent'], /RallyReader/)
  assert.equal(requests[1].headers.cookie, undefined)
  let lookups = 0
  let fetches = 0
  await assert.rejects(
    readPublic(
      'https://example.org/menu',
      () => {},
      async () => (++lookups === 1 ? ['8.8.8.8'] : ['127.0.0.1']),
      async () => {
        fetches++
        return Object.assign(Readable.from([]), { statusCode: 302, headers: { location: '/private' } })
      },
    ),
  )
  assert.equal(lookups, 2)
  assert.equal(fetches, 1)
})

test('personal chat reads run only on the guarded member’s computer and return no private frames', async () => {
  let allowed = true
  const views = []
  const browser = createBrowser({
    guard: () => {
      if (!allowed) throw new Error('Membership required')
    },
    privateReader: async (owner, room, url) => {
      views.push([owner, room, url])
      return { title: 'Private page', text: 'Article text', image: 'screen' }
    },
    activity: assert.fail,
    env: {},
  })
  const link = 'https://example.org/page'
  assert.deepEqual(await browser.read('one', 'room', link, true), {
    title: 'Private page',
    text: 'Article text',
  })
  await assert.rejects(browser.read('one', 'room', link, false), /sample/)
  allowed = false
  await assert.rejects(browser.read('two', 'room', link, true), /Membership/)
  assert.deepEqual(views, [['one', 'room', link]])
  await browser.close()
})

test(
  'real offline Chrome reads a public group page with no private frame and exposes only validated navigation in the private viewer',
  { skip: !chrome && 'Install Chrome or set RALLY_CHROME_PATH' },
  async (t) => {
    const { launch } = await import('puppeteer-core')
    const { createComputer, readGroupPage } = await import('../service/computer.mjs')
    const browsers = []
    const requests = []
    const options = {
      launch: async () => {
        const browser = await launch({
          executablePath: chrome,
          headless: true,
          args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
          env: Object.fromEntries(
            ['HOME', 'TMPDIR', 'PATH', 'SYSTEMROOT', 'TEMP']
              .filter((k) => process.env[k])
              .map((k) => [k, process.env[k]]),
          ),
        })
        browsers.push(browser)
        return browser
      },
      fetchPublic: async (url) => {
        requests.push(url)
        return new Response(
          `<title>City guide</title>
          <article><h2>Spring menu</h2><p>€21 per person</p><p>60 min</p><p>Available times: 18:00, 18:30</p></article>
          <a href="/visit?utm_source=social">Visit Vienna</a>
          <a href="/visit">Same destination</a>
          <a hidden href="/hidden">Hidden</a>
          <a href="/login">Sign in</a>
          <a href="javascript:alert(1)">Run</a>
          <a href="//127.0.0.1/">Localhost</a>
          <a href="/?token=bad">Token</a>
          <script>document.body.innerText="Changed by script"</script>
          <img src="https://example.org/tracker.png">`,
          { headers: { 'content-type': 'text/html' } },
        )
      },
    }
    const driver = createComputer(options)
    t.after(() => driver.close())
    const frame = await driver.handle({ op: 'open', url: 'example.org' })
    assert.deepEqual(frame.links, [{ label: 'Visit Vienna', url: 'https://example.org/visit' }])
    assert.equal(frame.url, 'https://example.org/')
    const group = await readGroupPage({ ...options, input: 'https://example.org/group', guard: () => {} })
    assert.deepEqual(Object.keys(group).sort(), ['offers', 'text', 'title'])
    assert.equal(group.title, 'City guide')
    assert.doesNotMatch(group.text, /Changed by script/)
    assert.equal(group.offers.length, 1)
    assert.equal(group.offers[0].price, 21)
    assert.deepEqual(requests, ['https://example.org/', 'https://example.org/group'])
    assert.equal(browsers.length, 2)
    assert.equal(browsers[0].connected, true)
    assert.equal(browsers[1].connected, false)
    assert.equal((await driver.handle({ op: 'status' })).url, frame.url)
    await driver.handle({ op: 'open', url: frame.links[0].url })
    assert.equal(requests.at(-1), frame.links[0].url)
    assert.equal((await driver.handle({ op: 'back' })).url, frame.url)
  },
)
