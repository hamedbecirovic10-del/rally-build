import { microphone } from './AudioCall'

function bytes(base64) {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

// A call owns its mic, audio graph, ticket and live roster. No audio or
// transcript is copied into storage. The server alone detects addressed turns.
export function groupAudio({ act, self, update, meter, fail, onTurn }) {
  let socket, context, heartbeat, timeout, bot, animation, restoring, noticeTimer
  let closed = false,
    muted = false,
    talking = false
  let playback = Promise.resolve()
  let members = new Set()
  const streams = new Map(),
    speakers = new Map()
  const mic = microphone({ frame, opened, fail: disconnect })

  function send(data) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data))
  }
  function frame(data, rms) {
    if (closed || muted || talking || socket?.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount > 1280 * 8) return
    socket.send(data.buffer)
    speaking(self, rms)
  }
  function speaking(id, rms) {
    if (rms < 0.012 || closed) return
    if (!speakers.has(id)) update({ speaking: [...speakers.keys(), id] })
    clearTimeout(speakers.get(id))
    speakers.set(
      id,
      setTimeout(() => quiet(id), 250),
    )
  }
  function quiet(id) {
    clearTimeout(speakers.get(id))
    if (speakers.delete(id) && !closed) update({ speaking: [...speakers.keys()] })
  }
  function release(id) {
    const stream = streams.get(id)
    stream?.sources.forEach((source) => source.stop())
    streams.delete(id)
    quiet(id)
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timeout)
    clearTimeout(restoring)
    clearTimeout(noticeTimer)
    clearInterval(heartbeat)
    cancelAnimationFrame(animation)
    socket?.close()
    streams.forEach((_, id) => release(id))
    speakers.forEach((_, id) => quiet(id))
    if (bot) {
      bot.onended = null
      bot.stop()
    }
    mic.close()
    meter(0)
  }
  function disconnect(message = 'Call disconnected. Join again to reconnect.') {
    if (closed) return
    close()
    fail(message)
  }
  function mute() {
    if (closed) return
    muted = !muted
    mic.listen(!muted && !talking)
    if (muted) quiet(self)
    send({ type: 'mute', muted })
    update({ muted })
  }

  // Keep the playout clock per speaker, not per room. Two people can talk
  // together. A gap resets just that person's short jitter buffer.
  function playFrame({ id, pcm }) {
    if (id === self || !members.has(id) || typeof pcm !== 'string' || pcm.length !== 1708) return
    const raw = bytes(pcm)
    if (raw.length !== 1280) return
    const samples = new Int16Array(raw.buffer)
    const stream = streams.get(id) || { next: 0, sources: new Set() }
    streams.set(id, stream)
    const now = context.currentTime
    if (stream.next > now + 0.36) return
    if (stream.next <= now) stream.next = now + 0.08
    const buffer = context.createBuffer(1, 640, 16000)
    const channel = buffer.getChannelData(0)
    let energy = 0
    for (let i = 0; i < samples.length; i++) {
      channel[i] = samples[i] / 32768
      energy += channel[i] ** 2
    }
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    stream.sources.add(source)
    source.onended = () => stream.sources.delete(source)
    source.start(stream.next)
    stream.next += buffer.duration
    speaking(id, Math.sqrt(energy / samples.length))
  }

  function notice(text) {
    clearTimeout(noticeTimer)
    update({ notice: text })
    noticeTimer = setTimeout(() => update({ notice: '' }), 6500)
  }
  async function answer({ audio, text }) {
    update({ thinking: false })
    if (!audio || typeof audio !== 'string') return notice(text || 'Rally replied in chat.')
    const decoded = await context.decodeAudioData(bytes(audio).buffer)
    if (closed) return
    clearTimeout(restoring)
    cancelAnimationFrame(animation)
    if (bot) {
      bot.onended = null
      bot.stop()
    }
    talking = true
    quiet(self)
    mic.listen(false)
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    const waveform = new Float32Array(analyser.fftSize)
    bot = context.createBufferSource()
    bot.buffer = decoded
    bot.connect(analyser).connect(context.destination)
    let done
    const finished = new Promise((resolve) => {
      done = resolve
    })
    bot.onended = () => {
      done()
      cancelAnimationFrame(animation)
      meter(0)
      bot = null
      if (closed) return
      update({ reply: false })
      restoring = setTimeout(() => {
        talking = false
        if (!closed) mic.listen(!muted)
      }, 175)
    }
    bot.start()
    update({ reply: true })
    function measure() {
      if (closed || !bot) return
      analyser.getFloatTimeDomainData(waveform)
      let total = 0
      for (const value of waveform) total += value * value
      meter(Math.sqrt(total / waveform.length))
      animation = requestAnimationFrame(measure)
    }
    measure()
    return finished
  }

  function message({ data }) {
    if (closed) return
    try {
      const item = JSON.parse(data)
      switch (item.type) {
        case 'people': {
          const people = item.people
          const next = new Set(people.filter((p) => !p.muted).map((p) => p.id))
          for (const id of members) if (!next.has(id)) release(id)
          members = next
          update({ people })
          break
        }
        case 'audio':
          playFrame(item)
          break
        case 'thinking':
          update({ thinking: !!item.active })
          break
        case 'caption':
          onTurn({ id: crypto.randomUUID(), by: item.by, text: item.text, time: item.time })
          break
        case 'answer':
          onTurn({ id: crypto.randomUUID(), by: 'rally', text: item.text, time: Date.now() })
          playback = playback
            .then(() => !closed && answer(item))
            .catch(() => {
              if (!closed) notice('Audio unavailable. Read the reply in chat.')
            })
          break
        case 'notice':
          if (typeof item.text === 'string') notice(item.text)
          break
      }
    } catch {
      /* Skip malformed packets. */
    }
  }

  let ticket
  function start() {
    // Request a short-lived grant while the browser initializes audio.
    ticket = act('call', {}, true).catch(() => null)
    return mic.start()
  }
  async function opened(ctx) {
    context = ctx
    mic.listen(false)
    timeout = setTimeout(() => disconnect('Couldn’t connect. Try again.'), 14000)
    try {
      const data = await ticket
      if (closed) return
      if (!data?.ticket) return disconnect('Couldn’t join this call.')
      const url = data.url || location.origin.replace(/^http/, 'ws') + '/call'
      socket = new WebSocket(url, ['rally-v1', data.ticket])
      socket.onmessage = message
      socket.onclose = () => disconnect()
      socket.onerror = () => disconnect()
      socket.onopen = () => {
        if (closed) return
        clearTimeout(timeout)
        heartbeat = setInterval(() => send({ type: 'ping' }), 10000)
        mic.listen(true)
        update({ stage: 'live', assistant: data.assistant === true, start: Date.now() })
      }
    } catch {
      disconnect('Couldn’t open the group call. Try again.')
    }
  }
  return { start, mute, close }
}
