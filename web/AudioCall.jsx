// Both dictation and private calls consume 40 ms frames of signed 16 kHz PCM.
// Keep the device inside this session, including permission grants arriving late.
export function encode(frames) {
  let bytes = ''
  for (const frame of frames) bytes += String.fromCharCode(...new Uint8Array(frame.buffer))
  return btoa(bytes)
}

export function microphone({ fail, frame, opened }) {
  let context, stream, worklet, watchdog
  let closed = false,
    enabled = false

  function watch() {
    clearTimeout(watchdog)
    if (enabled) watchdog = setTimeout(() => fail('Microphone interrupted.'), 3500)
  }
  function listen(value) {
    if (closed) return
    enabled = value
    for (const track of stream?.getAudioTracks() || []) track.enabled = value
    watch()
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(watchdog)
    if (worklet) {
      worklet.port.onmessage = null
      worklet.port.close()
      worklet.disconnect()
    }
    stream?.getTracks().forEach((track) => track.stop())
    if (context?.state !== 'closed') context?.close().catch(() => {})
  }
  async function start() {
    document.dispatchEvent(new Event('rally:stop-voice-notes'))
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode)
      return fail('Open Rally in a current browser over HTTPS to use the microphone.')
    try {
      context = new AudioContext()
      await Promise.all([
        context.resume(),
        context.audioWorklet.addModule('/assets/voice-capture.js'),
        navigator.mediaDevices
          .getUserMedia({
            audio: { channelCount: 1, autoGainControl: true, echoCancellation: true, noiseSuppression: true },
          })
          .then((s) => {
            if (closed) s.getTracks().forEach((t) => t.stop())
            else stream = s
          }),
      ])
      if (closed) return
      stream.getAudioTracks()[0].onended = () => {
        if (!closed) fail('The microphone disconnected. Reconnect it to try again.')
      }
      worklet = new AudioWorkletNode(context, 'rally-capture', { numberOfOutputs: 0 })
      context.createMediaStreamSource(stream).connect(worklet)
      worklet.port.onmessage = ({ data }) => {
        if (closed || !enabled) return
        watch()
        let total = 0
        for (const sample of data) total += sample * sample
        frame(data, Math.sqrt(total / data.length) / 32768)
      }
      listen(true)
      opened(context)
    } catch (e) {
      if (!closed)
        fail(
          e.name === 'NotAllowedError'
            ? 'Allow microphone access in browser settings and try again.'
            : 'Couldn’t open the microphone. Check the input device and try again.',
        )
    }
  }
  return { start, close, listen }
}

export function audioCall({ act, update, meter, onTurn }) {
  let context, player, raf, delay
  let closed = false,
    muted = false,
    waiting = false
  let frames = [],
    active = false,
    speech = 0,
    quiet = 0,
    floor = 0.003
  const mic = microphone({
    fail,
    frame,
    opened(ctx) {
      context = ctx
      update({ stage: 'listening', start: Date.now() })
    },
  })

  function reset() {
    frames = []
    active = false
    speech = quiet = 0
    meter(0)
  }
  function silence() {
    cancelAnimationFrame(raf)
    if (player) {
      player.onended = null
      player.stop()
      player.disconnect()
      player = null
    }
    meter(0)
  }
  function close() {
    closed = true
    clearTimeout(delay)
    silence()
    reset()
    mic.close()
  }
  function fail(error) {
    close()
    update({ stage: 'error', error })
  }
  function resume() {
    if (closed) return
    silence()
    // Leave a small echo guard between speaker output and input samples.
    delay = setTimeout(() => {
      if (closed) return
      waiting = false
      mic.listen(!muted)
      update({ stage: muted ? 'muted' : 'listening' })
    }, 170)
  }
  function mute() {
    muted = !muted
    if (!waiting) {
      reset()
      mic.listen(!muted)
    }
    update({ muted, ...(!waiting && { stage: muted ? 'muted' : 'listening', speaking: false }) })
  }
  async function play(audio) {
    const bytes = Uint8Array.from(atob(audio), (c) => c.charCodeAt(0))
    const buffer = await context.decodeAudioData(bytes.buffer)
    if (closed) return
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    const samples = new Float32Array(analyser.fftSize)
    player = context.createBufferSource()
    player.buffer = buffer
    player.connect(analyser).connect(context.destination)
    player.onended = resume
    player.start()
    update({ stage: 'playing' })
    function readOutput() {
      if (closed || !player) return
      analyser.getFloatTimeDomainData(samples)
      let total = 0
      for (const s of samples) total += s * s
      meter(Math.sqrt(total / samples.length))
      raf = requestAnimationFrame(readOutput)
    }
    readOutput()
  }
  async function answer() {
    waiting = true
    mic.listen(false)
    const pcm = encode(frames)
    reset()
    const id = crypto.randomUUID(),
      time = Date.now()
    update({ stage: 'responding', speaking: false })
    try {
      const result = await act('voice', { op: 'turn', pcm, nonce: id }, true)
      if (closed) return
      if (!result?.answer) return fail('Couldn’t get a reply.')
      onTurn({ id, time, text: result.text, answer: result.answer, preview: result.preview })
      if (result.audio) {
        try {
          await play(result.audio)
          return
        } catch {
          /* The answer remains readable in the private chat. */
        }
      }
      if (!closed) {
        update({ stage: 'textOnly' })
        delay = setTimeout(resume, 1300)
      }
    } catch (e) {
      if (!closed) fail(e.status ? e.message : 'Call interrupted. Please try again.')
    }
  }
  function frame(data, rms) {
    if (muted || waiting || closed) return
    meter(rms)
    frames.push(data)
    // Keep a short local pre-roll for soft syllables. Require several voiced
    // frames so clicks don't create requests. Wait through brief hesitations.
    const voiced = rms > Math.max(0.009, floor * 3)
    if (!active && !voiced) floor = Math.min(0.025, floor * 0.93 + rms * 0.07)
    if (!active) {
      if (frames.length > 10) frames.shift()
      speech = voiced ? speech + 1 : Math.max(0, speech - 1)
      if (speech < 4) return
      active = true
      update({ speaking: true })
    }
    quiet = voiced ? 0 : quiet + 1
    if (quiet >= 18 || frames.length >= 1500) answer()
  }
  return {
    start: mic.start,
    close,
    mute,
    interrupt: () => {
      if (player) resume()
    },
  }
}
