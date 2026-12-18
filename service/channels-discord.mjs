// Keep the heartbeat independent of the per-channel queues. A slow answer in
// one group must not block other groups or trigger a gateway disconnect.
export function discordGateway(token, receive, Socket, signal, warn) {
  let active,
    timer,
    heartbeat,
    session,
    seq = null,
    self,
    resumeUrl
  let backoff = 5000
  let deadline = 0
  let stopped = false
  const queues = new Map()
  function reset() {
    session = resumeUrl = undefined
    seq = null
  }
  function reconnect() {
    if (signal.aborted || stopped) return
    deadline = Date.now() + backoff + 30000
    timer = setTimeout(connect, backoff + Math.random() * 1000)
    backoff = Math.min(backoff * 2, 60000)
  }
  function connect() {
    if (signal.aborted || stopped || active) return
    let socket
    try {
      socket = new Socket((resumeUrl ?? 'wss://gateway.discord.gg') + '/?v=10&encoding=json')
      active = socket
      deadline = Date.now() + 30000
    } catch {
      reconnect()
      return
    }
    let acknowledged = true
    let allowance = 30000
    const send = (op, d) => {
      if (socket === active && socket.readyState === 1) socket.send(JSON.stringify({ op, d }))
    }
    const pulse = () => {
      acknowledged = false
      send(1, seq)
    }
    socket.onerror = () => socket.close(4000)
    socket.onclose = ({ code }) => {
      if (socket !== active) return
      active = null
      clearTimeout(heartbeat)
      if (signal.aborted) return
      if ([4004, 4010, 4011, 4012, 4013, 4014].includes(code)) {
        stopped = true
        warn('Discord stopped (' + code + '). Check token and Message Content intent.')
        return
      }
      if ([4007, 4009].includes(code)) reset()
      reconnect()
    }
    socket.onmessage = ({ data }) => {
      if (signal.aborted || socket !== active) return
      let frame
      try {
        frame = JSON.parse(data)
      } catch {
        socket.close(4000)
        return
      }
      const { op, t, s, d } = frame
      if (s != null) seq = s
      if (op === 10) {
        allowance = d.heartbeat_interval * 2 + 15000
        deadline = Date.now() + allowance
        const tick = () => {
          if (socket !== active || signal.aborted) return
          if (!acknowledged) return socket.close(4000)
          pulse()
          heartbeat = setTimeout(tick, d.heartbeat_interval)
        }
        heartbeat = setTimeout(tick, Math.random() * d.heartbeat_interval)
        if (session) send(6, { token, session_id: session, seq })
        else
          send(2, {
            token,
            intents: (1 << 0) | (1 << 9) | (1 << 15),
            properties: { os: process.platform, browser: 'Rally', device: 'Rally' },
          })
      } else if (op === 11) {
        acknowledged = true
        deadline = Date.now() + allowance
      } else if (op === 1) pulse()
      else if (op === 7 || op === 9) {
        if (op === 9 && !d) reset()
        socket.close(4000)
      } else if (op === 0 && t === 'READY') {
        self = d.user.id
        session = d.session_id
        if (/^wss:\/\/[a-z0-9.-]+\.discord\.gg\/?$/i.test(d.resume_gateway_url))
          resumeUrl = d.resume_gateway_url.replace(/\/$/, '')
        backoff = 5000
      } else if (op === 0 && t === 'RESUMED') backoff = 5000
      else if (op === 0 && t === 'MESSAGE_CREATE' && self && d.guild_id) {
        const key = d.channel_id
        const work = (queues.get(key) ?? Promise.resolve())
          .then(() => !signal.aborted && receive(d, self))
          .catch(() => warn('Discord message failed. Check bot permissions and connectivity.'))
          .finally(() => {
            if (queues.get(key) === work) queues.delete(key)
          })
        queues.set(key, work)
      }
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer)
      clearTimeout(heartbeat)
      active?.close(1000)
    },
    { once: true },
  )
  connect()
  // The hosted alarm catches a missing Hello, lost close event or stalled
  // reconnect timer. Normal heartbeats and reconnects own the socket otherwise.
  return function watch() {
    if (stopped || signal.aborted) return false
    if (Date.now() > deadline) {
      clearTimeout(timer)
      clearTimeout(heartbeat)
      const stale = active
      active = null
      stale?.close(4000)
      connect()
    }
    return true
  }
}
