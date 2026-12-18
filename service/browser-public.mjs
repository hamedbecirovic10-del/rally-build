// Both transports are anonymous. Worker fetch has edge IP protections. Node
// resolves public IPv4 addresses and pins one of them for each individual hop.
const blockedNames =
  /(?:^|\.)(?:arpa|corp|example|home|internal|intranet|invalid|lan|local|localdomain|localhost|onion|private|test|nip\.io|sslip\.io|lvh\.me|localtest\.me)$/i
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const privatePath =
  /(?:^|\/)(?:accounts?|admin|auth|authorize|oauth2?|log[-_]?in|log[-_]?out|sign[-_]?(?:in|up|out)|session|password|token|reset|unsubscribe|confirm|delete|checkout|callback|redeem)(?:[\/.;_-]|$)/i

export class ViewerError extends Error {}

export const readerAgent = 'RallyReader/1.0 (+https://rally.empyre.site)'

export function viewerMessage(error) {
  return error instanceof ViewerError
    ? error.message
    : 'Unable to display this page. Try a direct public HTTPS page.'
}

export function plain(value, limit) {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit)
}

export function publicUrl(input) {
  const invalid = new ViewerError(
    'Use a direct public HTTPS page. Private links, credentials and forms are blocked.',
  )
  if (
    typeof input !== 'string' ||
    input.length > 2048 ||
    !/^https:\/\//i.test(input) ||
    /[\s\\#@\u0000-\u001f\u007f]/u.test(input)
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

  // Keep only short, human-readable search terms and page numbers. Never
  // forward tracking IDs, signed URLs, nested URLs, or arbitrary query keys.
  const parameters = new URLSearchParams()
  for (const [key, value] of url.searchParams) {
    if (/^(?:utm_[a-z_]+|gclid|fbclid|msclkid)$/i.test(key)) continue
    const search =
      /^(?:q|query|search|s)$/.test(key) &&
      /^[\p{L}\p{M}\p{N} ,.'’&€$+()-]{1,160}$/u.test(value) &&
      !/(?:[A-Za-z0-9-]{24}|\b(?:token|secret|password|bearer)\b)/i.test(value)
    const page = key === 'page' && /^[1-9]\d{0,3}$/.test(value)
    if (!(search || page) || parameters.has(key) || parameters.size >= 2) throw invalid
    parameters.set(key, value)
  }
  url.search = parameters.toString()
  return url.href
}

const redirects = new Set([301, 302, 303, 307, 308])
function nextUrl(previous, location) {
  const invalid = new ViewerError(
    'Unable to display this page. Open the final public HTTPS address directly.',
  )
  try {
    if (!location || /[\s\\@#]/.test(location)) throw invalid
    const next = new URL(location, previous)
    const host = (url) => new URL(url).hostname.replace(/^www\./, '')
    if (host(next) !== host(previous)) throw invalid
    return publicUrl(next.href)
  } catch {
    throw invalid
  }
}

export async function publicDocument(input, fetchPublic, controller, maxBytes = 1024 * 1024) {
  let url = publicUrl(input)
  if (!fetchPublic)
    throw new ViewerError('Only the sample menu is available. Public browsing is disabled on this server.')
  const timeout = setTimeout(() => controller.abort(), 10_000)
  const visited = new Set()
  try {
    while (true) {
      controller.signal.throwIfAborted()
      if (visited.has(url) || visited.size >= 4)
        throw new ViewerError('Unable to display this page. Too many redirects.')
      visited.add(url)
      const response = await fetchPublic(url, {
        method: 'GET',
        headers: { accept: 'text/html,text/plain' },
        redirect: 'manual',
        signal: controller.signal,
      })
      const reader = response.body?.getReader()
      try {
        controller.signal.throwIfAborted()
        if (response.redirected || (response.url && response.url !== url)) throw new Error()
        if (redirects.has(response.status)) {
          url = nextUrl(url, response.headers.get('location'))
          continue
        }
        const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
        if (response.status !== 200)
          throw new ViewerError(
            'Unable to display this page. The site returned HTTP ' + response.status + '.',
          )
        if (!reader || !['text/html', 'text/plain'].includes(type))
          throw new ViewerError('Unable to display this page. Try an HTML or plain text page.')
        const tooLarge = new ViewerError('Unable to display this page. This document exceeds the size limit.')
        if (Number(response.headers.get('content-length')) > maxBytes) throw tooLarge
        let bytes = 0
        let body = ''
        const decoder = new TextDecoder()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > maxBytes) throw tooLarge
          body += decoder.decode(value, { stream: true })
        }
        if (!bytes) throw new Error()
        return { url, type, body: body + decoder.decode() }
      } finally {
        await reader?.cancel().catch(() => {})
      }
    }
  } finally {
    clearTimeout(timeout)
  }
}

// Only accept a single, complete statement in one visible card. Opening hours,
// other currencies and "from" prices cannot substitute for explicit seating times.
export function offersFromCards(cards) {
  const found = []
  for (const { title: label, details: statement } of cards.slice(0, 40)) {
    const title = plain(label, 101)
    if (!/^[\p{L}\p{M}][\p{L}\p{M}0-9 &’'-]{1,60}$/u.test(title)) continue
    const details = plain(statement, 501)
    if (details.length > 500) continue
    const match =
      /^€\s*([1-9]\d{0,2})(?:[,.]00)? per (?:guest|person)\s*[·|,]?\s*(\d{2,3}) min(?:utes?)?\s*[·|,]?\s*(?:available times|seatings):\s*(.+)$/i.exec(
        details,
      )
    if (!match) continue
    const price = Number(match[1])
    const duration = Number(match[2])
    const slots = match[3].split(/,?\s+/)
    if (
      duration < 15 ||
      duration > 240 ||
      slots.length > 24 ||
      !slots.every((slot) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot)) ||
      new Set(slots).size !== slots.length
    )
      continue
    found.push({ title, price, duration, slots, evidence: details })
  }
  return found
}
