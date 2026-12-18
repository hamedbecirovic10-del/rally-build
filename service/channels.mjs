import { createHmac, timingSafeEqual } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { discordGateway } from './channels-discord.mjs'
import { createLinq } from './linq.mjs'
export { linqStatus } from './linq.mjs'

const MAX_BYTES = 20 * 1024 * 1024
const pairing = /^\/pair(?:@([a-z0-9_]+))?\s+([0-9a-f]{12})$/i
const isId = (value) => /^[1-9]\d{0,20}$/.test(String(value))
const names = (values) => values.filter(Boolean).join(' ').trim() || 'Group member'
const time = (seconds) => Number(seconds) * 1000 || Date.now()
const bytesEqual = (a, b) =>
  typeof a === 'string' &&
  !!b &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))

const whatsappRequired = [
  'WHATSAPP_PHONE_ID',
  'WHATSAPP_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_PAIR_ADMINS',
]
const whatsappAdmins = (env) =>
  String(env.WHATSAPP_PAIR_ADMINS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)

// Local readiness only. Never return credentials, sender IDs or provider responses.
export function whatsappStatus(env = process.env) {
  const missing = whatsappRequired.filter((key) => {
    const value = env[key]
    if (typeof value !== 'string' || !value.trim()) return true
    if (key === 'WHATSAPP_PHONE_ID') return !isId(value)
    if (key === 'WHATSAPP_PAIR_ADMINS') return !whatsappAdmins(env).length
    return false
  })
  return { configured: missing.length === 0, missing }
}

function attachment(name, size, download) {
  return { name: name.replace(/[\\/\p{Cc}]/gu, '_').slice(-150), size, download }
}

async function boundedBody(stream, limit) {
  const chunks = []
  let length = 0
  for await (const chunk of stream) {
    length += chunk.byteLength
    if (length > limit) throw new RangeError('Body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

// Use only content URLs supplied by the platform. No URL in chat text is fetched.
async function collect(files, current) {
  const media = []
  let remaining = MAX_BYTES
  for (const { name, size, download } of files) {
    const item = { name }
    media.push(item)
    if (!remaining || size > remaining || !current()) continue
    try {
      const res = await download()
      if (!res.ok || Number(res.headers.get('content-length')) > remaining) {
        await res.body?.cancel()
        continue
      }
      const bytes = await boundedBody(res.body, remaining)
      remaining -= bytes.length
      if (bytes.length) item.bytes = bytes
    } catch {
      /* Missing or oversized files keep their name and source message. */
    }
  }
  return media
}

function telegramText(msg, me) {
  let text = msg.text ?? msg.caption ?? ''
  const links = []
  let mentioned = false
  // Telegram offsets and JS string indices both count UTF-16 code units.
  for (const e of [...(msg.entities ?? msg.caption_entities ?? [])].reverse()) {
    if (e.type === 'text_link' && /^https?:\/\//i.test(e.url)) links.unshift(e.url)
    if (!me || msg.forward_origin || msg.forward_date) continue
    const end = e.offset + e.length
    const literal = text.slice(e.offset, end).toLowerCase()
    const direct =
      (e.type === 'mention' && me.handles.includes(literal)) ||
      (e.type === 'text_mention' && e.user?.id === me.id)
    if (direct) {
      text = text.slice(0, e.offset) + '@Rally' + text.slice(end)
      mentioned = true
    }
  }
  return { text: [text, ...links].join(' ').trim(), mentioned }
}

export function createChannels(bridge, env = process.env, transport = {}) {
  const {
    TELEGRAM_BOT_TOKEN: tg,
    TELEGRAM_WEBHOOK_SECRET: secret,
    DISCORD_BOT_TOKEN: discord,
    WHATSAPP_PHONE_ID: phone,
    WHATSAPP_TOKEN: wa,
    WHATSAPP_APP_SECRET: appSecret,
    WHATSAPP_VERIFY_TOKEN: verify,
  } = env
  const { configured: whatsappReady } = whatsappStatus(env)
  const admins = whatsappAdmins(env)
  const version = /^v\d+\.\d+$/.test(env.WHATSAPP_GRAPH_VERSION) ? env.WHATSAPP_GRAPH_VERSION : 'v27.0'
  const controller = new AbortController()
  const { signal } = controller
  const warn = (msg) => {
    if (!signal.aborted) (transport.warn ?? console.warn)('Rally • ' + msg)
  }
  const pause = (ms) => sleep(ms, null, { signal }).catch(() => {})
  const request = (url, opts = {}, ms = 15000) =>
    (transport.fetch ?? fetch)(url, {
      ...opts,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
    })
  const post = (data) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  const recent = new Set()
  const pending = new Map()
  let started = false

  // Coalesce concurrent deliveries including webhook retries during a slow answer.
  // The bridge also checks durable IDs across restarts and older replays.
  async function deliver(message, room, files, send) {
    const { platform, chat, id, mentioned, history } = message
    const current = () => !signal.aborted && room && bridge.lookup(platform, chat) === room
    if (!current() || !id || (!files.length && !message.text.trim())) return false
    // Drop quoted or copied codes as well as native pairing commands.
    if (/\/pair(?:@[a-z0-9_]+)?\s+[0-9a-f]{12}\b/i.test(message.text)) return false
    const key = JSON.stringify([room, platform, chat, id])
    if (recent.has(key)) return false
    if (pending.has(key)) {
      await pending.get(key)
      return false
    }
    const task = (async () => {
      const media = await collect(files, current)
      if (!current()) return false
      const reply = await bridge.receive({ ...message, media })
      recent.add(key)
      if (recent.size > 4096) recent.delete(recent.values().next().value)
      if (current() && mentioned && !history && typeof reply === 'string' && reply.trim()) {
        // Escape inline handles even on platforms without allowed_mentions.
        try {
          await send(reply.trim().replaceAll('@', '@\u200b'), current)
        } catch {
          warn(platform + ' reply could not be confirmed. Check send permissions.')
        }
      }
      return true
    })()
    pending.set(key, task)
    try {
      return await task
    } finally {
      pending.delete(key)
    }
  }

  async function telegram(method, args = {}) {
    const res = await request('https://api.telegram.org/bot' + tg + '/' + method, post(args), 40000)
    const result = await res.json()
    if (!res.ok || !result.ok) {
      // The bot may have been removed from the group since this update.
      // Refuse the request without trapping every other group behind it.
      if (method === 'getChatMember' && [400, 403].includes(result.error_code ?? res.status)) {
        warn('Telegram could not verify the pairing administrator. Check group membership.')
        return null
      }
      throw new Error('Telegram request failed')
    }
    return result.result
  }

  let identity
  async function botIdentity() {
    if (!identity) {
      const bot = await telegram('getMe')
      if (!isId(bot.id)) throw new Error('Invalid bot identity')
      const handles = [bot.username, ...(bot.active_usernames ?? [])]
        .filter(Boolean)
        .map((s) => '@' + s.toLowerCase())
      identity = { id: bot.id, handles }
    }
    return identity
  }

  async function telegramUpdate({ message: m }) {
    if (
      !['group', 'supergroup'].includes(m?.chat?.type) ||
      !m.from ||
      m.from.is_bot ||
      m.sender_chat ||
      !isId(m.from.id) ||
      !isId(m.message_id) ||
      !/^-\d+$/.test(String(m.chat.id))
    )
      return
    const chat = String(m.chat.id)
    const room = bridge.lookup('telegram', chat)
    if (/^\s*\/pair\b/i.test(m.text ?? m.caption)) {
      const match = pairing.exec(m.text?.trim())
      if (!match || room || m.forward_origin || m.forward_date || m.via_bot) return
      if (match[1] && !(await botIdentity()).handles.includes('@' + match[1].toLowerCase())) return
      const member = await telegram('getChatMember', { chat_id: chat, user_id: m.from.id })
      if (member?.user?.id !== m.from.id || !['creator', 'administrator'].includes(member.status)) return
      bridge.pair({
        platform: 'telegram',
        chat,
        code: match[2].toUpperCase(),
        title: m.chat.title,
        history: 'Telegram · New messages delivered to the bot only. Earlier group history unavailable.',
      })
      return
    }
    if (!room || m.has_protected_content) return
    const tags = (m.entities ?? m.caption_entities ?? []).some((e) =>
      ['mention', 'text_mention'].includes(e.type),
    )
    const { text, mentioned } = telegramText(m, tags ? await botIdentity() : null)
    const source = m.chat.username
      ? m.chat.username
      : m.chat.type === 'supergroup' && chat.startsWith('-100')
        ? 'c/' + chat.slice(4)
        : null
    const files = []
    const kind = ['photo', 'animation', 'audio', 'document', 'video', 'voice', 'video_note', 'sticker'].find(
      (k) => m[k],
    )
    if (kind) {
      const f = kind === 'photo' ? m.photo.at(-1) : m[kind]
      const ext =
        { photo: 'jpg', voice: 'ogg', video_note: 'mp4', video: 'mp4', sticker: 'webp' }[kind] ?? 'bin'
      if (f?.file_id)
        files.push(
          attachment(f.file_name || kind + '.' + ext, f.file_size, async () => {
            const { file_path: path } = await telegram('getFile', { file_id: f.file_id })
            if (!/^[\w./-]+$/.test(path) || path.includes('..')) throw new Error('Invalid path')
            return request('https://api.telegram.org/file/bot' + tg + '/' + path)
          }),
        )
    }
    const label =
      m.poll?.question ?? m.venue?.title ?? (m.location ? '[Location]' : m.contact ? '[Contact]' : '')
    await deliver(
      {
        platform: 'telegram',
        chat,
        id: String(m.message_id),
        actor: String(m.from.id),
        author: names([m.from.first_name, m.from.last_name]),
        text: text || label,
        mentioned,
        history: false,
        time: time(m.date),
        url: source ? 'https://t.me/' + source + '/' + m.message_id : undefined,
      },
      room,
      files,
      (answer) =>
        telegram('sendMessage', {
          chat_id: chat,
          message_thread_id: m.message_thread_id,
          text: answer.slice(0, 4096),
          link_preview_options: { is_disabled: true },
        }),
    )
  }

  async function poll() {
    let offset,
      delay = 1000
    while (!signal.aborted) {
      try {
        const updates = await telegram('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] })
        for (const update of updates) {
          if (signal.aborted) break
          await telegramUpdate(update)
          offset = update.update_id + 1
        }
        delay = 1000
      } catch {
        warn('Telegram polling failed. Check bot credentials, group permissions and webhook mode.')
        await pause(delay)
        delay = Math.min(delay * 2, 30000)
      }
    }
  }

  async function discordRequest(path, body, current) {
    const opts = body ? post(body) : {}
    opts.headers = { ...opts.headers, authorization: 'Bot ' + discord }
    for (let attempt = 0; ; attempt++) {
      if (current && !current()) return
      const res = await request('https://discord.com/api/v10/' + path, opts)
      if (res.ok) return res.json()
      if (res.status !== 429 || attempt >= 3) throw new Error('Discord request failed')
      const error = await res.json()
      await pause(Math.max(1000, (Number(error.retry_after) || 1) * 1000))
    }
  }

  async function discordMessage(m, self, historyRoom) {
    const { channel_id: chat, guild_id: guild, id, author } = m
    if (
      ![chat, guild, id, author?.id, self].every(isId) ||
      m.webhook_id ||
      author.bot ||
      author.system ||
      author.id === self ||
      ![0, 19, undefined].includes(m.type)
    )
      return false
    const room = bridge.lookup('discord', chat)
    const content = m.content ?? ''
    if (/^\s*\/pair\b/i.test(content)) {
      const match = pairing.exec(content.trim())
      if (historyRoom || room || !match || match[1] || m.message_snapshots?.length) return false
      const info = await discordRequest('guilds/' + guild)
      const admin =
        info.owner_id === author.id ||
        info.roles?.some(
          (role) =>
            (role.id === guild || m.member?.roles?.includes(role.id)) &&
            (BigInt(role.permissions) & 8n) !== 0n,
        )
      if (!admin) return false
      const paired = bridge.pair({
        platform: 'discord',
        chat,
        code: match[2].toUpperCase(),
        title: info.name + ' · channel ' + chat,
        history: 'Discord · Checking accessible history…',
      })
      if (paired) void backfill(chat, guild, id, paired, self)
      return false
    }
    if (!room || (historyRoom && room !== historyRoom)) return false
    const tag = new RegExp('<@!?' + self + '>', 'g')
    const mentioned = !historyRoom && !!m.mentions?.some((user) => user.id === self) && tag.test(content)
    const files = (m.attachments ?? []).map((file) =>
      attachment(file.filename || 'attachment', file.size, () => {
        const url = new URL(file.url)
        if (
          url.origin !== 'https://cdn.discordapp.com' ||
          !url.pathname.startsWith('/attachments/' + chat + '/')
        )
          throw new Error('Unexpected attachment origin')
        return request(url)
      }),
    )
    return deliver(
      {
        platform: 'discord',
        chat,
        id,
        actor: author.id,
        author: names([m.member?.nick || author.global_name || author.username]),
        text: mentioned
          ? content.replace(tag, '@Rally')
          : content || m.poll?.question?.text || m.sticker_items?.[0]?.name || '',
        time: Date.parse(m.timestamp) || Date.now(),
        url: 'https://discord.com/channels/' + guild + '/' + chat + '/' + id,
        mentioned,
        history: !!historyRoom,
      },
      room,
      files,
      (answer, current) =>
        discordRequest(
          'channels/' + chat + '/messages',
          { content: answer.slice(0, 2000), allowed_mentions: { parse: [], replied_user: false }, flags: 4 },
          current,
        ),
    )
  }

  async function backfill(chat, guild, before, room, self) {
    const current = () => !signal.aborted && bridge.lookup('discord', chat) === room
    const limit = /^\d+$/.test(env.DISCORD_HISTORY_LIMIT) ? Number(env.DISCORD_HISTORY_LIMIT) : Infinity
    let scanned = 0,
      count = 0
    const report = (status) => {
      if (current()) bridge.history('discord', chat, room, 'Discord · ' + count + ' messages · ' + status)
    }
    try {
      while (current() && scanned < limit) {
        const size = Math.min(100, limit - scanned)
        const page = await discordRequest(
          'channels/' + chat + '/messages?before=' + before + '&limit=' + size,
          undefined,
          current,
        )
        if (!current()) return
        if (!page.length)
          return report(
            scanned ? 'End of accessible history.' : 'No history returned. Check Read Message History.',
          )
        for (const msg of page) {
          if (!current()) return
          if (
            msg.channel_id !== chat ||
            (msg.guild_id && msg.guild_id !== guild) ||
            !isId(msg.id) ||
            BigInt(msg.id) >= BigInt(before)
          )
            throw new Error('Invalid history page')
          if (await discordMessage({ ...msg, guild_id: guild }, self, room)) count++
          before = msg.id
          scanned++
        }
        if (page.length < size) return report('End of accessible history.')
        report('Reading earlier messages…')
      }
      report('Configured history limit reached.')
    } catch {
      report('Import stopped. Check Read Message History and connectivity.')
    }
  }

  const graph = 'https://graph.facebook.com/' + version + '/'
  async function whatsappRequest(path, options = {}) {
    const res = await request(graph + path, {
      ...options,
      headers: { ...options.headers, authorization: 'Bearer ' + wa },
    })
    if (!res.ok) throw new Error('WhatsApp request failed')
    return res.json()
  }

  async function whatsappMessage(m, value) {
    const chat = m.group_id,
      actor = m.from_user_id || m.from
    const number = value.metadata.display_phone_number?.replace(/\D/g, '')
    if (
      ![chat, actor, m.id].every((id) => typeof id === 'string' && id.trim()) ||
      (m.from && m.from === number) ||
      m.errors?.length
    )
      return
    const room = bridge.lookup('whatsapp', chat)
    const file = ['document', 'audio', 'image', 'video', 'sticker'].includes(m.type) ? m[m.type] : null
    if (m.type && m.type !== 'text' && !file) return
    const text = (file ? (file.caption ?? '') : (m.text?.body ?? '')).trim()
    const forwarded = m.context?.forwarded || m.context?.frequently_forwarded
    if (/^\/pair\b/i.test(text)) {
      const match = pairing.exec(text)
      if (
        match &&
        !match[1] &&
        !room &&
        !forwarded &&
        !file &&
        [actor, m.from].some((id) => admins.includes(id))
      )
        bridge.pair({
          platform: 'whatsapp',
          chat,
          code: match[2].toUpperCase(),
          title: 'WhatsApp group',
          history: 'WhatsApp · New Groups API messages only. Earlier group history unavailable.',
        })
      return
    }
    if (!room) return
    // The participant's number may be absent. Prefer the business-scoped
    // sender ID and never attribute a post to the first contact in a batch.
    const contact = value.contacts?.find((c) =>
      m.from_user_id && c.user_id ? c.user_id === actor : m.from && c.wa_id === m.from,
    )
    const files = []
    if (file?.id)
      files.push(
        attachment(
          file.filename || m.type + '.' + (file.mime_type?.split(';')[0].split('/')[1] || 'bin'),
          undefined,
          async () => {
            const descriptor = await whatsappRequest(
              encodeURIComponent(file.id) + '?phone_number_id=' + phone,
            )
            const url = new URL(descriptor.url)
            if (
              url.origin !== 'https://lookaside.fbsbx.com' ||
              descriptor.file_size > MAX_BYTES ||
              (descriptor.id && descriptor.id !== file.id) ||
              room !== bridge.lookup('whatsapp', chat)
            )
              throw new Error('Unsupported media')
            return request(url, { headers: { authorization: 'Bearer ' + wa } })
          },
        ),
      )
    // Meta's Groups payload provides the body but no native mention entity.
    const tag = /^@rally(?=$|[\s,:!?]|\.(?:$|\s))/i
    const mentioned = !forwarded && tag.test(text)
    await deliver(
      {
        platform: 'whatsapp',
        chat,
        actor,
        id: m.id,
        author: names([contact?.profile?.name || contact?.profile?.username]),
        time: time(m.timestamp),
        text: mentioned ? text.replace(tag, '@Rally') : text,
        history: false,
        mentioned,
      },
      room,
      files,
      (answer) =>
        whatsappRequest(
          phone + '/messages',
          post({
            messaging_product: 'whatsapp',
            recipient_type: 'group',
            to: chat,
            type: 'text',
            text: { body: answer.slice(0, 4096), preview_url: false },
          }),
        ),
    )
  }

  const linq = createLinq({ env, bridge, request, post, deliver, attachment, signal, warn })
  async function hook(platform, req, res) {
    const finish = (status, body = '') => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end(body)
    }
    const meta = platform === 'whatsapp'
    if (meta && req.method === 'GET') {
      const q = new URL(req.url, 'http://localhost').searchParams
      const challenge = q.get('hub.challenge')
      if (
        !challenge ||
        q.get('hub.mode') !== 'subscribe' ||
        !verify?.trim() ||
        !bytesEqual(q.get('hub.verify_token'), verify)
      )
        return finish(403)
      return finish(200, challenge)
    }
    if (req.method !== 'POST') return finish(404)
    if (platform === 'linq') {
      if (!linq.ready) return finish(404)
      if (!req.headers['webhook-signature']) return finish(403)
    } else if (meta) {
      if (!whatsappReady) return finish(404)
    } else if (platform === 'telegram' && tg && secret) {
      if (!bytesEqual(req.headers['x-telegram-bot-api-secret-token'], secret)) return finish(403)
    } else return finish(404)
    if (meta && !/^sha256=[a-f0-9]{64}$/.test(req.headers['x-hub-signature-256'])) return finish(403)
    let data
    try {
      const raw = await boundedBody(req.iterator({ destroyOnReturn: false }), 1024 * 1024)
      if (platform === 'linq' && !linq.verify(req.headers, raw)) return finish(403)
      if (meta) {
        const digest = 'sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex')
        if (!bytesEqual(req.headers['x-hub-signature-256'], digest)) return finish(403)
      }
      data = JSON.parse(raw)
    } catch (error) {
      req.resume()
      return finish(error instanceof RangeError ? 413 : 400)
    }
    try {
      if (platform === 'linq') await linq.update(data)
      else if (!meta) await telegramUpdate(data)
      else if (data.object === 'whatsapp_business_account') {
        for (const entry of data.entry ?? [])
          for (const { field, value } of entry.changes ?? []) {
            if (
              field !== 'messages' ||
              value?.metadata?.phone_number_id !== phone ||
              value.messaging_product !== 'whatsapp'
            )
              continue
            for (const message of value.messages ?? []) await whatsappMessage(message, value)
          }
      }
      finish(200)
    } catch {
      warn(platform + ' webhook failed. Check permissions.')
      finish(503)
    }
  }

  let gateway
  function startDiscord() {
    if (!discord || signal.aborted) return
    return (gateway ??= discordGateway(
      discord,
      discordMessage,
      transport.WebSocket ?? WebSocket,
      signal,
      warn,
    ))
  }
  return {
    hook,
    startDiscord,
    start() {
      if (started || signal.aborted) return
      started = true
      if (tg && !secret) void poll()
      startDiscord()
    },
    stop: () => controller.abort(),
  }
}
