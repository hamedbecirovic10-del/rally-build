import React, { useEffect, useRef, useState } from 'react'
import { Maximize2, Mic, MicOff, Phone, PhoneOff, X } from 'lucide-react'
import { Bot, Portrait } from './avatars'
import { CallStage } from './CallStage'
import { groupAudio } from './group-audio'
import './group-call.css'

function Duration({ start }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [start])
  return (
    <time>
      {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
    </time>
  )
}

const initial = { stage: 'confirm', people: [], speaking: [] }
export function GroupCall({ room, me, act, busy, onClose }) {
  const [view, setView] = useState(initial)
  const [minimized, setMinimized] = useState(false)
  const [turns, setTurns] = useState([])
  const tile = useRef()
  const session = useRef(),
    bar = useRef()
  function stop() {
    session.current?.close()
    session.current = null
  }
  function leave() {
    stop()
    onClose()
  }
  useEffect(() => {
    setView(initial)
    const hide = () => {
      if (session.current && document.hidden) leave()
    }
    const exit = () => {
      if (session.current) leave()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', exit)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', exit)
    }
  }, [me.id, room.id])

  function join() {
    if (document.hidden || session.current) return
    window.speechSynthesis?.cancel()
    setTurns([])
    setMinimized(false)
    setView({ ...initial, stage: 'connecting' })
    session.current = groupAudio({
      act,
      self: me.id,
      update: (patch) => setView((old) => ({ ...old, ...patch })),
      onTurn: (turn) =>
        setTurns((previous) => [...previous.slice(-119), turn].sort((a, b) => a.time - b.time)),
      meter: (rms) => {
        for (const ref of [bar, tile])
          ref.current?.style.setProperty('--volume', Math.min(1, rms * 8).toFixed(2))
      },
      fail: (error) => {
        session.current = null
        setTurns([])
        setView({ ...initial, stage: 'error', error })
      },
    })
    session.current.start()
  }
  const live = view.stage === 'live'
  const members = new Map(room.members.map((member) => [member.id, member]))
  const people = view.people.map(({ id, muted }) => {
    const person = members.get(id)
    return {
      id,
      label: id === me.id ? 'You' : person?.name || 'Member',
      photo: person?.photo,
      name: person?.name,
      muted: id === me.id ? view.muted : muted,
      speaking: view.speaking.includes(id),
    }
  })
  const speaking = people.filter((p) => p.speaking && !p.muted).map((p) => p.label)
  const active = view.reply
    ? 'Speaking'
    : view.thinking
      ? 'Thinking…'
      : speaking.length
        ? speaking.join(', ')
        : 'Group call'
  const muteLabel = view.muted ? 'Unmute microphone' : 'Mute microphone'
  return (
    <section
      className="group-call"
      ref={bar}
      aria-label="Group call"
      data-stage={view.stage}
      data-bot-speaking={!!view.reply}
      data-hearing={!!speaking.length}
    >
      {live && (
        <CallStage
          room={room}
          me={me}
          people={people}
          turns={turns}
          minimized={minimized}
          start={view.start}
          thinking={view.thinking}
          talking={view.reply}
          muted={view.muted}
          status={view.notice || (!view.assistant ? 'Voice chat only' : null)}
          onMinimize={() => setMinimized(true)}
          meterRef={tile}
          onMute={() => session.current?.mute()}
          onEnd={leave}
        />
      )}
      <div className="group-call-inner">
        <span className="group-call-bot">
          <Bot
            variant={room.avatar}
            size={34}
            mood={
              (view.thinking && !view.reply) || view.stage === 'connecting'
                ? 'thinking'
                : view.reply
                  ? 'success'
                  : 'idle'
            }
          />
        </span>
        <div className="group-call-copy">
          <div className="group-call-title">
            {live && <i />}
            <strong title={live ? active : undefined}>{live ? active : 'Group call'}</strong>
            {live && <Duration start={view.start} />}
          </div>
          {live && (
            <small title={view.notice} role="status">
              {view.notice ||
                (view.muted
                  ? 'Mic muted'
                  : view.reply
                    ? 'Mic paused'
                    : view.assistant
                      ? 'Say “Rally” to ask'
                      : 'Voice chat only')}
            </small>
          )}
        </div>
        {live ? (
          <>
            {minimized && (
              <button
                type="button"
                className="call-expand"
                aria-label="Expand call"
                title="Expand call"
                onClick={() => setMinimized(false)}
              >
                <Maximize2 />
              </button>
            )}
            <div className="group-call-people" aria-label="People on the call">
              {people.map((p) => (
                <span
                  className="group-call-person"
                  key={p.id}
                  data-speaking={!!p.speaking && !p.muted}
                  data-member={p.id}
                  title={p.label}
                  role="img"
                  aria-label={p.label + (p.muted ? ', muted' : p.speaking ? ', speaking' : '')}
                >
                  <Portrait name={p.name} photo={p.photo} size={28} />
                  {p.muted && <MicOff />}
                </span>
              ))}
            </div>
            <button
              type="button"
              className="call-mute"
              aria-label={muteLabel}
              title={muteLabel}
              aria-pressed={!!view.muted}
              onClick={() => session.current?.mute()}
            >
              {view.muted ? <MicOff /> : <Mic />}
            </button>
            <button
              type="button"
              className="call-leave"
              aria-label="Leave group call"
              title="Leave group call"
              onClick={leave}
            >
              <PhoneOff />
            </button>
          </>
        ) : (
          <>
            <div className="group-call-terms" id="group-call-terms">
              {view.error && <div role="alert">{view.error}</div>}
              Callers hear you and see live captions. OpenAI processes speech for captions and AI voice. Only
              requests to Rally and replies stay in group chat.
            </div>
            <button
              type="button"
              className="call-join"
              aria-label="Join group call"
              aria-describedby="group-call-terms"
              disabled={busy || view.stage === 'connecting'}
              onClick={join}
            >
              <Phone />
              {view.stage === 'connecting' ? 'Joining…' : 'Join'}
            </button>
            <button type="button" aria-label="Close group call" title="Close group call" onClick={leave}>
              <X />
            </button>
          </>
        )}
      </div>
    </section>
  )
}
