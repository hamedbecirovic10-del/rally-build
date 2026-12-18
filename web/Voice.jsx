import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  Download,
  ExternalLink,
  Mic,
  MicOff,
  PhoneOff,
  X,
  Captions,
  Square,
  Maximize2,
} from 'lucide-react'
import { Bot } from './avatars'
import { CallStage } from './CallStage'
import { VoiceTurns } from './VoiceTurns'
import { microphone, audioCall, encode } from './AudioCall'
import './voice.css'

function dictation({ act, update, meter, insert }) {
  let closed = false,
    complete = false,
    frames = [],
    peak = 0
  const mic = microphone({
    fail,
    opened: () => update({ stage: 'listening', start: Date.now() }),
    frame(data, rms) {
      peak = Math.max(peak, rms)
      meter(rms)
      frames.push(data)
      if (frames.length >= 1500) finish()
    },
  })
  function close() {
    closed = true
    frames = []
    mic.close()
    meter(0)
  }

  function fail(error) {
    close()
    update({ stage: 'error', error })
  }

  async function finish() {
    if (closed || complete) return
    complete = true
    mic.close()
    meter(0)
    if (frames.length < 7 || peak < 0.003) return fail('No speech detected. Check your mic and try again.')
    update({ stage: 'transcribing' })
    try {
      const pcm = encode(frames)
      frames = []
      const result = await act('voice', { op: 'transcribe', pcm }, true)
      if (!closed) {
        if (result?.text) insert(result.text)
        else fail('I couldn’t hear that. Try again.')
      }
    } catch (e) {
      if (!closed) fail(e.status ? e.message : 'Connection interrupted. Please try again.')
    }
  }

  return { start: mic.start, close, finish }
}

// Mazed issues a separate capability URL for each web call. Keep it out of
// the chat, router, local storage, analytics and group activity. A normal
// user-activated link keeps browsers from blocking the provider's microphone.
function callSession({ act, update, offer }) {
  let session,
    poll,
    closed = false,
    ended = false,
    stopping = false,
    joined = false,
    fallback = false,
    refreshId = 0,
    turn = 0,
    lastReply = ''
  const run = (op) => act('voice', { op, ...(session && { call: session }) }, true)
  const requestEnd = () => run('end').catch(() => null)

  async function start() {
    if (closed || session) return
    update({ stage: 'connecting' })
    try {
      const options = await run('options')
      if (closed) return
      fallback = options?.openai
      if (!options?.mazed) {
        if (fallback) return offer()
        return update({ stage: 'error', error: 'Voice calls aren’t configured.' })
      }
      const result = await run('mazed')
      if (!result?.join || !result?.call) throw Error()
      session = result.call
      if (closed) return requestEnd()
      update({ stage: 'join', join: result.join })
      poll = setTimeout(refresh, 8000)
    } catch (e) {
      if (closed) return
      if (fallback) return offer()
      update({ stage: 'error', error: e.status ? e.message : 'Couldn’t open Mazed.' })
    }
  }
  function join() {
    if (joined || closed) return
    joined = true
    refreshId++
    update({ stage: 'active', start: Date.now(), minimized: true })
    clearTimeout(poll)
    poll = setTimeout(refresh, 2000)
  }
  async function refresh() {
    const requestId = ++refreshId
    const data = await run('status').catch(() => null)
    if (closed || stopping || requestId !== refreshId) return
    if (data?.status && data.status !== 'active') {
      ended = true
      if (fallback && data.status === 'failed' && !data.transcript?.length) return offer()
      update({
        stage: 'ended',
        stopTime: Date.now(),
        join: null,
        words: data.transcript,
        error: data.status === 'failed' ? 'Mazed couldn’t connect.' : '',
      })
      return
    }
    if (data?.transcript) {
      // Mazed owns the audio track on another origin. React once to an
      // incoming agent turn. Never infer speech from elapsed call time.
      const last = data.transcript.at(-1)
      const reply = last?.role === 'agent' ? JSON.stringify([data.transcript.length, last.text]) : ''
      if (joined && reply && reply !== lastReply) turn++
      lastReply = reply
      update({ words: data.transcript, turn })
    }
    poll = setTimeout(refresh, !data ? 16000 : joined && !document.hidden ? 2500 : 8000)
  }
  async function end() {
    if (stopping || ended || !session) return
    stopping = true
    refreshId++
    clearTimeout(poll)
    update({ stage: 'ending', error: '' })
    const result = await requestEnd()
    if (closed) return
    if (!result?.ended) {
      stopping = false
      update({ stage: 'active', error: 'Couldn’t confirm hangup. End the call in Mazed.' })
      poll = setTimeout(refresh, 8000)
      return
    }
    ended = true
    update({ stage: 'ended', stopTime: Date.now(), join: null })
    poll = setTimeout(async () => {
      const data = await run('status').catch(() => null)
      if (!closed && data?.transcript?.length) update({ words: data.transcript })
    }, 2500)
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(poll)
    if (session && !ended && !stopping) void requestEnd()
  }
  return { join, start, end, close }
}

function Timer({ start }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [start])
  const s = Math.max(0, Math.floor((now - start) / 1000))
  return (
    <time>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </time>
  )
}

const labels = {
  connecting: 'Calling…',
  join: 'Mazed may save audio',
  active: 'Mazed',
  ending: 'Ending…',
  ended: 'Call ended',
  fallback: 'AI voice · OpenAI',
  muted: 'Muted',
  playing: 'Speaking',
  responding: 'Thinking…',
  textOnly: 'In chat',
  starting: 'Opening mic…',
  listening: 'Listening',
  transcribing: 'Transcribing…',
  error: 'Unavailable',
}

function Waves() {
  return (
    <span aria-hidden="true" className="rally-waves">
      {[8, 15, 21, 14, 8].map((h, i) => (
        <i key={i} style={{ height: h, animationDelay: i * 55 + 'ms' }} />
      ))}
    </span>
  )
}

function Notes({ words }) {
  function download() {
    const copy = words
      .map(({ role, text }) => (role === 'agent' ? 'Rally' : 'You') + ' · ' + text)
      .join('\n\n')
    const url = URL.createObjectURL(new Blob([copy], { type: 'text/plain' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'rally-call-notes.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
  return (
    <button type="button" className="voice-save" onClick={download}>
      <Download /> Save notes
    </button>
  )
}

export function Voice({ room, me, act, composer, setText, busy, direct, onPrivate, offerOpenAI }) {
  const [view, setView] = useState(() => (direct && offerOpenAI ? { stage: 'fallback', openai: true } : null))
  const session = useRef(),
    dock = useRef(),
    tile = useRef(),
    reviewed = useRef(),
    trigger = useRef()
  const update = (patch) => setView((old) => old && { ...old, ...patch })

  function stop() {
    session.current?.close()
    session.current = null
    setView(null)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    const hidden = () => {
      if (document.hidden && (session.current?.finish || session.current?.mute)) stop()
    }
    const escape = (e) => {
      if (e.key === 'Escape' && dock.current && !e.defaultPrevented) {
        if (dock.current.dataset.expanded === 'true') update({ minimized: true })
        else stop()
      }
    }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', stop)
    document.addEventListener('keydown', escape)
    return () => {
      session.current?.close()
      session.current = null
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', stop)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  function insert(words) {
    const el = composer.current
    if (!el) return
    const before = el.value.slice(0, el.selectionStart)
    const after = el.value.slice(el.selectionEnd)
    const added = (/\S$/.test(before) ? ' ' : '') + words + (/^\S/.test(after) ? ' ' : '')
    setText(before + added + after)
    stop()
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(before.length + added.length, before.length + added.length)
    })
  }
  function meter(rms) {
    const level = Math.min(1, rms * 9).toFixed(2)
    dock.current?.style.setProperty('--level', level)
    tile.current?.style.setProperty('--volume', level)
  }
  function onTurn({ id, time, text, answer, preview }) {
    setView(
      (current) =>
        current && {
          ...current,
          ...(preview && { minimized: true }),
          turns: [
            ...(current.turns || []),
            { id, by: me.id, text, time },
            { id: id + '-reply', by: 'rally', text: answer, time: Date.now() },
          ].slice(-120),
        },
    )
  }
  // Existing approval cards remain the authority for actions. Reveal a new
  // review as soon as the private stream sees it, even while speech loads.
  const decision = room.private?.findLast((m) => m.actionId || m.pick)?.id
  useEffect(() => {
    if (!view?.openai || !view.start || !decision || reviewed.current === decision) return
    reviewed.current = decision
    update({ minimized: true })
  }, [decision, view?.openai, view?.start])

  function offer() {
    if (!direct) return onPrivate()
    setView({ stage: 'fallback', openai: true })
  }
  function startCall() {
    if (!direct || document.hidden) return
    session.current?.close()
    window.speechSynthesis?.cancel()
    reviewed.current = decision
    setView({ stage: 'starting', openai: true, start: Date.now() })
    session.current = audioCall({ act, update, meter, onTurn })
    session.current.start()
  }
  function begin(dictating, event) {
    session.current?.close()
    if (event) trigger.current = event.currentTarget
    setView({ dictating, stage: dictating ? 'starting' : 'connecting' })
    session.current = dictating
      ? dictation({ act, update, meter, insert })
      : callSession({ act, update, offer })
    session.current.start()
  }

  const { stage, dictating, error, words, turn, openai, muted } = view || {}
  const listening = stage === 'listening'
  const inCall = stage === 'join' || stage === 'active'
  const live = openai && stage !== 'fallback' && stage !== 'error'
  const loading = ['connecting', 'transcribing', 'ending', 'responding'].includes(stage)
  const external = !openai && !!view?.start && ['active', 'ending', 'ended'].includes(stage)
  const full = (live || external) && !view.minimized
  const hangup = inCall ? () => session.current?.end() : stop
  const toggleMic = live && stage !== 'starting' ? () => session.current?.mute() : undefined
  const interrupt = stage === 'playing' ? () => session.current?.interrupt() : undefined
  return (
    <>
      <div className="voice-tools">
        <button
          type="button"
          className="icon dictate-trigger"
          title="Dictate message with OpenAI"
          aria-label="Dictate message"
          disabled={!!busy}
          onClick={(event) => begin(true, event)}
        >
          <Mic />
          <span className="audio-label">Dictate</span>
        </button>
        <button
          type="button"
          className="voice-launch"
          title="Talk to Rally privately"
          aria-label="Talk to Rally privately"
          disabled={!!busy}
          onClick={(event) => begin(false, event)}
        >
          <Waves />
        </button>
      </div>
      {view && (
        <section
          ref={dock}
          className={'voice-dock ' + (dictating ? 'dictate' : openai ? 'openai' : 'call')}
          role="group"
          aria-label={dictating ? 'Dictation' : 'Private call with Rally'}
          data-stage={stage}
          data-expanded={!!full}
        >
          <div className="voice-row" aria-hidden={!!full}>
            <span className={'voice-bot' + (turn && inCall ? ' voice-response' : '')} key={turn || 0}>
              <Bot variant={room.avatar} size={32} mood={loading ? 'thinking' : 'idle'} />
            </span>
            <div
              className="voice-summary"
              title={
                error ||
                (openai
                  ? 'Private chat · AI voice by OpenAI'
                  : dictating
                    ? 'OpenAI dictation · review before sending'
                    : 'Private AI voice · Your chat history stays in Rally')
              }
            >
              {!dictating && !error && <strong>Rally</strong>}
              <span className="voice-text" aria-live="polite">
                {error || labels[stage]}
              </span>
            </div>
            {(listening || stage === 'playing') && (
              <div aria-hidden="true" className="voice-level">
                {Array.from({ length: 19 }, (_, i) => (
                  <i
                    key={i}
                    style={{ '--bar': 4 + Math.round(13 * Math.abs(Math.sin(i * 1.7) * Math.sin(i / 6))) }}
                  />
                ))}
              </div>
            )}
            {view.start && (live || listening || stage === 'active') && <Timer start={view.start} />}
            {(live || external) && (
              <button
                type="button"
                className="voice-expand"
                aria-label={external ? 'Private transcript' : 'Expand call'}
                title="Expand call"
                onClick={() => update({ minimized: false })}
              >
                {external ? <Captions /> : <Maximize2 />}
              </button>
            )}
            {stage === 'fallback' && (
              <button type="button" className="voice-start" onClick={startCall}>
                Start
              </button>
            )}
            {stage === 'playing' && (
              <button
                type="button"
                className="voice-start"
                title="Interrupt reply"
                aria-label="Interrupt reply"
                onClick={interrupt}
              >
                <Square size={15} fill="currentColor" />
              </button>
            )}
            {toggleMic && (
              <button
                type="button"
                title={muted ? 'Unmute microphone' : 'Mute microphone'}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                onClick={toggleMic}
              >
                {muted ? <MicOff /> : <Mic />}
              </button>
            )}
            {stage === 'error' && (
              <button
                type="button"
                className="voice-start"
                onClick={openai ? startCall : () => begin(dictating)}
              >
                Retry
              </button>
            )}
            {listening && dictating && (
              <button
                type="button"
                className="voice-start"
                aria-label="Insert dictation"
                title="Insert dictation"
                onClick={() => session.current.finish()}
              >
                <Check />
              </button>
            )}
            {inCall && (
              <a
                className="voice-start"
                href={view.join}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={stage === 'join' ? 'Join' : 'Reopen'}
                onClick={() => session.current.join()}
              >
                <span>{stage === 'join' ? 'Join' : 'Reopen'}</span>
                <ExternalLink />
              </a>
            )}
            {inCall || live ? (
              <button
                type="button"
                className="voice-end"
                aria-label="End call"
                title="End call"
                onClick={hangup}
              >
                <PhoneOff />
              </button>
            ) : (
              <button type="button" aria-label={dictating ? 'Cancel dictation' : 'Close call'} onClick={stop}>
                <X />
              </button>
            )}
          </div>
        </section>
      )}
      {(live || external) && (
        <CallStage
          room={room}
          me={me}
          direct
          people={[{ id: me.id, muted: !!muted, speaking: !!view.speaking }]}
          turns={view.turns || []}
          transcriptNote={external ? 'Only linked turns go to private chat.' : undefined}
          endedAt={view.stopTime}
          transcript={
            external ? (
              <VoiceTurns words={words || []} room={room} act={act} active={stage === 'active'} />
            ) : undefined
          }
          thinking={loading}
          talking={stage === 'playing'}
          start={view.start}
          muted={!!muted}
          meterRef={tile}
          status={
            external
              ? error || (stage === 'active' ? 'AI voice · Mazed' : labels[stage])
              : labels[stage] + ' · OpenAI'
          }
          onMute={toggleMic}
          onEnd={hangup}
          onEndLabel={stage === 'ended' ? 'Close call' : 'End call'}
          onInterrupt={interrupt}
          onMinimize={() => update({ minimized: true })}
          minimized={!!view.minimized}
        >
          {external && (
            <div className="voice-external">
              {view.join && stage === 'active' && (
                <a href={view.join} target="_blank" rel="noopener noreferrer">
                  Reopen Mazed <ExternalLink />
                </a>
              )}
              {!!words?.length && <Notes words={words} />}
            </div>
          )}
        </CallStage>
      )}
    </>
  )
}
