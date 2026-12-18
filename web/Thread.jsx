import React, { useEffect, useRef, useState } from 'react'
import { ExternalLink, FileText, Reply, Smile, X } from 'lucide-react'
import { Bot, Portrait } from './avatars'
import { ActionCard, AccountChoice } from './Actions'
import { platformLabel } from './Groups'

export function Quote({ post, cancel, jump }) {
  return (
    <div className="reply-quote">
      <button type="button" className="reply-target" onClick={() => jump(post)} title="Jump to message">
        <b>{post.author}</b>
        <span>{post.text || 'Attachment'}</span>
      </button>
      {cancel && (
        <button type="button" className="icon" aria-label="Cancel reply" onClick={cancel}>
          <X />
        </button>
      )}
    </div>
  )
}

export function Thread({ messages, room, me, direct, reply, jump, Rich, safeUrl, act, busy, open }) {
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
                  <Portrait name={m.author} photo={person?.photo} size={33} />
                ))}
            </div>
          )}
          <div className="bubble" title={compact ? sentAt : undefined}>
            {!compact && !mine && (
              <div className="author">
                <b>{label}</b>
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
            {m.media?.map((f, i) => (
              <a
                key={i}
                href={safeUrl(f.url) || undefined}
                target="_blank"
                rel="noreferrer"
                className="row attachment"
              >
                <FileText />
                {f.name}
              </a>
            ))}
            {m.text && (
              <p>
                <Rich text={m.text} />
              </p>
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
