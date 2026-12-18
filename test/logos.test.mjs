import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import sharp from 'sharp'
import { createLogos } from '../service/logos.mjs'
import { rasterizeCatalogLogo, rasterizeLogo } from '../service/logo-raster.mjs'
import { catalogSlugs, downloadMark } from '../scripts/logos.mjs'
import catalog from '../web/catalog.json' with { type: 'json' }
import slugs from '../web/logo-slugs.json' with { type: 'json' }

const vector = '<svg viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40" fill="#3268bc"/></svg>'
const svg = () => new Response(vector, { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } })

test('public logo lookup pins the origin and uses no cookies or auth headers', async () => {
  const calls = []
  const logo = createLogos(async (url, options) => {
    calls.push({ url, options })
    return svg()
  })
  const image = await logo('googlecalendar')
  assert.ok(Buffer.isBuffer(image))
  const { format, width, height } = await sharp(image).metadata()
  assert.deepEqual({ format, width, height }, { format: 'png', width: 96, height: 96 })
  assert.deepEqual(await logo('googlecalendar'), image)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://logos.composio.dev/api/googlecalendar')
  const { options } = calls[0]
  assert.equal(options.method, 'GET')
  assert.equal(options.redirect, 'error')
  assert.equal(options.credentials, 'omit')
  assert.deepEqual(Object.keys(options.headers), ['accept'])
  assert.ok(options.signal instanceof AbortSignal)
  assert.ok(await logo('_1password'))
  const fromPng = createLogos(async () => new Response(image, { headers: { 'content-type': 'image/png' } }))
  assert.ok(Buffer.isBuffer(await fromPng('github')))
})

test('offline mode, malformed paths and unknown slugs cannot cause a request', async () => {
  assert.equal(await createLogos()('gmail'), null)
  let calls = 0,
    known = false
  const get = createLogos(
    async () => {
      calls++
      return svg()
    },
    (slug) => known && slug === 'new_live_tool',
  )
  assert.equal(await get('new_live_tool'), null)
  assert.equal(await get('meta-tools'), null)
  const permissive = createLogos(
    async () => {
      calls++
      return svg()
    },
    () => true,
  )
  for (const slug of [
    null,
    undefined,
    123,
    {},
    ['gmail'],
    '',
    '.',
    '-x',
    '../gmail',
    'a%2fb',
    '/root',
    'https://invalid.invalid',
    'gmail#hash',
    'a?key',
    'q\\path',
    'example.org',
    'verylong'.repeat(20),
    ' x',
    'X',
    'abc\n',
  ]) {
    assert.equal(await permissive(slug), null)
  }
  assert.equal(calls, 0)
  known = true
  assert.ok(await get('new_live_tool'))
  known = false
  assert.equal(await get('new_live_tool'), null)
  assert.equal(calls, 1)
})

test('concurrent logo lookups coalesce, queue only a bounded batch and limit active downloads', async () => {
  const gate = Promise.withResolvers()
  let calls = 0,
    active = 0,
    peak = 0
  const get = createLogos(
    async () => {
      calls++
      peak = Math.max(peak, ++active)
      await gate.promise
      active--
      return svg()
    },
    () => true,
  )
  const same = Array.from({ length: 10 }, () => get('gmail'))
  const batch = Array.from({ length: 80 }, (_, i) => get('fixture_' + i))
  assert.equal(calls, 4)
  gate.resolve()
  const images = await Promise.all(same)
  assert.ok(images.every((b) => Buffer.isBuffer(b) && b.equals(images[0])))
  assert.equal((await Promise.all(batch)).filter(Boolean).length, 63)
  assert.equal(calls, 64)
  assert.equal(peak, 4)
  assert.ok(await get('fixture_79'))
})

test('upstream failures, wrong content, redirects and oversize bodies yield no image', async () => {
  const headers = { 'content-type': 'image/svg+xml' }
  let cancelled = false
  const oversized = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(256 * 1024))
      controller.enqueue(new Uint8Array(1))
    },
    cancel() {
      cancelled = true
    },
  })
  for (const request of [
    async () => {
      throw Error('unavailable')
    },
    async () => Response.redirect('https://invalid.invalid/'),
    async () => new Response(vector, { status: 404, headers }),
    async () => new Response(vector, { headers: { 'content-type': 'text/html' } }),
    async () => new Response('', { headers }),
    async () => new Response('invalid', { headers }),
    async () => new Response(vector, { headers: { ...headers, 'content-length': '262145' } }),
    async () => new Response(oversized, { headers: { ...headers, 'content-length': '32' } }),
  ]) {
    assert.equal(await createLogos(request)('gmail'), null)
  }
  assert.equal(cancelled, true)
})

test('a timed-out transport releases capacity and failed lookups expire from the bounded cache', async (t) => {
  const deadline = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', () => deadline(5))
  const keepAlive = setTimeout(() => {}, 1000)
  t.after(() => clearTimeout(keepAlive))
  let calls = 0,
    now = 0
  t.mock.method(Date, 'now', () => now)
  const get = createLogos(
    async (_, { signal }) => {
      calls++
      if (calls === 1)
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        )
      return new Response('', { status: 404 })
    },
    () => true,
  )
  assert.equal(await get('gmail'), null)
  assert.equal(await get('gmail'), null)
  assert.equal(calls, 1)
  now += 31000
  assert.equal(await get('gmail'), null)
  assert.equal(calls, 2)
  for (let i = 0; i < 128; i++) await get('tmp_' + i)
  await get('gmail')
  assert.equal(calls, 131)
})

test('rasterization discards active content and external links, and rejects invalid geometry', async () => {
  const decorate = vector.replace(
    '<rect',
    '<script>ignored</script><foreignObject>ignored</foreignObject><image href="https://invalid.invalid/x.png"/><rect onclick="ignored" ',
  )
  const expected = await rasterizeLogo(Buffer.from(vector))
  const result = await rasterizeLogo(Buffer.from(decorate))
  assert.deepEqual(result, expected)
  const meta = await sharp(result).metadata()
  assert.ok(!meta.exif && !meta.xmp && !meta.icc)
  for (const invalid of [
    '<html/>',
    '<svg/>',
    '<svg viewBox="0 0 20 20"/>',
    '<!ENTITY x "x">' + vector,
    vector.replace('48 48', '0 0'),
    vector.replace('48 48', '9999999 1'),
  ]) {
    await assert.rejects(rasterizeLogo(Buffer.from(invalid)))
  }
  await assert.rejects(rasterizeLogo(Buffer.alloc(256 * 1024 + 1)))
})

test('single embedded PNG marks are decoded as pixels and external or disguised images are refused', async () => {
  const png = await rasterizeLogo(Buffer.from(vector))
  const envelope = (href) => Buffer.from('<svg width="48" height="48"><image href="' + href + '"/></svg>')
  const image = await rasterizeLogo(envelope('data:image/png;base64,' + png.toString('base64')))
  assert.equal((await sharp(image).metadata()).width, 96)
  await assert.rejects(rasterizeLogo(envelope('https://invalid.invalid/remote.png')))
  await assert.rejects(
    rasterizeLogo(envelope('data:image/png;base64,' + Buffer.from(vector).toString('base64'))),
  )
})

async function verifyMargin(image, label) {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  assert.deepEqual([width, height, channels], [96, 96, 4], label)
  let pixels = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue
      pixels++
      if (x < 6 || x >= 90 || y < 6 || y >= 90) assert.fail(label + ' touches the transparent gutter')
    }
  assert(pixels > 0, label + ' has no visible pixels')
}
test('every catalog entry has a local mark under its exact slug and the manifest is deterministic', async () => {
  const files = (await readdir(new URL('../web/public/assets/logos/', import.meta.url))).filter((name) =>
    name.endsWith('.png'),
  )
  assert.deepEqual(slugs, catalogSlugs(catalog))
  assert.deepEqual(catalogSlugs([...catalog].reverse().concat(catalog)), slugs)
  assert.deepEqual(files.sort(), slugs.map((slug) => slug + '.png').sort())
})

test('offline refresh accepts only bounded images from the public logo host', async () => {
  let called = 0
  const fake = async (url, options) => {
    called++
    assert.equal(url, 'https://logos.composio.dev/api/_1password')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.method, 'GET')
    assert.deepEqual(Object.keys(options.headers), ['accept'])
    return svg()
  }
  for (const slug of ['../gmail', 'x?y', 'a/b', 'a.b', 'https://invalid.invalid', '', undefined])
    await assert.rejects(downloadMark(slug, fake))
  await verifyMargin(await downloadMark('_1password', fake), 'fixture')
  assert.equal(called, 1)
  for (const response of [
    new Response(vector, { headers: { 'content-type': 'text/html' } }),
    new Response(Buffer.alloc(1024 * 1024 + 1), { headers: { 'content-type': 'image/png' } }),
    Response.redirect('https://invalid.invalid/'),
  ])
    await assert.rejects(downloadMark('gmail', async () => response))
})

test('catalog color rules and clips are reduced to local static geometry', async () => {
  const source = `<svg viewBox="0 0 48 48"><style><![CDATA[.mark {fill:#3268bc;}]]></style>
    <defs><path id="shape" d="M4 4H44V44H4Z"/></defs>
    <clipPath id="crop"><use href="#shape"/></clipPath>
    <rect class="mark" width="48" height="48" clip-path="url(#crop)"/>
    <script>ignore()</script><image href="https://invalid.invalid"/>
    <use href="https://invalid.invalid/external.svg"/><style>@import "external.css";</style>
    </svg>`
  const expected = await rasterizeLogo(Buffer.from(vector))
  assert.deepEqual(await rasterizeCatalogLogo(Buffer.from(source), 'fixture'), expected)
  await assert.rejects(rasterizeLogo(Buffer.from(source)))
  await assert.rejects(
    rasterizeCatalogLogo(Buffer.from('<svg viewBox="0 0 1 1"><use id="x" href="#x"/></svg>'), 'fixture'),
  )
  await assert.rejects(rasterizeCatalogLogo(Buffer.alloc(1024 * 1024 + 1), 'fixture'))
})

test('catalog JPEG envelopes decode only genuine pixels, with the same transparent margin', async () => {
  const jpeg = await sharp({ create: { width: 24, height: 40, channels: 3, background: '#5019ef' } })
    .jpeg()
    .toBuffer()
  const wrap = (bytes) =>
    Buffer.from('<svg><image xlink:href="data:image/jpeg;base64,' + bytes.toString('base64') + '"/></svg>')
  await verifyMargin(await rasterizeCatalogLogo(wrap(jpeg), 'fixture'), 'jpeg')
  await assert.rejects(rasterizeLogo(wrap(jpeg)))
  await assert.rejects(rasterizeCatalogLogo(wrap(Buffer.from(vector)), 'fixture'))
})

test('all bundled logos have transparent padding on every edge', async () => {
  for (const slug of slugs)
    await verifyMargin(new URL('../web/public/assets/logos/' + slug + '.png', import.meta.url).pathname, slug)
})
test('on-demand marks retain the entire artwork and aspect ratio, including corners', async () => {
  const wide = await rasterizeLogo(
    Buffer.from(
      '<svg viewBox="0 0 84 42"><rect width="84" height="42" fill="#0055ff"/><rect x="0" y="0" width="3" height="3" fill="red"/><rect x="81" y="39" width="3" height="3" fill="yellow"/></svg>',
    ),
  )
  await verifyMargin(wide, 'wide')
  const data = await sharp(wide).raw().toBuffer()
  const rgb = (x, y) => [...data.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 3)]
  assert(rgb(7, 28)[0] > 200)
  assert(rgb(88, 67)[1] > 200)
  assert.equal(data[(25 * 96 + 48) * 4 + 3], 0)
  const png = await sharp({ create: { width: 24, height: 96, channels: 3, background: '#ff1133' } })
    .png()
    .toBuffer()
  await verifyMargin(await rasterizeLogo(png), 'portrait')
})
