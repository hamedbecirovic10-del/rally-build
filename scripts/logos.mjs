// Bundle only public toolkit marks. Neither account data nor provider access is needed.
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { rasterizeCatalogLogo } from '../service/logo-raster.mjs'
import catalog from '../web/catalog.json' with { type: 'json' }

const folder = new URL('../web/public/assets/logos/', import.meta.url)
const manifest = new URL('../web/logo-slugs.json', import.meta.url)
const maxBytes = 1024 * 1024

function checkSlug(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9_][a-z0-9_-]{0,99}$/.test(slug))
    throw Error('Invalid toolkit identifier')
  return slug
}

export function catalogSlugs(entries) {
  return [...new Set(entries.map((app) => checkSlug(app.slug)))].sort()
}

export async function downloadMark(slug, request = fetch) {
  const url = 'https://logos.composio.dev/api/' + checkSlug(slug)
  const signal = AbortSignal.timeout(15000)
  const response = await request(url, {
    method: 'GET',
    headers: { accept: 'image/svg+xml, image/png' },
    signal,
    redirect: 'error',
    credentials: 'omit',
  })
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (
    response.status !== 200 ||
    response.redirected ||
    (response.url && response.url !== url) ||
    !['image/svg+xml', 'image/png'].includes(type) ||
    !response.body ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel()
    if (response.status === 429 || response.status >= 500) {
      const after = response.headers.get('retry-after')
      const delay = Number(after) * 1000 || Date.parse(after) - Date.now() || 5000
      throw Object.assign(Error('Service busy'), { retry: Math.max(delay, 1000) })
    }
    throw Error('Unexpected image response')
  }
  const bytes = Buffer.alloc(maxBytes)
  let size = 0
  for await (const chunk of response.body) {
    if (signal.aborted || chunk.byteLength > maxBytes - size) throw Error('Exceeded logo limits')
    bytes.set(chunk, size)
    size += chunk.byteLength
  }
  return rasterizeCatalogLogo(bytes.subarray(0, size), slug)
}

async function generate() {
  const slugs = catalogSlugs(catalog)
  await mkdir(folder, { recursive: true })
  const file = (slug) => new URL(slug + '.png', folder)
  const queue = slugs.filter((slug) => !process.argv.includes('--missing') || !existsSync(file(slug)))
  let next = 0,
    paused = 0,
    completed = 0
  const failures = []
  async function worker() {
    while (queue.length) {
      const slug = queue.shift()
      for (let attempt = 0; attempt < 3; attempt++) {
        // Limit both concurrent work and request starts. Back off the whole pool together.
        next = Math.max(next + 32, Date.now(), paused)
        await sleep(next - Date.now())
        while (paused > Date.now()) await sleep(paused - Date.now())
        try {
          const image = await downloadMark(slug)
          await writeFile(file(slug), image)
          break
        } catch (error) {
          if (error.retry) paused = Math.max(paused, Date.now() + error.retry)
          if (attempt < 2 && (error.retry || error.name === 'TimeoutError' || error.name === 'TypeError'))
            continue
          failures.push(slug)
          break
        }
      }
      if (++completed % 250 === 0) console.log('Processed', completed, 'marks')
    }
  }
  await Promise.all(Array.from({ length: 10 }, worker))
  if (failures.length) {
    console.error('Could not refresh', failures.sort().join(', '))
    process.exitCode = 1
    return
  }
  await writeFile(manifest, JSON.stringify(slugs) + '\n')
  console.log('Prepared', slugs.length, 'local PNGs.')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await generate()
