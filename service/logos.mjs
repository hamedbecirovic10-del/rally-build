import catalog from '../web/catalog.json' with { type: 'json' }
import { rasterizeLogo } from './logo-raster.mjs'

const publicSlugs = new Set(catalog.map((app) => app.slug))
const maxBytes = 256 * 1024
const maxActive = 4
const maxPending = 64
const maxCached = 128

async function loadLogo(transport, slug) {
  const url = 'https://logos.composio.dev/api/' + slug
  const signal = AbortSignal.timeout(6000)
  const response = await transport(url, {
    method: 'GET',
    headers: { accept: 'image/svg+xml, image/png' },
    redirect: 'error',
    credentials: 'omit',
    signal,
  })
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (
    response.status !== 200 ||
    response.redirected ||
    (response.url && response.url !== url) ||
    !['image/svg+xml', 'image/png'].includes(type) ||
    Number(response.headers.get('content-length')) > maxBytes ||
    !response.body
  ) {
    await response.body?.cancel()
    return null
  }

  // The actual decoded body may exceed its advertised length. Never accumulate
  // an unbounded array of chunks, and stop consuming as soon as the cap is hit.
  const data = Buffer.alloc(maxBytes)
  let size = 0
  for await (const chunk of response.body) {
    if (signal.aborted || chunk.byteLength > maxBytes - size) return null
    data.set(chunk, size)
    size += chunk.byteLength
  }
  if (!size || signal.aborted) return null
  return rasterizeLogo(data.subarray(0, size))
}

export function createLogos(transport, isKnown = () => false) {
  const cache = new Map()
  const pending = new Map()
  const queue = []
  let active = 0

  function drain() {
    while (active < maxActive && queue.length) {
      const { slug, resolve } = queue.shift()
      active++
      loadLogo(transport, slug)
        .catch(() => null)
        .then((image) => {
          if (cache.size >= maxCached) cache.delete(cache.keys().next().value)
          cache.set(slug, { image, expires: Date.now() + (image ? 3600000 : 30000) })
          pending.delete(slug)
          active--
          resolve(image)
          drain()
        })
    }
  }

  return async (slug) => {
    if (
      typeof transport !== 'function' ||
      typeof slug !== 'string' ||
      !/^[a-z0-9_][a-z0-9_-]{0,99}$/.test(slug)
    )
      return null
    // A cached image cannot widen the set of permitted toolkit IDs.
    if (!publicSlugs.has(slug)) {
      try {
        if (isKnown(slug) !== true) return null
      } catch {
        return null
      }
    }
    const hit = cache.get(slug)
    if (hit) {
      cache.delete(slug)
      if (hit.expires > Date.now()) {
        cache.set(slug, hit)
        return hit.image
      }
    }
    if (pending.has(slug)) return pending.get(slug)
    if (pending.size >= maxPending) return null
    const { promise, resolve } = Promise.withResolvers()
    pending.set(slug, promise)
    queue.push({ slug, resolve })
    drain()
    return promise
  }
}
