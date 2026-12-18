import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, Download, Reply, Smile, X, Network, ChevronRight } from 'lucide-react'
import { VoicePlayer } from './VoiceNote'
import { ReadAnswer } from './VoiceTurns'
import { FileLabel } from './Attachments'
import { Bot, Portrait } from './avatars'
import { ActionCard, AccountChoice } from './Actions'
import { platformLabel } from './Groups'
import './history.css'

export function Quote({ post, cancel, jump }) {
  return (
    <div className="reply-quote">
      <button type="button" className="reply-target" onClick={() => jump(post)} title="Jump to message">
        <b>{post.author}</b>
        <span>{post.text || (post.media?.[0]?.voice ? 'Voice message' : 'Attachment')}</span>
      </button>
      {cancel && (
        <button type="button" className="icon" aria-label="Cancel reply" onClick={cancel}>
          <X />
        </button>
      )}
    </div>
  )
}

// Chat remounts on every member, room or audience change. Loaded pages and
// in-flight responses never transfer to a different stream.
export function Thread({ messages: latest, list, pin, request, ...props }) {
  const { me, room, direct } = props
  const [earlier, setEarlier] = useState([])
  const [status, setStatus] = useState('idle')
  const previous = useRef(latest)
  const anchor = useRef(null)
  const button = useRef(null)
  const flight = useRef(null)
  const before = (earlier[0] || latest[0])?.id

  // The live window rolls forward on every new post. Keep rows which fell
  // off its front while someone is reading, including during a page request.
  useLayoutEffect(() => {
    const old = previous.current
    previous.current = latest
    if (old[0]?.id === latest[0]?.id) return
    const shift = old.findIndex((m) => m.id === latest[0]?.id)
    if (shift > 0 && !pin.current) {
      setEarlier((rows) => [...rows, ...old.slice(0, shift)])
    } else {
      flight.current = null
      setEarlier([])
      setStatus('idle')
    }
  }, [latest, pin])

  useLayoutEffect(() => {
    const point = anchor.current
    if (point?.row.isConnected && !pin.current)
      list.current.scrollTop += point.row.getBoundingClientRect().top - point.top
    anchor.current = null
  }, [earlier, list, pin])

  const load = useCallback(async () => {
    if (flight.current || !before) return
    flight.current = before
    setStatus('loading')
    try {
      const page = await request('history', { actor: me.id, room: room.id, private: direct, before })
      if (flight.current !== before || !list.current) return
      const row = list.current.querySelector('.message')
      if (row) anchor.current = { row, top: row.getBoundingClientRect().top }
      setEarlier((rows) => [...page.messages, ...rows])
      setStatus(page.more ? 'idle' : 'end')
    } catch {
      if (flight.current === before) setStatus('error')
    } finally {
      if (flight.current === before) flight.current = null
    }
  }, [before, direct, me.id, room.id, list, request])

  const canLoad = latest.length >= 250 && status !== 'end'
  useEffect(() => {
    if (!canLoad || status !== 'idle' || !button.current || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) load()
      },
      { root: list.current, rootMargin: '180px 0px 0px' },
    )
    observer.observe(button.current)
    return () => observer.disconnect()
  }, [canLoad, status, load, list])

  return (
    <>
      {canLoad && (
        <button
          type="button"
          className="older-messages"
          ref={button}
          disabled={status === 'loading'}
          onClick={load}
        >
          {status === 'loading'
            ? 'Loading earlier messages…'
            : status === 'error'
              ? 'Retry earlier messages'
              : 'Load earlier messages'}
        </button>
      )}
      <Rows {...props} messages={earlier.length ? [...earlier, ...latest] : latest} />
    </>
  )
}

function Rows({
  memoryPreview,
  messages,
  cards,
  room,
  me,
  direct,
  reply,
  jump,
  Rich,
  safeUrl,
  act,
  busy,
  open,
}) {
  const people = new Map(room.members.map((member) => [member.id, member]))
  return messages.map((m, i) => {
    const action = direct && m.actionId ? room.actions.find((a) => a.id === m.actionId) : null
    const date = new Date(m.time)
    const prev = messages[i - 1]
    const day = date.toDateString()
    const showDay = !prev || day !== new Date(prev.time).toDateString()
    const mine = !m.bot && m.actor === me.id
    const compact =
      !showDay &&
      !m.bot &&
      !prev.bot &&
      prev.actor === m.actor &&
      m.time - prev.time < 180000 &&
      !m.sample &&
      m.platform === prev.platform
    const person = people.get(m.actor)
    const showProfile = () =>
      open(
        'profile',
        person ? { id: person.id } : { source: { name: m.author, sample: m.sample, platform: m.platform } },
      )
    const sentAt = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    const label = mine ? 'You' : m.bot ? 'Rally' : m.author
    return (
      <React.Fragment key={m.id}>
        {showDay && (
          <div className="date">
            {day === new Date().toDateString()
              ? 'Today'
              : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
          </div>
        )}
        <div
          className={[
            'message',
            action ? 'with-action' : '',
            mine ? 'mine' : 'theirs',
            m.bot ? 'from-agent' : '',
            compact ? 'continued' : '',
          ].join(' ')}
          id={'msg-' + (action ? 'action-' + action.id : m.id)}
        >
          {!mine && (
            <div className="sender-icon">
              {!compact &&
                (m.bot ? (
                  <Bot
                    mood={
                      ['pending', 'draft'].includes(action?.status)
                        ? 'approval'
                        : ['sent', 'simulated'].includes(action?.status)
                          ? 'success'
                          : 'idle'
                    }
                    size={33}
                    variant={room.avatar}
                  />
                ) : (
                  <button
                    type="button"
                    className="show-author"
                    aria-label={'View profile of ' + label}
                    onClick={showProfile}
                  >
                    <Portrait name={person?.name || m.author} photo={person?.photo} size={33} />
                  </button>
                ))}
            </div>
          )}
          <div className="bubble" title={compact ? sentAt : undefined}>
            {!compact && !mine && (
              <div className="author">
                {m.bot ? (
                  <b>{label}</b>
                ) : (
                  <button type="button" className="show-author" onClick={showProfile}>
                    <b>{person?.name || label}</b>
                  </button>
                )}
                {m.bot && <em>Agent</em>}
                {m.platform && m.platform !== 'web' && <em>{platformLabel(m.platform)}</em>}
                {m.sample && <em>Sample</em>}
                <time dateTime={date.toISOString()}>{sentAt}</time>
                {m.url && safeUrl(m.url) && (
                  <a
                    className="row"
                    href={safeUrl(m.url)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open original message"
                  >
                    <ExternalLink />
                  </a>
                )}
              </div>
            )}
            {m.quote && <Quote post={m.quote} jump={jump} />}
            {m.media?.map((f, i) =>
              f.voice ? (
                <VoicePlayer file={f} key={i} />
              ) : (
                <a
                  key={i}
                  href={safeUrl(f.url) || undefined}
                  download={f.name}
                  className="file-chip"
                  aria-label={f.url ? 'Download ' + f.name : f.name}
                >
                  <FileLabel file={f} />
                  {f.url && <Download size={15} />}
                </a>
              ),
            )}
            {m.text && (
              <p>
                <Rich text={m.text} variant={room.avatar} sources={m.sources} />
              </p>
            )}
            {memoryPreview && m.bot && m.memory?.sources?.length > 0 && (
              <button
                className="memory-receipt"
                onClick={() => open('memory', { answer: m.id, private: direct })}
              >
                <Network />
                {m.memory.sources.length} {m.memory.sources.length === 1 ? 'source' : 'sources'} · View memory
                <ChevronRight />
              </button>
            )}
            {direct && m.bot && m.text && !action && !m.pick && (
              <ReadAnswer text={m.text} variant={room.avatar} />
            )}
            {direct && m.actionId && <ActionCard card={action} act={act} open={open} busy={busy} />}
            {direct && m.pick && <AccountChoice pick={m.pick} act={act} busy={busy} />}
            {mine && (
              <div className="message-status">
                <time aria-label={'Sent ' + sentAt} dateTime={date.toISOString()}>
                  {sentAt}
                </time>
              </div>
            )}
          </div>
          {!direct && (
            <button
              className="reply-button"
              onClick={() => reply(m)}
              aria-label={'Reply to ' + label}
              title="Reply"
            >
              <Reply />
            </button>
          )}
        </div>
        {cards?.get(m.id)}
      </React.Fragment>
    )
  })
}

const symbols = [
  '😊',
  '😂',
  '😍',
  '🥳',
  '😎',
  '🫡',
  '🤝',
  '👏',
  '👍',
  '🙌',
  '💪',
  '🫶',
  '❤️',
  '🔥',
  '✨',
  '🚀',
  '🎯',
  '🎉',
  '✅',
  '👀',
  '📅',
  '🍕',
  '🍔',
  '☕',
]
export function EmojiButton({ composer, text, setText }) {
  const [shown, show] = useState(false)
  const holder = useRef()
  useEffect(() => {
    if (!shown) return
    function outside(e) {
      if (!holder.current?.contains(e.target)) show(false)
    }
    function escape(e) {
      if (e.key === 'Escape') {
        show(false)
        composer.current.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [shown])
  function insert(symbol) {
    const node = composer.current
    const start = node.selectionStart
    setText(text.slice(0, start) + symbol + text.slice(node.selectionEnd))
    show(false)
    node.focus()
    requestAnimationFrame(() => node.setSelectionRange(start + symbol.length, start + symbol.length))
  }
  return (
    <div ref={holder} className="emoji-box">
      <button
        type="button"
        className="icon"
        aria-label="Add emoji"
        aria-expanded={shown}
        onClick={() => show(!shown)}
      >
        <Smile />
      </button>
      {shown && (
        <div className="emojis" role="group" aria-label="Emoji">
          {symbols.map((s) => (
            <button type="button" key={s} onClick={() => insert(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
