import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, LoaderCircle, Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-react'
import { microphone, encode } from './AudioCall'
import './voice-note.css'

const rate = 16000,
  framesPerSecond = 25,
  maxFrames = 60 * framesPerSecond
const quiet = 'rally:stop-voice-notes'
function clock(seconds) {
  const s = Math.floor(seconds)
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}
function Wave({ values, progress = 0 }) {
  const bars = Array.from({ length: 36 }, (_, index) => {
    const start = Math.floor((index * values.length) / 36)
    const end = Math.ceil(((index + 1) * values.length) / 36)
    return Math.max(0, ...values.slice(start, end))
  })
  return (
    <span className="note-wave" aria-hidden="true">
      {bars.map((v, i) => (
        <i
          key={i}
          style={{ height: Math.round(3 + Math.min(v, 1) * 24) }}
          className={i < progress * bars.length ? 'played' : ''}
        />
      ))}
    </span>
  )
}

async function bufferFor(ctx, frames, url, signal) {
  if (frames) {
    const buffer = ctx.createBuffer(1, frames.length * 640, rate)
    const samples = buffer.getChannelData(0)
    frames.forEach((frame, index) => {
      for (let i = 0; i < frame.length; i++) samples[index * 640 + i] = frame[i] / 32768
    })
    return buffer
  }
  const link = new URL(url, location.origin)
  if (link.origin !== location.origin || link.pathname !== '/api/media') throw Error('Unavailable')
  const response = await fetch(link, { signal, cache: 'no-store', mode: 'same-origin', redirect: 'error' })
  if (!response.ok) throw Error('Unavailable')
  return ctx.decodeAudioData(await response.arrayBuffer())
}

// The microphone preview stays entirely in memory. Fetch a saved recording
// only after a click so a stale media link must pass the server's room check.
function Playback({ frames, url, duration, waveform, disabled }) {
  const session = useRef(null)
  const [stage, setStage] = useState('idle')
  const [elapsed, setElapsed] = useState(0)
  function stop(next = 'idle') {
    const current = session.current
    if (!current) return
    session.current = null
    current.abort.abort()
    clearInterval(current.timer)
    current.ctx.close().catch(() => {})
    setStage(next)
    setElapsed(0)
  }
  useEffect(() => {
    const reset = () => stop()
    document.addEventListener(quiet, reset)
    document.addEventListener('visibilitychange', reset)
    return () => {
      document.removeEventListener(quiet, reset)
      document.removeEventListener('visibilitychange', reset)
      reset()
    }
  }, [])
  async function toggle() {
    if (!frames && document.querySelector('.voice-recorder, .voice-dock, .group-call')) return
    let active = session.current
    try {
      if (session.current) {
        const { ctx } = session.current
        if (stage === 'playing') {
          await ctx.suspend()
          if (session.current?.ctx === ctx) setStage('paused')
        } else {
          await ctx.resume()
          if (session.current?.ctx === ctx) setStage('playing')
        }
        return
      }
      document.dispatchEvent(new Event(quiet))
      setStage('loading')
      const ctx = new AudioContext()
      const current = { ctx, abort: new AbortController() }
      active = session.current = current
      await ctx.resume()
      const buffer = await bufferFor(ctx, frames, url, current.abort.signal)
      if (session.current !== current) return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.onended = () => {
        if (session.current === current) stop()
      }
      source.start()
      const start = ctx.currentTime
      current.timer = setInterval(() => setElapsed(ctx.currentTime - start), 80)
      setStage('playing')
    } catch {
      if (session.current !== active) return
      if (active) stop('error')
      else setStage('error')
    }
  }
  const playing = stage === 'playing'
  const label = (playing ? 'Pause' : 'Play') + (frames ? ' preview' : ' voice message')
  return (
    <div className="note-playback">
      <button
        type="button"
        className="note-play"
        title={label}
        aria-label={label}
        disabled={disabled || stage === 'loading'}
        onClick={toggle}
      >
        {stage === 'loading' ? (
          <LoaderCircle />
        ) : playing ? (
          <Pause fill="currentColor" />
        ) : (
          <Play fill="currentColor" />
        )}
      </button>
      <Wave values={waveform} progress={elapsed / duration} />
      {stage === 'error' ? (
        <small role="alert">Unavailable</small>
      ) : (
        <time>{clock(playing || stage === 'paused' ? elapsed : Math.max(1, Math.round(duration)))}</time>
      )}
    </div>
  )
}

export function VoicePlayer({ file }) {
  return (
    <div className="voice-player">
      <Playback key={file.url} url={file.url} duration={file.duration} waveform={file.waveform} />
    </div>
  )
}

function Recorder({ busy, direct, act, onRecording }) {
  const capture = useRef()
  const mounted = useRef(true)
  const changed = useRef(onRecording)
  changed.current = onRecording
  const [view, setView] = useState(null)
  function close() {
    const mic = capture.current
    capture.current = null
    mic?.close()
  }
  function discard() {
    close()
    setView(null)
    changed.current(false)
  }
  useEffect(() => {
    mounted.current = true
    const hide = () => {
      if (document.hidden && capture.current) discard()
    }
    const cancel = () => {
      if (capture.current) discard()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', cancel)
    return () => {
      mounted.current = false
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', cancel)
      close()
      changed.current(false)
    }
  }, [])
  function start() {
    if (capture.current || busy) return
    document.dispatchEvent(new Event(quiet))
    changed.current(true)
    setView({ stage: 'permission' })
    const frames = [],
      levels = []
    function fail(message) {
      if (capture.current !== mic) return
      close()
      setView({ stage: 'error', message })
    }
    function finish() {
      if (capture.current !== mic) return
      if (frames.length < 7) return fail('Record a little longer.')
      close()
      setView({
        stage: 'preview',
        frames,
        waveform: levels,
        duration: frames.length / framesPerSecond,
        nonce: crypto.randomUUID(),
      })
    }
    const mic = microphone({
      fail,
      opened: () => setView({ stage: 'recording', waveform: [], duration: 0, finish }),
      frame: (frame, rms) => {
        frames.push(frame)
        levels.push(Math.min(1, Math.sqrt(rms * 3)))
        if (frames.length === maxFrames) finish()
        else if (frames.length % 2 === 0)
          setView({
            stage: 'recording',
            waveform: levels.slice(-36),
            duration: frames.length / framesPerSecond,
            finish,
          })
      },
    })
    capture.current = mic
    mic.start()
  }
  async function send() {
    document.dispatchEvent(new Event(quiet))
    const result = await act('send', {
      text: '',
      voiceNote: encode(view.frames),
      nonce: view.nonce,
      private: direct,
    })
    if (result && mounted.current) discard()
  }
  if (!view)
    return (
      <button
        type="button"
        className="icon voice-note-trigger"
        aria-label="Record voice message"
        title="Record voice message"
        onClick={start}
        disabled={busy}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 3h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H9l-5 3v-4a5 5 0 0 1-2-4V8a5 5 0 0 1 5-5Z" />
          <path d="M6.5 10v2m3.7-5v8m3.6-6v4m3.7-3v2" />
        </svg>
        <span className="audio-label">Voice note</span>
      </button>
    )
  const preview = view.stage === 'preview'
  return (
    <section className="voice-recorder" role="group" aria-label="Voice message" data-stage={view.stage}>
      <button
        type="button"
        aria-label="Discard voice message"
        title="Discard"
        onClick={discard}
        disabled={busy}
      >
        <Trash2 />
      </button>
      {preview ? (
        <Playback {...view} disabled={busy} />
      ) : view.stage === 'recording' ? (
        <>
          <span className="note-dot" aria-label="Recording" />
          <time>{clock(view.duration)} / 1:00</time>
          <Wave values={view.waveform} />
          <button
            type="button"
            className="note-stop"
            aria-label="Stop recording"
            title="Stop and preview"
            onClick={view.finish}
          >
            <Square fill="currentColor" />
          </button>
        </>
      ) : (
        <small role="status">{view.message || 'Waiting for microphone…'}</small>
      )}
      {(preview || view.stage === 'error') && (
        <button type="button" aria-label="Record again" title="Record again" onClick={start} disabled={busy}>
          <RotateCcw />
        </button>
      )}
      {preview && (
        <button
          type="button"
          className="note-send"
          aria-label="Send voice message"
          title={direct ? 'Send privately' : 'Send to group'}
          onClick={send}
          disabled={busy}
        >
          <ArrowUp />
        </button>
      )}
    </section>
  )
}

export function VoiceRecorder(props) {
  return <Recorder key={JSON.stringify([props.me.id, props.room.id, props.direct])} {...props} />
}
