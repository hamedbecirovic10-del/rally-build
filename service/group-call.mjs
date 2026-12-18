import { randomBytes } from 'node:crypto'
import { check, hash, line } from './ledger-core.mjs'
import { transcribe, speak } from './voice.mjs'
import { addressed, createDetector } from './group-speech.mjs'

// A member gets a short-lived admission token over the existing authenticated
// API. The socket never needs a cookie on another domain or an ID in its URL.
export function groupCalls({ db, env, provider, ask }) {
  const tickets = new Map(),
    rooms = new Map(),
    usage = new Map()
  const assistant = !!env.OPENAI_API_KEY?.trim()
  function authorized({ proof, id, room }) {
    return !!db.one(
      'SELECT 1 FROM tickets t JOIN roster r ON r.person=t.person WHERE t.proof=? AND t.person=? AND t.until>? AND r.room=?',
      proof,
      id,
      Date.now(),
      room,
    )
  }
  function within(key, max) {
    const now = Date.now()
    const budget = usage.get(key)
    if (!budget || budget.until <= now) {
      for (const [k, v] of usage) if (v.until <= now) usage.delete(k)
      usage.set(key, { n: 1, until: now + 60000 })
      return true
    }
    return ++budget.n <= max
  }
  function issue(person, room, cookie, url) {
    room = line(room, 60)
    const { id, name } = person
    const grant = { id, name, room, proof: hash(cookie), until: Date.now() + 25000 }
    check(authorized(grant), 'Join this group first.', 403)
    check(within('join:' + id, 15), 'Try joining again in a minute.', 429)
    for (const [key, t] of tickets) if (t.until < Date.now() || t.id === id) tickets.delete(key)
    const ticket = randomBytes(32).toString('base64url')
    tickets.set(hash(ticket), grant)
    return { ticket, assistant, url }
  }
  function redeem(protocols) {
    const match = /^rally-v1,\s*([A-Za-z0-9_-]{43})$/.exec(protocols)
    check(match, 'Invalid call ticket.')
    const key = hash(match[1])
    const grant = tickets.get(key)
    tickets.delete(key)
    check(grant && grant.until > Date.now() && authorized(grant), 'Call ticket expired.')
    return grant
  }
  function safeSend(peer, data) {
    try {
      if (peer.socket.readyState !== 1) return
      if (peer.socket.bufferedAmount > 1024 * 1024) return peer.drop()
      peer.socket.send(data)
    } catch {
      peer.drop()
    }
  }
  function send(group, data, exclude) {
    const encoded = JSON.stringify(data)
    for (const p of [...group.peers.values()]) if (p !== exclude) safeSend(p, encoded)
  }
  function people(group) {
    send(group, { type: 'people', people: [...group.peers.values()].map(({ id, muted }) => ({ id, muted })) })
  }
  function current(p) {
    return p.group.peers.get(p.id) === p && authorized(p)
  }
  function notice(p, text) {
    safeSend(p, JSON.stringify({ type: 'notice', text }))
  }
  async function hear(peer, pcm, cohort) {
    if (!current(peer) || peer.muted) return
    const group = peer.group
    const time = Date.now()
    if (!within('speech:' + peer.id, 24) || !within('global', 100)) {
      notice(peer, 'Speech recognition is busy. Please pause for a minute.')
      return
    }
    try {
      const { text } = await transcribe(env, pcm.toString('base64'), provider)
      if (!current(peer)) return
      // Only a peer who already heard the whole utterance can see its caption.
      // No server transcript, chat post or model context for background speech.
      const caption = JSON.stringify({ type: 'caption', by: peer.id, text, time })
      for (const listener of group.peers.values()) {
        if (listener.admission <= cohort && current(listener)) safeSend(listener, caption)
      }
      const request = addressed(text)
      if (request === undefined || !current(peer)) return
      // Only a new utterance addressed to Rally can enter shared context.
      // Serialize answers so the group never hears overlapping AI voices.
      group.queue = group.queue
        .then(async () => {
          if (!current(peer)) return
          send(group, { type: 'thinking', active: true })
          try {
            const answer = await ask(peer, request)
            if (!answer || !current(peer)) return
            const audio = await speak(env, answer, provider)
            if (!current(peer)) return
            send(group, { type: 'answer', text: answer, audio })
          } finally {
            send(group, { type: 'thinking', active: false })
          }
        })
        .catch(() => notice(peer, 'Rally couldn’t answer. Try again in chat.'))
      await group.queue
    } catch {
      if (current(peer)) notice(peer, 'I couldn’t hear that clearly. Try again or type in chat.')
    }
  }
  function attach(socket, grant) {
    const { room, id } = grant
    check(authorized(grant))
    for (const group of rooms.values()) group.peers.get(id)?.drop()
    const group = rooms.get(room) || { peers: new Map(), queue: Promise.resolve(), membership: 0 }
    rooms.set(room, group)
    const peer = { ...grant, socket, group, muted: false, drop, admission: ++group.membership }
    group.peers.set(id, peer)
    let ended = false,
      budget = 0,
      windowStart = Date.now(),
      alive = windowStart,
      lastCheck = windowStart,
      pending = 0
    const detector = assistant
      ? createDetector((pcm, cohort) => {
          if (pending >= 2) return
          pending++
          void hear(peer, pcm, cohort).finally(() => pending--)
        })
      : null
    function drop() {
      if (ended) return
      ended = true
      clearInterval(timer)
      detector?.reset()
      group.peers.delete(id)
      if (!group.peers.size) rooms.delete(room)
      else people(group)
      try {
        socket.close(1000, 'Left call')
      } catch {}
    }
    const timer = setInterval(() => {
      if (Date.now() - alive > 35000 || !current(peer)) drop()
    }, 5000)
    socket.addEventListener('close', drop)
    socket.addEventListener('error', drop)
    socket.addEventListener('message', ({ data }) => {
      if (ended) return
      try {
        alive = Date.now()
        if (alive - windowStart >= 1000) {
          budget = 0
          windowStart = alive
        }
        if (++budget > 52) return drop()
        if (lastCheck + 1000 < alive) {
          if (!current(peer)) return drop()
          lastCheck = alive
        }
        if (typeof data === 'string') {
          if (data.length > 100) return drop()
          const input = JSON.parse(data)
          if (input.type === 'ping') return
          if (input.type !== 'mute' || typeof input.muted !== 'boolean') return drop()
          if (peer.muted !== input.muted) {
            peer.muted = input.muted
            detector?.reset()
            people(group)
          }
          return
        }
        if (data.byteLength !== 1280) return drop()
        if (peer.muted) return
        const frame = Buffer.from(data)
        if (group.peers.size > 1) send(group, { type: 'audio', id, pcm: frame.toString('base64') }, peer)
        detector?.frame(frame, group.membership)
      } catch {
        drop()
      }
    })
    people(group)
  }
  function revoke(cookie) {
    const proof = hash(cookie)
    for (const [k, v] of tickets) if (v.proof === proof) tickets.delete(k)
    for (const group of rooms.values()) for (const p of group.peers.values()) if (p.proof === proof) p.drop()
  }
  function close() {
    tickets.clear()
    for (const group of rooms.values()) for (const p of group.peers.values()) p.drop()
  }
  return {
    issue,
    redeem,
    attach,
    revoke,
    close,
    status: (room) => (rooms.has(room) ? { count: rooms.get(room).peers.size } : null),
  }
}
