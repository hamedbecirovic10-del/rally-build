import { voice, voiceBodyLimit } from './voice.mjs'
import { download, sendBodyLimit } from './files.mjs'
import { commands } from './commands.mjs'
import { localComputers } from './local-computers.mjs'
import { WebSocketServer } from 'ws'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { Ledger, check, line, hash } from './ledger.mjs'
import { PreviewLedger, startPreview, tripMemory } from './preview.mjs'
import { sampleMeetups } from './meetups.mjs'
import { memoryView, recall } from './memory.mjs'
import { workspace } from './rooms.mjs'
import { createChannels } from './channels.mjs'
import { createLogos } from './logos.mjs'
import { MENU_HTML } from './browser.mjs'
import { decodePhoto, photoBodyLimit } from './photos.mjs'

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
}
async function jsonInput(req, limit = 40000) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 'JSON required.', 415)
  const blocks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) {
      req.resume()
      check(false, 'Message too large.', 413)
    }
    blocks.push(chunk)
  }
  let input
  try {
    input = JSON.parse(Buffer.concat(blocks).toString())
  } catch {}
  check(input && typeof input === 'object' && !Array.isArray(input), 'Invalid input.', 400)
  return input
}
export function application({
  directory,
  env = process.env,
  transport,
  provider,
  appTransport,
  logoTransport = env.COMPOSIO_API_KEY && !appTransport ? fetch : null,
}) {
  const external = env.RALLY_PUBLIC_ORIGIN
  const preview = !external && env.RALLY_MOBILE_PREVIEW === '1' && env.RALLY_DEMO !== '0'
  if (preview) {
    env = { RALLY_CHROME_PATH: env.RALLY_CHROME_PATH }
    logoTransport = null
  }
  const db = preview ? new PreviewLedger(directory) : new Ledger(directory)
  const computers = localComputers(env)
  const rooms = workspace(db, env, provider, appTransport, computers.handle, preview ? recall : undefined)
  const logo = createLogos(logoTransport, rooms.apps.known)
  const feeds = createChannels(rooms.bridge, env, transport)
  if (external && (new URL(external).origin !== external || !external.startsWith('https://')))
    throw Error('Use an HTTPS origin without a trailing slash.')
  const attempts = new Map()
  let photoJobs = 0
  const clear = setInterval(() => attempts.clear(), 60000).unref()
  const perform = commands(db, rooms, computers.handle)
  const sockets = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: 1600,
    perMessageDeflate: false,
  })
  const server = createServer(async (req, res) => {
    const respond = (value, status = 200, type = 'application/json; charset=utf-8') => {
      if (!res.headersSent)
        res
          .writeHead(status, { 'content-type': type })
          .end(type.startsWith('application/json') ? JSON.stringify(value) : value)
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
    )
    try {
      const port = server.address().port
      const origin = ['http://127.0.0.1:' + port, 'http://localhost:' + port, external].find(
        (o) => o && new URL(o).host === req.headers.host,
      )
      check(origin, 'Unknown host.')
      const { pathname, searchParams } = new URL(req.url, origin)
      const webhook = /^\/hooks\/(telegram|whatsapp|linq)$/.exec(pathname)
      if (webhook) return await feeds.hook(webhook[1], req, res)
      check(!req.headers.origin || req.headers.origin === origin, 'Wrong origin.')
      const cookie = req.headers.cookie?.match(/(?:^|;\s*)room_session=([\w-]+)/)?.[1] || ''
      const me = db.who(cookie)
      if (req.method === 'GET') {
        if (pathname === '/api/state') {
          const overview = preview || searchParams.get('overview') === '1'
          const state = rooms.state(me, searchParams.get('room'), overview)
          if (preview) {
            state.preview = true
            state.guest = !!me && db.previewGuest(me.id)
          }
          // Session and membership checks always precede the conditional response.
          const json = JSON.stringify(state)
          const tag = '"' + hash(json) + '"'
          res.setHeader('ETag', tag)
          if (req.headers['if-none-match'] === tag) return res.writeHead(304).end()
          return res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(json)
        }
        if (pathname === '/api/logo') {
          check(me, 'Sign in.', 401)
          const png = await logo(searchParams.get('slug'))
          if (!png) return respond('', 204, 'image/png')
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
          res.setHeader('Cache-Control', 'private, max-age=86400')
          return respond(png, 200, 'image/png')
        }
        if (pathname === '/api/photo') {
          check(me, 'Sign in.', 401)
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
          return respond(db.photo(me.id, searchParams), 200, 'image/jpeg')
        }
        if (pathname === '/api/media') {
          check(me, 'Sign in.', 401)
          const room = line(searchParams.get('room'))
          const { bytes, disposition } = download(db, me.id, room, line(searchParams.get('id')))
          res.setHeader('Content-Disposition', disposition)
          return respond(bytes, 200, 'application/octet-stream')
        }
        if (pathname === '/sample') return respond(MENU_HTML, 200, mime['.html'])
        const path = pathname === '/' ? '/index.html' : pathname
        check(
          /^\/(?:index\.html|rally\.svg|assets\/(?:[a-zA-Z0-9._-]+|logos\/[a-z0-9_-]+\.png))$/.test(path) &&
            mime[extname(path)],
          'Not found.',
          404,
        )
        const data = await readFile(new URL('../dist' + path, import.meta.url)).catch(() => null)
        check(data, 'File unavailable. Run npm run build.', 404)
        return respond(data, 200, mime[extname(path)])
      }
      check(req.method === 'POST' && pathname.startsWith('/api/'), 'Not found.', 404)
      const action = pathname.slice(5)
      if (action === 'photo') {
        check(me, 'Please sign in first.', 401)
        const key = 'photo:' + me.id
        attempts.set(key, (attempts.get(key) || 0) + 1)
        check(attempts.get(key) <= 40 && photoJobs < 4, 'Please retry shortly.', 429)
        photoJobs++
        try {
          const body = await jsonInput(req, photoBodyLimit)
          check(body.actor === me.id, 'Your account changed. Please refresh.', 409)
          const { scope, image } = body
          check(scope === 'profile' || scope === 'group', 'Unknown photo type.', 400)
          const room = scope === 'group' ? line(body.room, 60) : undefined
          if (room) db.require(me.id, room, true)
          const bytes = await decodePhoto(image)
          check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
          return respond({ photo: db.setPhoto(me.id, scope, room, bytes) })
        } finally {
          photoJobs--
        }
      }
      if (action === 'voice' || action === 'send' || action === 'profile')
        check(me, 'Please sign in first.', 401)
      const body = await jsonInput(
        req,
        action === 'voice'
          ? voiceBodyLimit
          : action === 'send'
            ? sendBodyLimit
            : action === 'action'
              ? 100000
              : 40000,
      )
      if (
        ['signup', 'login', 'pair', 'invite', 'join', 'preview', 'meetupDemo', 'memoryDemo'].includes(action)
      ) {
        const key = me?.id || req.socket.remoteAddress
        attempts.set(key, (attempts.get(key) || 0) + 1)
        check(attempts.get(key) <= 40, 'Please retry in a minute.', 429)
      }
      const session = (value) =>
        res.setHeader(
          'Set-Cookie',
          'room_session=' +
            value +
            '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
            (value ? 604800 : 0) +
            (origin === external ? '; Secure' : ''),
        )
      if (action === 'preview') {
        check(preview, 'Preview unavailable.', 404)
        check(!me, 'Already signed in.', 409)
        session(await startPreview(db, rooms))
        return respond({})
      }
      if (action === 'signup' || action === 'login') {
        const token = await db.authenticate(body, action === 'signup')
        rooms.calls.revoke(cookie)
        db.signOut(cookie)
        session(token)
        return respond({})
      }
      check(me, 'Please sign in first.', 401)
      check(body.actor === me.id, 'Your account changed. Please refresh.', 409)
      check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
      if (action === 'memoryDemo' || action === 'meetupDemo') {
        check(preview && db.previewGuest(me.id), 'Samples require a local preview account.')
        if (action === 'memoryDemo')
          return respond({ room: db.seed(me.id, tripMemory(db, me.id, 'Island weekend')) })
        const sample = sampleMeetups(db, me.id)
        db.seed(me.id, sample.room, false)
        return respond(sample)
      }
      if (action === 'memory') {
        const room = line(body.room, 60)
        check(preview && db.previewRoom(me.id, room), 'Preview unavailable.', 404)
        db.require(me.id, room)
        return respond(memoryView(db, me.id, room, body))
      }
      if (action === 'profile') {
        check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
        const key = 'profile:' + me.id
        attempts.set(key, (attempts.get(key) || 0) + 1)
        check(attempts.get(key) <= 20, 'Please retry in a minute.', 429)
      }
      if (action === 'logout') {
        rooms.calls.revoke(cookie)
        db.signOut(cookie)
        session('')
        return respond({})
      }
      if (action === 'call') return respond(rooms.calls.issue(me, body.room, cookie))
      if (action === 'voice') {
        db.require(me.id, line(body.room, 60))
        check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
        const key = 'voice:' + me.id + ':' + body.op
        attempts.set(key, (attempts.get(key) || 0) + 1)
        check(
          attempts.get(key) <=
            (body.op === 'mazed' ? 3 : ['transcribe', 'turn'].includes(body.op) ? 12 : 120),
          'Please retry in a minute.',
          429,
        )
        const data = await voice(
          env,
          body,
          provider,
          async (fields) => {
            const guard = () => {
              check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
              db.require(me.id, body.room)
            }
            guard()
            const result = await perform(me, 'send', fields)
            guard()
            return result
          },
          rooms.reserveTurn,
        )
        check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
        db.require(me.id, body.room)
        return respond(data)
      }
      const response = await perform(me, action, body)
      check(db.who(cookie)?.id === me.id, 'Please sign in again.', 401)
      respond(response)
    } catch (error) {
      if (!error.publicStatus) console.warn('Request failed', error.name)
      respond(
        { error: error.publicStatus ? error.message : 'Cannot complete that request.' },
        error.publicStatus || 500,
      )
    }
  })
  server.on('upgrade', (req, socket, head) => {
    try {
      const port = server.address().port
      const origin = req.headers.origin
      check(
        req.url === '/call' &&
          origin &&
          ['http://127.0.0.1:' + port, 'http://localhost:' + port, external].includes(origin) &&
          new URL(origin).host === req.headers.host,
      )
      const grant = rooms.calls.redeem(req.headers['sec-websocket-protocol'])
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.binaryType = 'arraybuffer'
        rooms.calls.attach(ws, grant)
      })
    } catch {
      socket.destroy()
    }
  })
  return {
    async listen(port = 0) {
      await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok))
      feeds.start()
      return 'http://127.0.0.1:' + server.address().port
    },
    async close() {
      clearInterval(clear)
      rooms.calls.close()
      sockets.close()
      await feeds.stop()
      await new Promise((resolve) => server.close(resolve))
      await computers.close()
      await rooms.close()
      db.close()
    },
  }
}
