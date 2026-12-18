import { Resolver } from 'node:dns/promises'
import { Readable } from 'node:stream'
import { readerAgent, publicUrl, publicDocument, plain, offersFromCards } from './browser-public.mjs'
import { isIP } from 'node:net'
import { get } from 'node:https'
import ipaddr from 'ipaddr.js'
import { load } from 'cheerio'

const MAX_BYTES = 512 * 1024

export function publicWebEnabled(env) {
  return env.RALLY_PUBLIC_WEB === '1' || (env.RALLY_DEMO === '0' && env.RALLY_LIVE_WEB === '1')
}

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

// Never hand local Chrome a network URL or reuse the user's browser profile.
// Resolve, check and pin each hop. SNI and the TLS identity remain the original DNS name.
export async function pinnedFetch(input, { signal }, check = () => {}, lookup = resolve, request = download) {
  const { hostname, pathname, search } = new URL(publicUrl(input))
  check()
  const ips = await lookup(hostname)
  signal.throwIfAborted()
  if (!ips.length || !ips.every(isPublic)) invalid()
  check()
  const response = await request({
    hostname: ips[0],
    servername: hostname,
    port: 443,
    rejectUnauthorized: true,
    headers: {
      host: hostname,
      'user-agent': readerAgent,
      accept: 'text/html,text/plain',
      'accept-encoding': 'identity',
    },
    agent: false,
    path: pathname + search,
    signal,
  })
  const headers = new Headers()
  for (const field of ['content-length', 'content-type', 'location']) {
    if (response.headers[field]) headers.set(field, response.headers[field])
  }
  if (response.statusCode !== 200 || (response.headers['content-encoding'] || 'identity') !== 'identity') {
    response.destroy()
    if (response.statusCode === 200) invalid()
    return new Response(null, { headers, status: response.statusCode })
  }
  return new Response(Readable.toWeb(response), { headers })
}

function cards($) {
  const statements = []
  for (const card of $('article,section').slice(0, 40)) {
    const heading = $(card).children('h2,h3')
    if (heading.length !== 1 || !heading.is(':first-child')) continue
    statements.push({
      title: heading.text(),
      details: $(card).clone().children('h2,h3').remove().end().text(),
    })
  }
  return statements
}

// Local agent reads use plain text and strict structured offers only.
export async function readPublic(value, check, lookup = resolve, request = download) {
  try {
    const {
      type,
      body: raw,
      url,
    } = await publicDocument(
      value,
      (target, options) => pinnedFetch(target, options, check, lookup, request),
      new AbortController(),
      MAX_BYTES,
    )
    check()
    const { hostname } = new URL(url)
    if (type === 'text/plain') return { title: hostname, text: plain(raw, 6000), offers: [] }
    const $ = load(raw)
    $('script,style,noscript,svg,iframe,object,embed,template,form,[hidden],[aria-hidden=true]').remove()
    $('p,div,br,li,tr,td,section,h1,h2,h3').append(' ')
    const text = plain($('body').text(), 6000)
    if (!text) invalid()
    return {
      title: plain($('title').first().text(), 120) || hostname,
      text,
      offers: offersFromCards(cards($)),
    }
  } catch {
    invalid()
  }
}
