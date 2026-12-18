import { outbound } from './transport.mjs'
import { voice, voiceBodyLimit } from '../service/voice.mjs'
import { download, sendBodyLimit } from '../service/files.mjs'
import { isIP } from 'node:net'
import { terminalFor } from './terminal.mjs'
import jpeg from 'jpeg-js'
import { photoBodyLimit, photoInput } from '../service/photo-input.mjs'
import { check, line, hash } from '../service/ledger-core.mjs'
import { commands } from '../service/commands.mjs'

const headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
  'x-content-type-options': 'nosniff',
}
const json = (body, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } })
const session = (token) => json({}, 200, sessionHeader(token))
const sessionHeader = (token) => ({
  'set-cookie':
    '__Host-rally=' + token + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + (token ? 604800 : 0),
})
export function failure(e) {
  return json({ error: e.publicStatus ? e.message : 'Cannot complete that request.' }, e.publicStatus || 500)
}

async function parse(req, limit) {
  check(req.headers.get('content-type')?.split(';')[0] === 'application/json', 'JSON required.', 415)
  check(req.body, 'Invalid input.', 400)
  const blocks = []
  let size = 0
  for await (const part of req.body) {
    size += part.byteLength
    check(size <= limit, 'Message too large.', 413)
    blocks.push(part)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(blocks).toString())
  } catch {}
  check(body && typeof body === 'object' && !Array.isArray(body), 'Invalid input.', 400)
  return body
}

function savePhoto(db, person, body) {
  const { scope, image } = body
  check(scope === 'profile' || scope === 'group', 'Unknown photo type.', 400)
  const room = scope === 'group' ? line(body.room, 60) : undefined
  if (room) db.require(person, room, true)
  const bytes = photoInput(image)
  let encoded = null
  if (bytes) {
    try {
      const { data, width, height } = jpeg.decode(bytes, {
        maxResolutionInMP: 0.263,
        maxMemoryUsageInMB: 20,
        tolerantDecoding: false,
      })
      if (width !== height || width > 512) throw Error()
      // Do not preserve EXIF, comments, locations or other input metadata.
      encoded = jpeg.encode({ data, width, height }, 84).data
    } catch {
      check(false, 'Choose a square JPEG photo up to 512 pixels wide.', 400)
    }
  }
  return { photo: db.setPhoto(person, scope, room, encoded) }
}

// Public signup creates only a personal identity. The optional member pass
// determines its own destination. Recheck inside the signup transaction in
// case it expired, rotated or was revoked during password derivation.
function registration(db, value) {
  if (value === undefined || value === '') return
  const access = line(value, 96).toUpperCase()
  check(db.validMemberCode(access), 'This group invitation is invalid or expired.', 403)
  return (id) => {
    const room = db.claim(access, 'member')
    db.run('INSERT INTO roster(room,person) VALUES(?,?)', room, id)
    db.bump(room)
    db.invalidateMeetups(room)
  }
}

// One state object owns the authoritative membership database. No client
// header, request path, or JSON field can choose another person's browser.
export function hostedApi({ db, rooms, computer, env }) {
  const perform = commands(db, rooms, computer)
  const attempts = new Map()
  let minute
  function limit(key, max) {
    const current = Math.floor(Date.now() / 60000)
    if (current !== minute) {
      minute = current
      attempts.clear()
    }
    const count = (attempts.get(key) || 0) + 1
    attempts.set(key, count)
    check(count <= max, 'Please retry in a minute.', 429)
  }
  return async (request) => {
    try {
      const { origin, pathname, searchParams } = new URL(request.url)
      const source = request.headers.get('origin')
      check(
        origin === env.RALLY_PUBLIC_ORIGIN &&
          (source === env.RALLY_FRONTEND_ORIGIN || (!source && request.method === 'GET')),
        'Wrong origin.',
      )
      check(pathname.startsWith('/api/'), 'Not found.', 404)
      const cookie = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-rally=([\w-]+)/)?.[1] || ''
      const action = pathname.slice(5)
      const person = cookie ? db.who(cookie) : null
      if (request.method === 'GET') {
        if (action === 'state') {
          const state = rooms.state(person, searchParams.get('room'), searchParams.get('overview') === '1')
          // Revalidate the session and membership before evaluating the client's in-memory snapshot.
          const body = JSON.stringify({ ...state, inviteOnly: false })
          const etag = '"' + hash(body) + '"'
          if (request.headers.get('if-none-match') === etag)
            return new Response(null, { status: 304, headers: { ...headers, etag } })
          return new Response(body, {
            headers: { ...headers, etag, 'content-type': 'application/json; charset=utf-8' },
          })
        }
        check(person, 'Please sign in first.', 401)
        if (action === 'photo')
          return new Response(db.photo(person.id, searchParams), {
            headers: { ...headers, 'content-type': 'image/jpeg' },
          })
        if (action === 'media') {
          const room = line(searchParams.get('room'), 60)
          const { bytes: data, disposition } = download(db, person.id, room, line(searchParams.get('id')))
          return new Response(data, {
            headers: {
              ...headers,
              'content-disposition': disposition,
              'content-type': 'application/octet-stream',
            },
          })
        }
        // Catalog logos ship as sanitized, padded PNGs in the public build.
        if (action === 'logo') return new Response(null, { status: 204, headers })
        check(false, 'Not found.', 404)
      }
      check(request.method === 'POST', 'Not found.', 404)
      const auth = action === 'signup' || action === 'login'
      if (auth) {
        // The Cloudflare peer can be a shared Vercel proxy. A forwarded IP
        // adds a tighter budget, but can never bypass the peer's ceiling.
        // Separate signups from logins so onboarding cannot starve sign-in.
        const peer = request.headers.get('cf-connecting-ip') || 'unknown'
        const forwarded = request.headers.get('x-vercel-forwarded-for')
        limit(action + ':peer:' + hash(peer), 120)
        if (forwarded && isIP(forwarded)) limit(action + ':client:' + hash(peer + '/' + forwarded), 30)
      } else check(person, 'Please sign in first.', 401)
      const body = await parse(
        request,
        action === 'voice'
          ? voiceBodyLimit
          : action === 'send'
            ? sendBodyLimit
            : action === 'photo'
              ? photoBodyLimit
              : action === 'action'
                ? 100000
                : 40000,
      )
      if (auth) {
        const signup = action === 'signup'
        const { name, username, email, password } = body
        if (typeof email === 'string') limit(action + ':identity:' + hash(email.trim().toLowerCase()), 12)
        const join = signup ? registration(db, body.access) : undefined
        const token = await db.authenticate({ name, username, email, password }, signup, join)
        if (cookie) {
          rooms.calls.revoke(cookie)
          db.signOut(cookie)
        }
        return json({ joined: !!join }, 200, sessionHeader(token))
      }
      const recheck = () => check(db.who(cookie)?.id === person.id, 'Please sign in again.', 401)
      recheck()
      check(body.actor === person.id, 'Your account changed. Please refresh.', 409)
      if (action === 'logout') {
        rooms.calls.revoke(cookie)
        db.signOut(cookie)
        return session('')
      }
      limit('user:' + person.id, 240)
      if (action === 'profile') limit('profile:' + person.id, 20)
      if (action === 'photo') {
        limit('photo:' + person.id, 20)
        return json(savePhoto(db, person.id, body))
      }
      if (action === 'call') {
        const url = env.RALLY_PUBLIC_ORIGIN.replace(/^https:/, 'wss:') + '/call'
        return json(rooms.calls.issue(person, body.room, cookie, url))
      }
      if (action === 'voice') {
        db.require(person.id, line(body.room, 60))
        if (['mazed', 'transcribe', 'turn'].includes(body.op)) {
          const call = body.op === 'mazed'
          limit('voice:' + body.op + ':' + person.id, call ? 3 : 12)
          limit('voice:' + body.op + ':all', call ? 15 : 60)
        }
        const data = await voice(
          env,
          body,
          outbound,
          async (fields) => {
            recheck()
            db.require(person.id, body.room)
            const result = await perform(person, 'send', fields)
            recheck()
            db.require(person.id, body.room)
            return result
          },
          rooms.reserveTurn,
        )
        recheck()
        db.require(person.id, body.room)
        return json(data)
      }
      const shell = action === 'terminal' && body.op === 'run'
      const job =
        action === 'send' ||
        (action === 'computer' && ['open', 'refresh', 'back', 'scroll'].includes(body.op))
      if (job || shell) {
        db.require(person.id, line(body.room, 60))
        const pool = shell ? 'terminal' : 'jobs'
        limit(pool + ':user:' + person.id, shell ? 20 : 40)
        limit(pool + ':shared', shell ? 60 : 180)
      }
      const result =
        action === 'terminal'
          ? await terminalFor(db, env, person.id, body)
          : await perform(person, action, body)
      recheck()
      return json(result)
    } catch (e) {
      return failure(e)
    }
  }
}
