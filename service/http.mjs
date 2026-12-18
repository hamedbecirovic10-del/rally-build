import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { Ledger, check, line } from './ledger.mjs'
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
}
const bool = (value) => {
  check(typeof value === 'boolean', 'Choose yes or no.', 400)
  return value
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
  const db = new Ledger(directory)
  const rooms = workspace(db, env, provider, appTransport)
  const logo = createLogos(logoTransport, rooms.apps.known)
  const feeds = createChannels(rooms.bridge, env, transport)
  const external = env.RALLY_PUBLIC_ORIGIN
  if (external && (new URL(external).origin !== external || !external.startsWith('https://')))
    throw Error('Use an HTTPS origin without a trailing slash.')
  const attempts = new Map()
  let photoJobs = 0
  const clear = setInterval(() => attempts.clear(), 60000).unref()
  async function perform(person, action, body) {
    const { id } = person
    if (action === 'create') return { room: db.create(id, body.name) }
    if (action === 'join') return { room: db.join(id, body.code) }
    if (action === 'apps') {
      try {
        const result = await rooms.apps.manage(id, body)
        if (result.configured && result.accounts) db.syncCalendar(id, result.accounts)
        return result
      } catch {
        check(false, 'Unable to verify this app. Check your connection.', 502)
      }
    }
    const room = line(body.room, 60)
    db.require(id, room)
    switch (action) {
      case 'invite':
        return { code: db.code(id, room, 'member') }
      case 'pair':
        check(['telegram', 'discord', 'whatsapp', 'linq'].includes(body.platform), 'Unknown platform.', 400)
        return { code: db.code(id, room, body.platform) }
      case 'unpair':
        db.unpair(id, room, line(body.id))
        break
      case 'task':
        if (body.id) {
          const update = db.run(
            "UPDATE artifacts SET done=? WHERE room=? AND kind='task' AND id=?",
            Number(bool(body.done)),
            room,
            line(body.id),
          )
          check(update.changes, 'Task missing.', 404)
        } else rooms.addTask(person, room, line(body.text, 300))
        break
      case 'sample':
        rooms.sample(person, room, line(body.step))
        break
      case 'vote':
        db.vote(id, room, line(body.id), bool(body.yes))
        break
      case 'share':
        rooms.share(person, room, line(body.id), bool(body.yes))
        break
      case 'send':
        await rooms.send(person, room, body)
        break
      default:
        check(false, 'No such action.', 404)
    }
    return {}
  }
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
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'",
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
        if (pathname === '/api/state') return respond(rooms.state(me, searchParams.get('room')))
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
          db.require(me.id, room)
          const file = db.one(
            'SELECT bytes FROM uploads WHERE room=? AND id=?',
            room,
            line(searchParams.get('id')),
          )
          check(file, 'Attachment unavailable.', 404)
          res.setHeader('Content-Disposition', 'attachment; filename="rally-file"')
          return respond(file.bytes, 200, 'application/octet-stream')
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
      const body = await jsonInput(req)
      if (['signup', 'login', 'pair', 'invite', 'join'].includes(action)) {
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
      if (action === 'signup' || action === 'login') {
        const token = await db.authenticate(body, action === 'signup')
        db.signOut(cookie)
        session(token)
        return respond({})
      }
      check(me, 'Please sign in first.', 401)
      check(body.actor === me.id, 'Your account changed. Please refresh.', 409)
      if (action === 'logout') {
        db.signOut(cookie)
        session('')
        return respond({})
      }
      respond(await perform(me, action, body))
    } catch (error) {
      if (!error.publicStatus) console.warn('Request failed', error.name)
      respond(
        { error: error.publicStatus ? error.message : 'Cannot complete that request.' },
        error.publicStatus || 500,
      )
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
      await feeds.stop()
      await new Promise((resolve) => server.close(resolve))
      await rooms.close()
      db.close()
    },
  }
}
