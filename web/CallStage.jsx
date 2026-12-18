import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Captions, ChevronDown, LockKeyhole, Mic, MicOff, PhoneOff, Square, Users } from 'lucide-react'
import { agentPalette, Bot, Portrait } from './avatars'
import './call-stage.css'

function Timer({ start, endedAt }) {
  const elapsed = () => (start ? Math.max(0, Math.floor(((endedAt || Date.now()) - start) / 1000)) : 0)
  const [seconds, setSeconds] = useState(elapsed)
  useEffect(() => {
    setSeconds(elapsed())
    if (endedAt) return
    const timer = setInterval(() => setSeconds(elapsed()), 1000)
    return () => clearInterval(timer)
  }, [start, endedAt])
  return (
    <time>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </time>
  )
}

function Level() {
  return (
    <span aria-hidden="true" className="call-level">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}

export function CallStage({
  room,
  me,
  direct = false,
  people = [],
  turns = [],
  thinking,
  talking,
  start,
  endedAt,
  muted,
  status,
  onMute,
  onEnd,
  onEndLabel,
  onInterrupt,
  onMinimize,
  meterRef,
  minimized = false,
  transcript,
  transcriptNote,
  children,
}) {
  const dialog = useRef(),
    box = useRef(),
    pinned = useRef(true)
  useLayoutEffect(() => {
    const el = dialog.current
    if (!minimized) el.showModal()
    return () => el.close()
  }, [minimized])
  useLayoutEffect(() => {
    const el = box.current
    if (el && !minimized && pinned.current) el.scrollTop = el.scrollHeight
  }, [turns, transcript, minimized])
  const label = direct ? 'Private call' : 'Group call'
  const end = onEndLabel || (direct ? 'End call' : 'Leave group call')
  const heading = endedAt ? 'Call transcript' : 'Live transcript'
  const mic = muted ? 'Unmute microphone' : 'Mute microphone'
  const members = new Map(room.members.map((m) => [m.id, m]))
  const name = (id) => (id === 'rally' ? 'Rally' : id === me.id ? 'You' : members.get(id)?.name || 'Member')
  const face = (id, size) =>
    id === 'rally' ? (
      <Bot variant={room.avatar} size={size} mood={thinking ? 'thinking' : talking ? 'success' : 'idle'} />
    ) : (
      <Portrait name={members.get(id)?.name || me.name} photo={members.get(id)?.photo} size={size} />
    )
  const tiles = [{ id: 'rally', speaking: talking }, ...people]
  return createPortal(
    <dialog
      className="call-stage"
      ref={dialog}
      style={agentPalette(room.avatar)}
      aria-label={label}
      data-bot-speaking={!!talking}
      onCancel={(e) => {
        e.preventDefault()
        onMinimize()
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="call-layout">
        <div className="stage-head">
          <button aria-label="Minimize call" title="Minimize call" onClick={onMinimize}>
            <ChevronDown />
          </button>
          <div>
            <b dir="auto">{direct ? 'Rally' : room.name}</b>
            <span>
              {direct ? <LockKeyhole /> : <Users />}
              {direct ? 'Private call' : people.length + ' on call'} <i />{' '}
              <Timer start={start} endedAt={endedAt} />
            </span>
          </div>
          <span className="stage-live" data-ended={!!endedAt}>
            {endedAt ? (
              'Ended'
            ) : (
              <>
                <i /> Live
              </>
            )}
          </span>
        </div>
        <div className="stage-grid" data-count={tiles.length}>
          {tiles.map(({ id, speaking, muted: off }) => (
            <div
              ref={id === 'rally' ? meterRef : undefined}
              key={id}
              className="call-tile"
              data-member={id}
              data-speaking={!!speaking && !off}
              data-muted={!!off}
            >
              <div className="call-face">{face(id, 94)}</div>
              <div className="tile-name">
                <span dir="auto">{name(id)}</span>
                {id === 'rally' && <small>AI</small>}
              </div>
              <span className="tile-sound">
                {endedAt ? null : off ? (
                  <MicOff />
                ) : speaking ? (
                  <Level />
                ) : id === 'rally' ? (
                  thinking ? (
                    'Thinking…'
                  ) : (
                    ''
                  )
                ) : (
                  <Mic />
                )}
              </span>
            </div>
          ))}
        </div>
        <div className="stage-foot">
          <small role="status">
            {status ||
              (talking
                ? 'Rally is speaking'
                : thinking
                  ? 'Thinking…'
                  : muted
                    ? 'Microphone muted'
                    : direct
                      ? 'Listening…'
                      : 'Say “Rally” to ask')}
          </small>
          <div>
            {onMute && (
              <button
                className="stage-mic"
                aria-label={mic}
                title={mic}
                aria-pressed={!!muted}
                onClick={onMute}
              >
                {muted ? <MicOff /> : <Mic />}
              </button>
            )}
            {onInterrupt && (
              <button aria-label="Interrupt reply" title="Interrupt reply" onClick={onInterrupt}>
                <Square fill="currentColor" />
              </button>
            )}
            <button className="stage-end" aria-label={end} title={end} onClick={onEnd}>
              <PhoneOff fill="currentColor" />
            </button>
          </div>
        </div>
        <aside className="call-transcript" aria-label={heading}>
          <div className="transcript-head">
            <Captions /> {heading}
          </div>
          <div
            className="transcript-scroll"
            ref={box}
            onScroll={(e) => {
              const el = e.currentTarget
              pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45
            }}
          >
            {transcript ||
              (turns.length ? (
                <div role="log" aria-live="polite">
                  {turns.map((turn) => (
                    <div key={turn.id} className="transcript-line">
                      {face(turn.by, 27)}
                      <div>
                        <div>
                          <b dir="auto">{name(turn.by)}</b>
                          <time>
                            {new Date(turn.time).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </div>
                        <p dir="auto">{turn.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="transcript-empty">
                  <Level />
                  <b>Ready when you are</b>
                  <span>Speech appears here after each pause.</span>
                </div>
              ))}
          </div>
          {children}
          <small className="transcript-note">
            <LockKeyhole />
            {transcriptNote ||
              (direct
                ? 'Saved in your private chat.'
                : 'Live captions are for callers. Only requests to Rally and replies stay in group chat.')}
          </small>
        </aside>
      </div>
    </dialog>,
    document.body,
  )
}
