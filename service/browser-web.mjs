import { Resolver } from 'node:dns/promises'
import { isIP } from 'node:net'
import { get } from 'node:https'
import ipaddr from 'ipaddr.js'
import { load } from 'cheerio'

const MAX_BYTES = 512 * 1024
const restricted = /\.(?:arpa|example|home|internal|invalid|lan|local|localdomain|localhost|onion|test)$/i

function invalid() {
  throw new Error('Public page unavailable. Use a direct public HTTPS page.')
}

function isPublic(ip) {
  // IPv4 only. Also reject special-purpose anycast prefixes and the Azure host address.
  return (
    isIP(ip) === 4 &&
    ipaddr.parse(ip).range() === 'unicast' &&
    !/^192\.(?:0\.0|31\.196|52\.193|88\.99|175\.48)\./.test(ip) &&
    ip !== '168.63.129.16'
  )
}

async function resolve(host) {
  return new Resolver({ timeout: 2000, tries: 1 }).resolve4(host + '.')
}

function download(options) {
  return new Promise((accept, reject) => {
    get(options, (response) => {
      if (response.socket.remoteAddress !== options.hostname) {
        response.destroy()
        return reject(new Error())
      }
      accept(response)
    }).once('error', reject)
  })
}

function plain(text, max) {
  return text
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max)
}

// Only accept a single, complete statement in one visible card. Opening hours,
// other currencies and "from" prices cannot substitute for explicit seating times.
function offersFromCards($) {
  const found = []
  for (const card of $('article,section').slice(0, 40)) {
    const heading = $(card).children('h2,h3')
    if (heading.length !== 1 || !heading.is(':first-child')) continue
    const title = plain(heading.text(), 101)
    if (!/^[\p{L}\p{M}][\p{L}\p{M}0-9 &’'-]{1,60}$/u.test(title)) continue
    const details = plain($(card).clone().children('h2,h3').remove().end().text(), 501)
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

// Public pages are untrusted data only. Never pass their markup to Chrome, a client or an executor.
export async function readPublic(value, check, lookup = resolve, request = download) {
  try {
    if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/u.test(value)) invalid()
    const { protocol, hostname, port, username, password, pathname, search } = new URL(value)
    if (
      protocol !== 'https:' ||
      port ||
      username ||
      password ||
      isIP(hostname) ||
      !/^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i.test(hostname) ||
      restricted.test(hostname)
    )
      invalid()
    check()
    const ips = await lookup(hostname)
    if (!ips.length || !ips.every(isPublic)) invalid()
    check()
    // Pin the reviewed address. SNI and the TLS identity remain the original DNS name.
    const response = await request({
      hostname: ips[0],
      servername: hostname,
      port: 443,
      rejectUnauthorized: true,
      headers: { host: hostname, accept: 'text/html,text/plain', 'accept-encoding': 'identity' },
      agent: false,
      path: pathname + search,
      signal: AbortSignal.timeout(6000),
    })
    let raw = ''
    const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase()
    try {
      if (
        response.statusCode !== 200 ||
        !['text/html', 'text/plain'].includes(type) ||
        (response.headers['content-encoding'] || 'identity') !== 'identity' ||
        Number(response.headers['content-length']) > MAX_BYTES
      )
        invalid()
      let size = 0
      const chunks = []
      for await (const chunk of response) {
        size += chunk.length
        if (size > MAX_BYTES) invalid()
        chunks.push(chunk)
      }
      raw = Buffer.concat(chunks).toString('utf8')
    } finally {
      response.destroy()
    }
    check()
    if (type === 'text/plain') return { title: hostname, text: plain(raw, 6000), offers: [] }
    const $ = load(raw)
    $('script,style,noscript,svg,iframe,object,embed,template,form,[hidden],[aria-hidden=true]').remove()
    $('p,div,br,li,tr,td,section,h1,h2,h3').append(' ')
    const text = plain($('body').text(), 6000)
    if (!text) invalid()
    return { title: plain($('title').first().text(), 120) || hostname, text, offers: offersFromCards($) }
  } catch {
    invalid()
  }
}
