import { createHmac, timingSafeEqual } from 'node:crypto'

const base = 'https://api.linqapp.com/api/partner/v3/chats/'
const phone = /^\+[1-9]\d{1,14}$/
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const handle = (value) =>
  typeof value === 'string' && (phone.test(value) || /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value))
const names = ['LINQ_API_TOKEN', 'LINQ_WEBHOOK_SECRET', 'LINQ_PHONE_NUMBER', 'LINQ_PAIR_ADMINS']
const admins = (env) =>
  String(env.LINQ_PAIR_ADMINS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(handle)
function signingKey(value) {
  if (typeof value !== 'string' || !/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(value)) return null
  const secret = value.slice(6)
  const key = Buffer.from(secret, 'base64')
  return key.length && key.toString('base64').replace(/=+$/, '') === secret.replace(/=+$/, '') ? key : null
}

export function linqStatus(env = process.env) {
  const missing = names.filter((name) => {
    const value = env[name]
    if (typeof value !== 'string' || !value.trim()) return true
    if (name === 'LINQ_WEBHOOK_SECRET') return !signingKey(value)
    if (name === 'LINQ_PHONE_NUMBER') return !phone.test(value)
    if (name === 'LINQ_PAIR_ADMINS') return value.trim() !== '*' && !admins(env).length
    return false
  })
  return { configured: !missing.length, missing }
}

// Standard Webhooks authenticates the delivery ID, delivery time and exact raw body.
// Linq signs each retry afresh, while the message ID stays stable.
function authentic(headers, body, key) {
  const id = headers['webhook-id'],
    stamp = headers['webhook-timestamp'],
    signatures = headers['webhook-signature']
  if (
    !key ||
    typeof id !== 'string' ||
    !id ||
    /[\s,]/.test(id) ||
    !/^\d+$/.test(stamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(stamp)) > 300 ||
    typeof signatures !== 'string'
  )
    return false
  const digest = createHmac('sha256', key)
    .update(id + '.' + stamp + '.')
    .update(body)
    .digest('base64')
  const expected = Buffer.from('v1,' + digest)
  return signatures
    .split(/\s+/)
    .some(
      (value) =>
        Buffer.byteLength(value) === expected.length && timingSafeEqual(Buffer.from(value), expected),
    )
}

export function createLinq({ env, bridge, request, post, deliver, attachment, signal, warn }) {
  const ready = linqStatus(env).configured
  const key = signingKey(env.LINQ_WEBHOOK_SECRET)
  const line = env.LINQ_PHONE_NUMBER
  const allowed = new Set(admins(env))
  // A code holder can authorize future messages only. Historical imports require an explicit sender list.
  const anySender = env.LINQ_PAIR_ADMINS?.trim() === '*'
  const limit = anySender
    ? 0
    : /^\d+$/.test(env.LINQ_HISTORY_LIMIT)
      ? Number(env.LINQ_HISTORY_LIMIT)
      : Infinity

  async function api(chat, query = '', body) {
    const opts = body ? post(body) : {}
    const response = await request(base + chat + '/messages' + query, {
      ...opts,
      headers: { ...opts.headers, authorization: 'Bearer ' + env.LINQ_API_TOKEN },
    })
    if (!response.ok) throw Error('Linq request failed')
    return response.json()
  }

  function partsOf(m) {
    const parts = Array.isArray(m.parts) ? m.parts : []
    const text = parts
      .filter((p) => p?.type === 'text' && typeof p.value === 'string')
      .map((p) => p.value)
      .join('\n')
      .trim()
    const files = parts
      .filter((p) => p?.type === 'media')
      .map((p) =>
        attachment(
          typeof p.filename === 'string' && p.filename ? p.filename : 'attachment',
          p.size_bytes,
          () => {
            const url = new URL(p.url)
            if (
              url.origin !== 'https://cdn.linqapp.com' ||
              !url.pathname.startsWith('/attachments/') ||
              url.username ||
              url.password
            )
              throw Error('Unrecognized media origin')
            // Presigned URLs never receive the account bearer token.
            return request(url)
          },
        ),
      )
    return { text, files }
  }

  function incoming(m, sender, chat, room, history) {
    if (
      !room ||
      !uuid.test(m.id) ||
      m.service !== 'iMessage' ||
      sender?.is_me ||
      !handle(sender?.handle) ||
      sender.handle === line
    )
      return false
    const { text, files } = partsOf(m)
    if (/^\/pair\b/i.test(text)) return false
    const tag = /^@rally(?=$|[\s,:!?]|\.(?:$|\s))/i
    const mentioned = !history && tag.test(text)
    // Linq identifies senders by phone number or email. Keep both out of
    // display names and model inputs. Scope each stable alias to this group.
    const actor = createHmac('sha256', key)
      .update(chat + '\0' + sender.handle.toLowerCase())
      .digest('hex')
    const body = [mentioned ? text.replace(tag, '@Rally') : text, m.subject].filter(Boolean).join('\n')
    return deliver(
      {
        platform: 'linq',
        chat,
        id: m.id,
        actor,
        author: 'Member ' + actor.slice(0, 6),
        text: body,
        time: Date.parse(m.sent_at || m.created_at) || Date.now(),
        mentioned,
        history,
      },
      room,
      files,
      (answer) =>
        api(chat, '', {
          message: {
            parts: [{ type: 'text', value: answer.slice(0, 4096) }],
            idempotency_key: 'rally:' + chat + ':' + m.id,
          },
        }),
    )
  }

  async function importHistory(chat, room, cutoff) {
    const current = () => !signal.aborted && bridge.lookup('linq', chat) === room
    let scanned = 0,
      count = 0,
      cursor
    const seen = new Set()
    const report = (status) => {
      if (current()) bridge.history('linq', chat, room, 'iMessage · ' + count + ' messages · ' + status)
    }
    try {
      while (current() && scanned < limit) {
        const query = new URLSearchParams({ limit: String(Math.min(100, limit - scanned)) })
        if (cursor) query.set('cursor', cursor)
        const page = await api(chat, '?' + query)
        if (!Array.isArray(page.messages)) throw Error('Missing history')
        for (const m of page.messages) {
          if (!current()) return
          if (m.chat_id !== chat) throw Error('Unexpected chat')
          if (scanned >= limit) break
          scanned++
          // New live events remain the responsibility of the webhook. Never
          // consume an incoming trigger first through the silent history path.
          if (m.is_from_me !== false || !(Date.parse(m.sent_at || m.created_at) < cutoff)) continue
          if (await incoming(m, m.from_handle ?? { handle: m.from }, chat, room, true)) count++
        }
        cursor = page.next_cursor
        if (!cursor) return report(scanned ? 'End of accessible history.' : 'No history returned.')
        if (typeof cursor !== 'string' || seen.has(cursor)) throw Error('Invalid history cursor')
        seen.add(cursor)
        report('Reading earlier messages…')
      }
      report('Configured history limit reached.')
    } catch {
      report('History unavailable or incomplete. Check Linq access and retention.')
    }
  }

  async function update(event) {
    if (
      !ready ||
      signal.aborted ||
      event?.event_type !== 'message.received' ||
      event.api_version !== 'v3' ||
      event.webhook_version !== '2026-02-03'
    )
      return
    const m = event.data
    const chat = m?.chat?.id,
      owner = m?.chat?.owner_handle,
      sender = m?.sender_handle
    if (
      !uuid.test(chat) ||
      m.chat.is_group !== true ||
      owner?.handle !== line ||
      owner.is_me === false ||
      m.direction !== 'inbound' ||
      m.service !== 'iMessage' ||
      !uuid.test(m.id) ||
      !handle(sender?.handle) ||
      sender.is_me ||
      sender.handle === line
    )
      return
    const room = bridge.lookup('linq', chat)
    if (room) return incoming(m, sender, chat, room, false)
    if (
      (!anySender && !allowed.has(sender.handle.toLowerCase())) ||
      m.subject ||
      m.parts?.length !== 1 ||
      m.parts[0]?.type !== 'text'
    )
      return
    const match = /^\/pair\s+([0-9a-f]{12})$/i.exec(m.parts[0].value?.trim())
    if (!match) return
    const cutoff = Date.parse(m.sent_at || event.created_at)
    const paired = bridge.pair({
      platform: 'linq',
      chat,
      code: match[1].toUpperCase(),
      title: 'iMessage group',
      history: 'iMessage · Checking accessible history…',
    })
    if (!paired) return
    if (!Number.isFinite(cutoff)) {
      bridge.history('linq', chat, paired, 'iMessage · Missing pairing time. Only new messages available.')
      return
    }
    void importHistory(chat, paired, cutoff).catch(() => warn('Linq history import interrupted.'))
  }
  return { ready, verify: (headers, body) => authentic(headers, body, key), update }
}
