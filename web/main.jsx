import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowRight,
  ArrowUp,
  AtSign,
  BookOpen,
  Cable,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock3,
  Copy,
  ExternalLink,
  FileText,
  FlaskConical,
  Globe,
  KeyRound,
  LayoutGrid,
  Link2,
  ListChecks,
  LockKeyhole,
  LogOut,
  Menu,
  Network,
  MessagesSquare,
  PanelRight,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { Bot, Portrait } from './avatars'
import { Brand, Icon, Modal, Spin, ThemeToggle } from './ui'
import { GroupPhoto, ProfilePhoto } from './art'
import { MemoryMap } from './memory'
import { Meetups } from './meetups'
import { MobileHome, PhotoEditor, CreateItem, RoomHeader, QuickActions, PlanFacts } from './mobile'
import '@fontsource-variable/dm-sans'
import './styles.css'
import './mobile.css'
import './meetups.css'
import './memory.css'

async function request(path, body, previousTag) {
  const res = await fetch('/api/' + path, {
    cache: 'no-store',
    ...(previousTag && { headers: { 'If-None-Match': previousTag } }),
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  if (res.status === 304) return null
  const data = await res.json()
  if (!res.ok || data.error)
    throw Object.assign(new Error(data.error || 'Could not complete the request.'), { status: res.status })
  if (!body) data.tag = res.headers.get('etag')
  return data
}
const joinCode = () => new URLSearchParams(location.hash.slice(1)).get('join') || ''
const roomUrl = (id) => (id ? '?room=' + encodeURIComponent(id) : location.pathname)
const sampleUrl = 'https://menu.rally.example/ember'
function safeUrl(url) {
  if (url === sampleUrl) return '/sample'
  return /^https?:\/\//i.test(url) || /^\/(?![\\/])/.test(url) ? url : null
}
function Rich({ text = '' }) {
  return String(text)
    .split(/(https?:\/\/[^\s<>]+|@rally\b|\*\*[^*]+\*\*)/gi)
    .map((part, i) => {
      if (/^https?:/i.test(part)) {
        const url = part.replace(/[.,!?)]+$/, '')
        return (
          <React.Fragment key={i}>
            <a href={safeUrl(url)} target="_blank" rel="noreferrer">
              {url === sampleUrl ? 'Ember · Sample menu' : url}
            </a>
            {part.slice(url.length)}
          </React.Fragment>
        )
      }
      if (part.toLowerCase() === '@rally') return <mark key={i}>{part}</mark>
      if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
      return part
    })
}
function Auth({ onSuccess, preview, mobile }) {
  const [signup, setSignup] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await request(signup ? 'signup' : 'login', Object.fromEntries(new FormData(e.target)))
      await onSuccess()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className={'auth' + (mobile ? ' phone phone-auth' : '')}>
      <article>
        <Brand />
        <ThemeToggle />
        <form onSubmit={submit}>
          <div className={mobile ? 'spotlight auth-intro' : undefined}>
            {mobile && (
              <span className="sky-bot">
                <Bot size={55} />
              </span>
            )}
            <h1>{signup ? (mobile ? 'Join Rally' : 'Create your account') : 'Welcome back'}</h1>
            <p>
              {joinCode()
                ? 'Sign in or create an account to join your group.'
                : 'Plan together. Keep personal details private.'}
            </p>
          </div>
          {signup && (
            <label>
              Display name
              <input autoComplete="name" name="name" placeholder="Your name" required maxLength={48} />
            </label>
          )}
          <label>
            Email
            <input type="email" name="email" placeholder="you@example.com" autoComplete="email" required />
          </label>
          <label>
            Password
            <input
              type="password"
              name="password"
              placeholder={signup ? 'At least 8 characters' : 'Your password'}
              autoComplete={signup ? 'new-password' : 'current-password'}
              required
              maxLength={256}
              minLength={signup ? 8 : 1}
            />
          </label>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          <button className="primary full" disabled={busy}>
            {busy ? <Spin /> : signup ? 'Create account' : 'Sign in'}
            <ArrowRight />
          </button>
          {preview && !joinCode() && (
            <button
              type="button"
              className="outline full guest-start"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await request('preview', {})
                  await onSuccess()
                } catch (err) {
                  setError(err.message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Bot size={24} /> Start a fresh demo
            </button>
          )}
          <div className="switch">
            {signup ? 'Already have an account?' : 'New to Rally?'}{' '}
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => {
                setSignup(!signup)
                setError('')
              }}
            >
              {signup ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </form>
      </article>
      <aside aria-label="Example of a private request and its group result">
        <div className="scene">
          <div className="example private">
            <small>
              <LockKeyhole /> Private with Rally
            </small>
            <p>Keep dinner under €18 for me. Please keep that between us.</p>
          </div>
          <Bot size={84} mood="success" />
          <div className="example">
            <small>
              <Users /> In the group
            </small>
            <h2>Friday dinner</h2>
            <p>Ember works for everyone. Shall we meet there at 6?</p>
            <div className="avatar-stack">
              {['M', 'A', 'J'].map((name) => (
                <Portrait key={name} name={name} />
              ))}
            </div>
          </div>
        </div>
        <strong>One plan. Everyone considered.</strong>
        <p>Rally finds common ground without sharing private requests.</p>
      </aside>
    </main>
  )
}

function Source({ msg, jump }) {
  if (!msg) return null
  return (
    <button className="source" onClick={() => jump(msg)}>
      <span>
        <b>{msg.author}</b> {msg.text}
      </span>
      <ChevronRight />
    </button>
  )
}
function Plan({ plan, act, jump, busy, mobile }) {
  const p = plan,
    pending = p.status === 'pending',
    meeting = p.kind === 'meeting'
  const [show, setShow] = useState(false)
  const items = [
    p.date,
    p.start && p.start + (p.end ? ' – ' + p.end : ''),
    p.zone,
    p.duration && p.duration + ' min',
    p.party && p.party + (p.party === 1 ? ' person' : ' people'),
  ].filter(Boolean)
  return (
    <article className="plan" id="proposal">
      <div className="row spread">
        <span className={'badge ' + p.status}>
          {pending ? 'Awaiting approval' : p.status === 'stale' ? 'Outdated' : p.status}
        </span>
        <small>
          {p.sample ? 'Sample plan · ' : ''}
          {meeting ? 'No invite sent.' : 'Not booked.'}
        </small>
      </div>
      <h2>{p.title || 'Group proposal'}</h2>
      {mobile ? (
        <PlanFacts plan={p} />
      ) : (
        <div className="metadata">
          {items.map((item, i) => (
            <span key={i}>{item}</span>
          ))}
          {p.price != null && <strong>€{p.price} / person</strong>}
        </div>
      )}
      <div className="verification">
        {meeting ? (
          <>
            <CalendarDays />
            Based on stated limits and connected calendars
          </>
        ) : (
          <>
            <Globe />
            {p.verified
              ? p.sample
                ? 'Verified by Chrome'
                : 'Verified from public HTML'
              : 'Unable to verify the page'}
          </>
        )}
      </div>
      {(p.budget != null || p.leave) && (
        <div className="metadata">
          {p.budget != null && <span>Group budget €{p.budget}</span>}
          {p.leave && <span>Leave by {p.leave}</span>}
        </div>
      )}
      {p.reason && (
        <p>
          <Rich text={p.reason} />
        </p>
      )}
      {p.previous && !p.reason?.includes(p.previous) && (
        <p className="muted">Previous start time {p.previous}</p>
      )}
      {(p.evidence || p.sources?.length > 0) && (
        <>
          <button className="disclose" aria-expanded={show} onClick={() => setShow(!show)}>
            <BookOpen />
            Evidence &amp; sources{show ? <ChevronDown /> : <ChevronRight />}
          </button>
          {show && (
            <div className="details">
              {p.evidence && (
                <p>
                  <Rich text={p.evidence} />
                </p>
              )}
              {p.sources?.map((msg) => (
                <Source key={msg.id} msg={msg} jump={jump} />
              ))}
            </div>
          )}
        </>
      )}
      {((p.votes?.length || 0) > 0 || (pending && p.waiting?.length > 0)) && (
        <div className="votes">
          {p.votes?.map((v, i) => (
            <span key={i} className={v.yes ? 'yes' : 'no'}>
              {v.yes ? <Check /> : <X />}
              {v.name}
            </span>
          ))}
          {pending &&
            p.waiting?.map((name, i) => (
              <span key={i}>
                <Clock3 />
                {name}
              </span>
            ))}
        </div>
      )}
      {pending && p.canVote && (
        <>
          <div className="row buttons">
            <button className="primary" disabled={busy} onClick={() => act('vote', { id: p.id, yes: true })}>
              <Check />
              Approve plan
            </button>
            <button className="outline" disabled={busy} onClick={() => act('vote', { id: p.id, yes: false })}>
              Decline
            </button>
          </div>
          <small>Approval covers these details only. Changes require a new vote.</small>
        </>
      )}
      {mobile && (p.status === 'stale' || p.status === 'declined' || p.status === 'conflict') && (
        <button
          className="primary full replan"
          disabled={busy}
          onClick={() => act('send', { text: '@Rally replan', private: false, nonce: crypto.randomUUID() })}
        >
          <CalendarDays /> Ask Rally to replan
        </button>
      )}
      {p.sample && <small>Simulation only. No booking or invite will be sent.</small>}
    </article>
  )
}

function Chat({ room: r, data, act, busy, pending, open, direct, setDirect, jump, mobile, drafts }) {
  const [text, update] = useState(drafts.current[direct] || ''),
    [above, setAbove] = useState(false)
  function setText(value) {
    drafts.current[direct] = value
    update(value)
  }
  const list = useRef(),
    composer = useRef(),
    pin = useRef(!!(direct ? r.private.length : r.messages.length))
  const messages = direct ? r.private : r.messages,
    last = messages.at(-1),
    p = r.plan
  const proposal = !direct && p && (
    <Plan key={p.id} plan={p} act={act} jump={jump} busy={busy} mobile={mobile} />
  )
  // Keep the proposal next to the reply that produced it. Later messages
  // should still be visible above the keyboard on a short screen.
  const inline = mobile && proposal && messages.some((m) => m.planId === p.id)
  const [outside, setOutside] = useState(false)
  useEffect(() => {
    const node = list.current.querySelector('#proposal')
    if (!node || !mobile) return
    const observer = new IntersectionObserver(([entry]) => setOutside(!entry.isIntersecting), {
      root: list.current,
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [p?.id, mobile, !!inline])
  function bottom() {
    if (list.current) {
      list.current.scrollTop = list.current.scrollHeight
      pin.current = true
      setAbove(false)
    }
  }
  useLayoutEffect(() => {
    if (pin.current) bottom()
  }, [last?.id, p?.id, p?.status, r.share?.id, pending])
  useLayoutEffect(() => {
    const sizing = new ResizeObserver(() => {
      if (pin.current) bottom()
    })
    sizing.observe(list.current)
    sizing.observe(list.current.firstElementChild)
    return () => sizing.disconnect()
  }, [])
  function draft(str) {
    setText(str)
    composer.current?.focus()
  }
  useLayoutEffect(() => {
    const el = composer.current
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [text])
  const retry = useRef(null)
  async function send() {
    const body = text.trim()
    if (!body || busy) return
    pin.current = true
    if (retry.current?.text !== body)
      retry.current = { text: body, private: direct, nonce: crypto.randomUUID() }
    const result = await act('send', retry.current)
    if (result) retry.current = null
    if (result) {
      if (drafts.current[direct] === text) setText('')
      if (!mobile) composer.current?.focus()
    }
  }
  const starter = direct
    ? ['My max is €16. Keep this private.', "I'm unavailable before 18:30.", 'Tell everyone I can make 7']
    : ['@Rally plan dinner', '@Rally add task ', '@Rally remember ', '@Rally find 30 minutes tomorrow']
  return (
    <div className={'conversation' + (direct ? ' direct' : '')}>
      {direct && (
        <div className="notice">
          <LockKeyhole />
          Only you and Rally can see this chat. You can ask Rally to share with the group.
        </div>
      )}
      {((!direct && !!r.meetups?.active) || (direct && !!r.meetups?.matches)) && (
        <button className="mt-chat" onClick={() => open('meetups')}>
          {direct ? (
            <>
              <LockKeyhole />
              Private match
            </>
          ) : (
            <>
              <Users />
              {r.meetups.active} active {r.meetups.active === 1 ? 'meetup' : 'meetups'}
            </>
          )}{' '}
          <ChevronRight />
        </button>
      )}
      {!direct && p && (mobile ? outside : above) && (
        <button
          className="jump-plan"
          onClick={() => list.current.querySelector('#proposal')?.scrollIntoView({ block: 'center' })}
        >
          <CalendarDays />
          {p.title} · View plan
          <ChevronRight />
        </button>
      )}
      <div
        className="stream"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget
          pin.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
          setAbove(!pin.current)
        }}
      >
        <div className="messages">
          {!messages.length && !p?.id && !direct && (
            <div className="welcome">
              <Bot variant={r.avatar} size={66} />
              <h1>Welcome to {r.name}</h1>
              <p>
                Bring your group together here. Mention <mark>@Rally</mark> to turn a conversation into a
                plan.
              </p>
              <div className="row wrap">
                <button className="outline" onClick={() => open('invite')}>
                  <UserPlus />
                  Invite people
                </button>
                <button className="outline" onClick={() => setDirect(true)}>
                  <LockKeyhole />
                  Set a private preference
                </button>
                {r.admin && data.demo && (
                  <button className="outline" onClick={() => open('demo')}>
                    <FlaskConical />
                    Try a sample
                  </button>
                )}
              </div>
            </div>
          )}
          {direct && !messages.length && (
            <div className="welcome">
              <Bot variant={r.avatar} size={62} />
              <h1>Private with Rally</h1>
              <p>
                Tell Rally what works for you in {r.name}. The group can see a shared plan while your private
                limits stay here.
              </p>
            </div>
          )}
          {messages.map((m, i) => {
            const date = new Date(m.time),
              prev = messages[i - 1]
            const day = date.toDateString(),
              showDay = !prev || day !== new Date(prev.time).toDateString()
            return (
              <React.Fragment key={m.id}>
                {showDay && (
                  <div className="date">
                    {day === new Date().toDateString()
                      ? 'Today'
                      : date.toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                  </div>
                )}
                <div
                  className={
                    'message' + (m.actor === data.me.id ? ' mine' : '') + (m.bot ? ' agent-message' : '')
                  }
                  id={'msg-' + m.id}
                >
                  {m.bot ? (
                    <Bot size={34} variant={r.avatar} />
                  ) : (
                    <ProfilePhoto
                      person={r.members.find((person) => person.id === m.actor) || { name: m.author }}
                      size={34}
                    />
                  )}
                  <div className="bubble">
                    <div className="author">
                      <b>{m.bot ? 'Rally' : m.author}</b>
                      {m.bot && <em>Agent</em>}
                      {m.platform && m.platform !== 'web' && <em>{m.platform}</em>}
                      {m.sample && <em>Sample</em>}
                      <time dateTime={date.toISOString()}>
                        {date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                      </time>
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
                    <p>
                      <Rich text={m.text} />
                    </p>
                    {m.bot && m.memory?.sources?.length > 0 && (
                      <button
                        className="memory-receipt"
                        onClick={() => open('memory', { answer: m.id, private: direct })}
                      >
                        <Network />
                        {m.memory.sources.length} {m.memory.sources.length === 1 ? 'source' : 'sources'} ·
                        View memory
                        <ChevronRight />
                      </button>
                    )}
                    {m.media?.map((f, i) => (
                      <a
                        key={i}
                        href={safeUrl(f.url) || undefined}
                        target="_blank"
                        rel="noreferrer"
                        className="row"
                      >
                        <FileText />
                        {f.name}
                      </a>
                    ))}
                  </div>
                </div>
                {inline && m.planId === p.id && proposal}
              </React.Fragment>
            )
          })}
          {!inline && proposal}
          {direct && r.share && (
            <div key={r.share.id} className="plan">
              <small>Review before sharing with {r.name}</small>
              <p>{r.share.text}</p>
              <div className="row buttons">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => act('share', { id: r.share.id, yes: true })}
                >
                  <Send />
                  Share with group
                </button>
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() => act('share', { id: r.share.id, yes: false })}
                >
                  Keep private
                </button>
              </div>
            </div>
          )}
          {pending && (
            <div className="row muted thinking">
              <Bot variant={r.avatar} size={30} mood="thinking" />
              Rally is working…
            </div>
          )}
        </div>
      </div>
      <div className="composer-wrap">
        <div className="compose-inner">
          {!messages.length && (
            <div className="quick">
              {starter.map((str) => (
                <button key={str} onClick={() => draft(str)}>
                  {str}
                </button>
              ))}
            </div>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
          >
            {mobile && (
              <Icon label="Chat actions" onClick={() => open('actions', draft)}>
                <Plus />
              </Icon>
            )}
            {direct ? (
              <span className="private-mark">
                <LockKeyhole />
              </span>
            ) : (
              <Icon label="Mention Rally" onClick={() => draft(text ? text + ' @Rally ' : '@Rally ')}>
                <AtSign />
              </Icon>
            )}
            <textarea
              rows="1"
              ref={composer}
              value={text}
              maxLength={8000}
              enterKeyHint="send"
              onChange={(e) => setText(e.target.value)}
              aria-label={direct ? 'Private message' : 'Group message'}
              placeholder={direct ? 'Message Rally privately…' : 'Message or @Rally…'}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <button
              className="send"
              onPointerDown={(e) => e.preventDefault()}
              disabled={busy || !text.trim()}
              aria-label="Send message"
            >
              {pending ? <Spin /> : <ArrowUp />}
            </button>
          </form>
          <div className="caption">
            {direct
              ? 'Private chat · ' + r.name
              : r.channels.length
                ? 'Visible to your group · No automatic forwarding to paired chats'
                : 'Visible to your group'}
          </div>
        </div>
      </div>
    </div>
  )
}

function Rail({ room: r, data, act, busy, open, jump, close, pending }) {
  const [adding, setAdding] = useState(false),
    [task, setTask] = useState('')
  const tasks = r.tasks,
    done = tasks.filter((t) => t.done).length
  const mood = pending
    ? 'thinking'
    : r.plan?.status === 'approved'
      ? 'success'
      : r.plan?.canVote
        ? 'approval'
        : 'idle'
  return (
    <aside className="rail">
      <div className="agent row">
        <Bot variant={r.avatar} size={44} mood={mood} />
        <div>
          <h2>Rally</h2>
          <small>Group agent · {data.model}</small>
        </div>
        <Icon label="Close agent panel" onClick={close}>
          <X />
        </Icon>
      </div>
      <div className="rail-scroll">
        <button className="demo-link" onClick={() => open('memory', { private: false })}>
          <Network /> Memory map <ChevronRight />
        </button>
        {data.demo && r.admin && (
          <button className="demo-link" onClick={() => open('demo')}>
            <FlaskConical /> Try a sample <ChevronRight />
          </button>
        )}
        <section>
          <header>
            <h3>
              <ListChecks />
              Tasks{' '}
              {tasks.length > 0 && (
                <small>
                  {done}/{tasks.length}
                </small>
              )}
            </h3>
            <Icon label="Add task" onClick={() => setAdding(!adding)}>
              <Plus />
            </Icon>
          </header>
          {tasks.map((t) => (
            <div className="task" key={t.id}>
              <button
                role="checkbox"
                aria-checked={t.done}
                disabled={busy}
                onClick={() => act('task', { id: t.id, done: !t.done })}
              >
                {t.done ? <CheckCircle2 /> : <Circle />}
                <span>{t.text}</span>
              </button>
              {t.source && (
                <Icon label="View task source" onClick={() => jump(t.source)}>
                  <Link2 />
                </Icon>
              )}
            </div>
          ))}
          {adding ? (
            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault()
                if (task.trim() && (await act('task', { text: task.trim() }))) {
                  setAdding(false)
                  setTask('')
                }
              }}
            >
              <input
                autoFocus
                aria-label="Task"
                placeholder="Add a task…"
                value={task}
                onChange={(e) => setTask(e.target.value)}
              />
              <button className="icon" aria-label="Save task" disabled={!task.trim() || busy}>
                <ArrowUp />
              </button>
            </form>
          ) : (
            !tasks.length && (
              <button className="muted text-button" onClick={() => setAdding(true)}>
                Add your first task
              </button>
            )
          )}
        </section>
        <section>
          <header>
            <h3>
              <BookOpen />
              Group memory
            </h3>
          </header>
          {!r.decisions.length ? (
            <small>Decisions will appear here with a link to the conversation.</small>
          ) : (
            r.decisions.map((d) => (
              <div className="memory" key={d.id}>
                <p>{d.text}</p>
                <Source msg={d.source} jump={jump} />
              </div>
            ))
          )}
        </section>
        <section>
          <header>
            <h3>
              <Activity />
              Activity
            </h3>
          </header>
          {!r.activity.length ? (
            <small>Follow Rally’s work as it happens.</small>
          ) : (
            r.activity.map((a, i) => (
              <div className="event" key={i}>
                <div className="row spread">
                  <b>{a.title}</b>
                  <time>
                    {new Date(a.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                  </time>
                </div>
                {a.detail && (
                  <small>
                    <Rich text={a.detail} />
                  </small>
                )}
                {a.image?.startsWith('data:image/') && (
                  <button className="preview" onClick={() => open('image', a)}>
                    <img src={a.image} alt="View browser snapshot" />
                  </button>
                )}
              </div>
            ))
          )}
        </section>
        <section>
          <header>
            <h3>
              <Cable />
              Paired chats
            </h3>
            {r.admin && (
              <Icon label="Pair chat" onClick={() => open('pair')}>
                <Plus />
              </Icon>
            )}
          </header>
          {!r.channels.length && (
            <small>{r.admin ? 'Connect Telegram, Discord or WhatsApp.' : 'No chats paired.'}</small>
          )}
          {r.channels.map((c) => (
            <div key={c.id} className="row spread channel">
              <div>
                <b>{c.title}</b>
                <small>{c.platform}</small>
                {typeof c.history === 'string' && c.history && <small className="report">{c.history}</small>}
              </div>
              {r.admin && (
                <Icon label={'Unpair ' + c.title} onClick={() => open('unpair', c)}>
                  <Trash2 />
                </Icon>
              )}
            </div>
          ))}
        </section>
        <button className="rail-apps row" onClick={() => open('apps')}>
          <LayoutGrid />
          Connected apps
          <ChevronRight />
        </button>
      </div>
    </aside>
  )
}

function Apps({ act, room, busy }) {
  const [list, setList] = useState([]),
    [accounts, setAccounts] = useState([]),
    [configured, setConfigured] = useState(null)
  const [search, setSearch] = useState(''),
    [cursor, setCursor] = useState(null)
  const [loading, setLoading] = useState(false)
  const calendarReady = accounts.some(
    (a) =>
      String(a.slug).toLowerCase().replace(/[-_ ]/g, '') === 'googlecalendar' &&
      (!a.status || a.status.toLowerCase() === 'active'),
  )
  async function apps(action, options = {}) {
    const res = await act('apps', { action, ...options }, true)
    if (!res) return
    setConfigured(res.configured)
    if (res.accounts) setAccounts(res.accounts)
    if (res.items) {
      setList((old) => (options.cursor ? [...old, ...res.items] : res.items))
      setCursor(res.nextCursor)
    }
    if (res.redirect && /^https:\/\//.test(res.redirect)) location.assign(res.redirect)
    if (action === 'disconnect') await apps('connections')
  }
  async function catalog(next) {
    setLoading(true)
    await apps('catalog', { search, cursor: next })
    setLoading(false)
  }
  useEffect(() => {
    apps('connections')
    catalog()
  }, [])
  return (
    <>
      {room && (
        <div className="calendar-opt">
          <label className="row calendar">
            <input
              type="checkbox"
              checked={!!room.calendar}
              disabled={busy || (!calendarReady && !room.calendar)}
              onChange={(e) => act('calendar', { enabled: e.target.checked })}
            />
            Allow calendar access for this group
          </label>
          {!calendarReady && <small>Connect Google Calendar before enabling access.</small>}
        </div>
      )}
      {configured === false ? (
        <p className="muted">App connections haven’t been configured on this server.</p>
      ) : (
        <>
          {accounts.map((a) => (
            <div key={a.id} className="app-item row spread">
              <b>{a.name || a.slug}</b>
              <button
                className="outline"
                onClick={() => apps('disconnect', { accountId: a.id, slug: a.slug })}
              >
                Disconnect
              </button>
            </div>
          ))}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              catalog()
            }}
          >
            <input
              autoFocus
              aria-label="Search apps"
              placeholder="Find an app"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button className="outline" aria-label="Search" disabled={loading}>
              <Search />
            </button>
          </form>
          {list.map((a) => (
            <div className="app-item row spread" key={a.slug}>
              <span>{a.name}</span>
              <button
                className="outline"
                disabled={a.connectable === false}
                onClick={() => apps('connect', { slug: a.slug })}
              >
                {a.connectable === false ? 'Unavailable' : 'Connect'}
              </button>
            </div>
          ))}
          {loading ? (
            <Spin />
          ) : cursor ? (
            <button className="outline full" onClick={() => catalog(cursor)}>
              Load more
            </button>
          ) : (
            configured && list.length === 0 && <small>No results</small>
          )}
        </>
      )}
    </>
  )
}

const titles = {
  actions: 'Chat actions',
  meetups: 'Meetups',
  memory: 'Memory map',
  schedule: 'New plan',
  addTask: 'Add task',
  profile: 'Profile photo',
  groupPhoto: 'Group photo',
  rail: 'Group tools',
  leaveDemo: 'Sign out of the demo?',
  create: 'New group',
  join: 'Join a group',
  invite: 'Invite people',
  members: 'Group members',
  demo: 'Try a sample',
  pair: 'Pair a chat',
  unpair: 'Unpair chat',
  apps: 'Connected apps',
  image: 'Browser snapshot',
  source: 'Message source',
}
function DialogContent(props) {
  const { modal, open, close, room: r, busy, act, setDirect, mobile } = props
  const { kind, item } = modal,
    [code, setCode] = useState(''),
    [copied, setCopied] = useState(false)
  const [platform, setPlatform] = useState('telegram'),
    [result, setResult] = useState('')
  const copyRef = useRef()
  const create = kind === 'create'
  if (kind === 'memory') return <MemoryMap {...props} />
  if (kind === 'meetups') return <Meetups {...props} />
  if (kind === 'actions') return <QuickActions {...props} draft={item} />
  if (kind === 'schedule' || kind === 'addTask') return <CreateItem {...props} kind={kind} />
  if (kind === 'profile' || kind === 'groupPhoto') return <PhotoEditor {...props} kind={kind} />
  if (kind === 'leaveDemo')
    return (
      <>
        <p>
          You won’t be able to return to these demo groups. You can create an account, sign in, or start a
          fresh demo.
        </p>
        <button className="primary full" disabled={busy} onClick={() => act('logout')}>
          Sign out
        </button>
        <button className="outline full" onClick={close}>
          Stay in demo
        </button>
      </>
    )
  if (create || kind === 'join')
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const value = e.target.elements.value.value.trim()
          const res = await act(
            kind,
            create
              ? { name: value }
              : {
                  code: value.includes('#join=')
                    ? new URLSearchParams(value.split('#')[1]).get('join')
                    : value,
                },
          )
          if (res) close()
        }}
      >
        <label>
          {create ? 'Group name' : 'Invite code or link'}
          <input
            name="value"
            maxLength={create ? 60 : 300}
            required
            autoFocus
            defaultValue={create ? '' : joinCode()}
            placeholder={create ? 'Friday friends' : 'Paste your invite here'}
          />
        </label>
        <button className="primary full" disabled={busy}>
          {create ? 'Create group' : 'Join group'}
          <ArrowRight />
        </button>
        {mobile && create && (
          <button className="full outline" type="button" onClick={() => open('join')}>
            <KeyRound /> Join with invite
          </button>
        )}
      </form>
    )
  if (kind === 'invite' || kind === 'pair') {
    const invite = kind === 'invite'
    return (
      <>
        <p className="muted">
          {invite
            ? 'Invite someone to ' + r.name + '. This link works once and expires in 24 hours.'
            : 'Get everyone’s consent before pairing with ' +
              r.name +
              '. Members of both chats may see shared messages. Send the command only in the chat you intend to pair.'}
        </p>
        {!code ? (
          <>
            {!invite && (
              <label>
                Platform
                <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
                  <option value="telegram">Telegram</option>
                  <option value="discord">Discord</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
              </label>
            )}
            <button
              className="primary full"
              disabled={busy}
              onClick={async () => {
                const res = await act(kind, invite ? {} : { platform })
                if (res)
                  setCode(invite ? location.origin + '/#join=' + encodeURIComponent(res.code) : res.code)
              }}
            >
              {invite ? 'Generate invite link' : 'Generate pairing code'}
            </button>
          </>
        ) : (
          <>
            <div className="row">
              <input
                aria-label="Generated code"
                ref={copyRef}
                readOnly
                value={invite ? code : '/pair ' + code}
                onFocus={(e) => e.target.select()}
              />
              <button
                className="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(copyRef.current.value)
                    setCopied(true)
                  } catch {
                    copyRef.current.select()
                  }
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            {invite && props.data.preview && (
              <small>
                This private preview requires your Cloud access. To test another account, open the link in a
                separate browser profile with access.
              </small>
            )}
            {invite && !props.data.preview && navigator.share && (
              <button
                className="primary full"
                onClick={async () => {
                  try {
                    await navigator.share({ title: 'Join ' + r.name + ' on Rally', url: code })
                  } catch (err) {
                    if (err.name !== 'AbortError') copyRef.current?.select()
                  }
                }}
              >
                <Send /> Share invite
              </button>
            )}
          </>
        )}
      </>
    )
  }
  if (kind === 'members')
    return (
      <>
        <div className="row member-title">
          <GroupPhoto group={r} />
          <b>{r.name}</b>
          {r.admin && (
            <button className="outline" onClick={() => open('groupPhoto')}>
              Edit photo
            </button>
          )}
        </div>
        {r.members.map((m) => (
          <div className="row person" key={m.id}>
            <ProfilePhoto person={m} />
            {m.name}
          </div>
        ))}
        <button className="outline full" onClick={() => open('invite')}>
          <UserPlus />
          Invite people
        </button>
      </>
    )
  if (kind === 'apps') return <Apps room={r} act={act} busy={busy} />
  if (kind === 'unpair')
    return (
      <>
        <p>Stop syncing {item.title}?</p>
        <button
          className="primary full"
          disabled={busy}
          onClick={async () => {
            if (await act('unpair', { id: item.id })) close()
          }}
        >
          Unpair chat
        </button>
      </>
    )
  if (kind === 'image')
    return (
      <>
        <p>{item.title}</p>
        <img src={item.image} alt={item.title} />
      </>
    )
  if (kind === 'source')
    return (
      <>
        <b>{item.author}</b>
        <p>
          <Rich text={item.text} />
        </p>
        {item.url && safeUrl(item.url) && (
          <a href={safeUrl(item.url)} target="_blank" rel="noreferrer">
            Open original
          </a>
        )}
      </>
    )
  if (kind === 'demo')
    return (
      <>
        <p className="muted">Add sample messages to {r.name}. No bookings or calendar invites are sent.</p>
        <h3>Dinner plans</h3>
        {[
          ['link', 'Share a restaurant link'],
          ['budget', 'Add a group budget'],
          ['plan', 'Ask Rally to plan dinner'],
          ['later', 'Request a later time'],
          ['conflict', 'Introduce a conflict'],
          ['sprint', 'Start a hackathon checklist'],
        ].map(([key, title], i) => (
          <React.Fragment key={key}>
            {key === 'sprint' && <h3>Team projects</h3>}
            <button
              className="step"
              aria-label={title}
              disabled={busy}
              onClick={async () => {
                setDirect(false)
                const ok =
                  key === 'plan'
                    ? await act('send', {
                        text: '@Rally plan dinner',
                        private: false,
                        nonce: crypto.randomUUID(),
                      })
                    : await act('sample', { step: key })
                if (ok) {
                  setResult(key)
                  if (['plan', 'sprint', 'conflict', 'later'].includes(key)) close()
                }
              }}
            >
              <span>{result === key ? <Check /> : i + 1}</span>
              {title}
              <ChevronRight />
            </button>
          </React.Fragment>
        ))}
      </>
    )
}

function Workspace({ data, act, switchRoom, busy, error, clearError, mobile, goBack }) {
  const r = data.room
  const drafts = useRef(data.starter ? { [data.starter.private]: data.starter.text } : {})
  const [composerVersion, refreshComposer] = useState(0)
  const [detail, setDetail] = useState(() => new URLSearchParams(location.search).has('plan'))
  const planView = mobile && detail && !!r?.plan
  function showChat() {
    setDetail(false)
    if (detail) history.replaceState(history.state, '', roomUrl(r.id))
  }
  const [modal, setModal] = useState(
      joinCode()
        ? { kind: 'join' }
        : new URLSearchParams(location.search).has('memory')
          ? { kind: 'memory' }
          : new URLSearchParams(location.search).has('meetups')
            ? { kind: 'meetups' }
            : null,
    ),
    [direct, setDirect] = useState(!!data.starter?.private)
  const [menu, setMenu] = useState(false),
    [rail, setRail] = useState(() => innerWidth > 1100)
  const [target, setTarget] = useState(null)
  const close = () => {
    setModal(null)
    if (['meetups', 'memory'].includes(modal?.kind)) {
      const url = new URL(location.href)
      url.searchParams.delete(modal.kind)
      history.replaceState(history.state, '', url.pathname + url.search + url.hash)
    }
    clearError()
    if (joinCode()) history.replaceState(null, '', location.pathname + location.search)
  }
  function open(kind, item) {
    clearError()
    setMenu(false)
    if (innerWidth <= 1100) setRail(false)
    setModal({ kind, item })
  }
  // Send nothing from the map. Carry the question into the matching
  // composer in memory only, without overwriting an unfinished draft.
  function fromMemory(id, privateView, query) {
    const text = query && !privateView ? '@Rally ' + query.replace(/^@rally\s*/i, '') : query
    close()
    if (!r) return switchRoom(id, false, { private: privateView, text, actor: data.me.id })
    if (r.id !== id) return
    showChat()
    setDirect(privateView)
    if (text && !drafts.current[privateView]) {
      drafts.current[privateView] = text
      refreshComposer((version) => version + 1)
    }
  }
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1101px)')
    const wide = (e) => {
      setRail(e.matches)
      setMenu(false)
    }
    desktop.addEventListener('change', wide)
    function hash() {
      if (joinCode()) open('join')
    }
    function esc(e) {
      if (e.key === 'Escape' && !modal) {
        if (menu) setMenu(false)
        else if (innerWidth <= 1100) setRail(false)
      }
    }
    window.addEventListener('hashchange', hash)
    window.addEventListener('keydown', esc)
    return () => {
      desktop.removeEventListener('change', wide)
      window.removeEventListener('hashchange', hash)
      window.removeEventListener('keydown', esc)
    }
  }, [menu, modal])
  function jump(msg) {
    if (innerWidth <= 1100) setRail(false)
    if (!r.messages.find((m) => m.id === msg.id)) {
      open('source', msg)
      return
    }
    close()
    showChat()
    setDirect(false)
    setTarget(msg.id)
  }
  useEffect(() => {
    if (!target) return
    const node = document.getElementById('msg-' + target)
    if (node) {
      node.scrollIntoView({ block: 'center' })
      node.classList.add('flash')
      setTimeout(() => node.classList.remove('flash'), 1700)
    }
    setTarget(null)
  }, [target])
  const props = {
    mobile,
    drafts,
    fromMemory,
    switchRoom,
    goBack,
    planView,
    data,
    room: r,
    act,
    busy: !!busy,
    open,
    jump,
    direct,
    setDirect,
    pending: busy === 'send',
    close,
  }
  const errorNode = error && (
    <div role="alert" className="error row spread">
      {error}
      <Icon label="Dismiss error" onClick={clearError}>
        <X />
      </Icon>
    </div>
  )
  const dialog = modal && (
    <Modal key={modal.kind} title={titles[modal.kind]} close={close} plain={modal.kind === 'rail'}>
      {errorNode}
      {modal.kind === 'rail' ? <Rail {...props} /> : <DialogContent {...props} modal={modal} />}
    </Modal>
  )
  if (mobile)
    return (
      <main className="phone">
        {r && <RoomHeader {...props} />}
        {!modal && errorNode}
        {!r ? (
          <MobileHome {...props} />
        ) : planView ? (
          <div className="plan-page">
            <h1>Group plan</h1>
            <Plan {...props} key={r.plan.id} plan={r.plan} />
            <button className="outline full" onClick={() => open('meetups')}>
              <Users /> Meetups
            </button>
            <button className="outline full" onClick={showChat}>
              <MessagesSquare /> Open group chat
            </button>
            <button
              className="outline full"
              onClick={() => {
                showChat()
                setDirect(true)
              }}
            >
              <LockKeyhole /> Set a private preference
            </button>
          </div>
        ) : (
          <Chat {...props} key={String(direct) + composerVersion} />
        )}
        {dialog}
      </main>
    )
  return (
    <main className={'workspace' + (menu ? ' menu-open' : '') + (r && rail ? ' rail-open' : '')}>
      <nav className="sidebar">
        <div className="row spread">
          <Brand />
          <Icon className="mobile" label="Close navigation" onClick={() => setMenu(false)}>
            <X />
          </Icon>
        </div>
        <div className="nav-actions">
          <button onClick={() => open('create')}>
            <Plus />
            New group
          </button>
          <button onClick={() => open('join')}>
            <KeyRound />
            Join with invite
          </button>
        </div>
        <div className="group-label row spread">
          Groups <small>{data.groups.length}</small>
        </div>
        <div className="groups">
          {data.groups.map((g) => (
            <button
              key={g.id}
              aria-current={r?.id === g.id}
              onClick={() => {
                setDirect(false)
                setMenu(false)
                switchRoom(g.id)
              }}
            >
              {g.photo ? <GroupPhoto group={g} size={25} /> : <Bot variant={g.avatar} size={25} />}
              <span>{g.name}</span>
            </button>
          ))}
        </div>
        {r && (
          <button onClick={() => open('meetups')}>
            <Users />
            Meetups{r.meetups?.matches ? ' · Private match' : ''}
          </button>
        )}
        {r && (
          <button onClick={() => open('memory', { private: direct })}>
            <Network /> Memory map
          </button>
        )}
        <button onClick={() => open('apps')}>
          <LayoutGrid />
          Apps
        </button>
        <div className="profile row">
          <button className="icon" aria-label="Profile photo" onClick={() => open('profile')}>
            <ProfilePhoto person={data.me} size={35} />
          </button>
          <div>
            <b>{data.me.name}</b>
            <small>{data.me.email}</small>
          </div>
          <Icon label="Sign out" disabled={!!busy} onClick={() => act('logout')}>
            <LogOut />
          </Icon>
        </div>
      </nav>
      {menu && <button className="shade left" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <section className="center">
        <header className="top">
          <Icon label="Open navigation" className="mobile" onClick={() => setMenu(true)}>
            <Menu />
          </Icon>
          {r ? (
            <>
              <button className="heading" title={r.name} onClick={() => open('members')}>
                <span>
                  {r.name}
                  <ChevronDown />
                </span>
                <small>
                  {r.members.length} {r.members.length === 1 ? 'member' : 'members'}
                </small>
              </button>
              <div className={'tabs' + (direct ? ' private' : '')}>
                <button aria-pressed={!direct} onClick={() => setDirect(false)}>
                  <MessagesSquare />
                  Group chat
                </button>
                <button aria-pressed={direct} onClick={() => setDirect(true)}>
                  <LockKeyhole />
                  Private agent chat
                </button>
              </div>
              <div className="row tools">
                <ThemeToggle />
                {data.demo && r.admin && (
                  <Icon label="Try a sample" onClick={() => open('demo')}>
                    <FlaskConical />
                  </Icon>
                )}
                <Icon label="Invite people" onClick={() => open('invite')}>
                  <UserPlus />
                </Icon>
                <Icon label="Agent panel" aria-expanded={rail} onClick={() => setRail(!rail)}>
                  <Bot variant={r.avatar} size={26} />
                  <PanelRight />
                </Icon>
              </div>
            </>
          ) : (
            <>
              <span>My workspace</span>
              <ThemeToggle />
            </>
          )}
        </header>
        {!modal && errorNode}
        {r ? (
          <Chat {...props} key={r.id + String(direct) + composerVersion} />
        ) : (
          <div className="welcome no-room">
            <div className="row bots">
              <Bot size={42} variant={1} />
              <Bot size={60} mood="success" />
              <Bot size={42} variant={2} />
            </div>
            <h1>Welcome, {data.me.name}</h1>
            <p>Create a group to plan together, or join an existing one with an invite.</p>
            <div className="row wrap">
              <button className="primary" onClick={() => open('create')}>
                <Plus />
                New group
              </button>
              <button className="outline" onClick={() => open('join')}>
                Join with invite
              </button>
            </div>
          </div>
        )}
      </section>
      {r && rail && (
        <>
          <button className="shade right" aria-label="Hide agent panel" onClick={() => setRail(false)} />
          <Rail key={r.id} {...props} close={() => setRail(false)} />
        </>
      )}
      {dialog}
    </main>
  )
}

const phoneScreen = matchMedia('(max-width: 870px), (pointer:coarse) and (max-height: 540px)')
function App() {
  const [data, setData] = useState(null),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [small, setSmall] = useState(phoneScreen.matches)
  const mobile = small || !!data?.preview
  const initial = useRef(true)
  const lastTag = useRef(null)
  const current = useRef(new URLSearchParams(location.search).get('room') || ''),
    seq = useRef(0),
    session = useRef(''),
    writing = useRef(false),
    reading = useRef(false)
  async function refresh(next = current.current, starter) {
    const ticket = ++seq.current
    reading.current = true
    try {
      const path =
        'state' + (next ? '?room=' + encodeURIComponent(next) : phoneScreen.matches ? '?overview=1' : '')
      let payload = await request(path, undefined, lastTag.current)
      if (ticket !== seq.current) return
      if (!payload) {
        setOffline(false)
        return
      }
      if (
        initial.current &&
        payload.preview &&
        !payload.me &&
        !joinCode() &&
        !next &&
        !new URLSearchParams(location.search).has('account')
      ) {
        initial.current = false
        try {
          await request('preview', {})
          payload = await request(path)
        } catch {
          // A failed preview launch must still allow sign-in and a manual retry.
        }
      }
      initial.current = false
      if (ticket !== seq.current) return
      lastTag.current = payload.tag
      if (session.current !== payload.me?.id) setError('')
      session.current = payload.me?.id
      current.current = payload.room?.id || ''
      if (current.current !== next) history.replaceState(null, '', roomUrl(current.current) + location.hash)
      if (starter && next === payload.room?.id && starter.actor === payload.me?.id) payload.starter = starter
      setData(payload)
      setOffline(false)
    } catch (err) {
      if (ticket !== seq.current) return
      if (next && err.status === 403) {
        current.current = ''
        history.replaceState(null, '', location.pathname + location.hash)
        return refresh('')
      }
      setOffline(true)
    } finally {
      if (ticket === seq.current) reading.current = false
    }
  }
  useEffect(() => {
    refresh()
    const timer = setInterval(() => {
      if (!document.hidden && !reading.current) refresh()
    }, 1500)
    const pop = () => {
      current.current = new URLSearchParams(location.search).get('room') || ''
      refresh()
    }
    const resize = () => {
      setSmall(phoneScreen.matches)
      if (!current.current) refresh()
    }
    const visible = () => {
      if (!document.hidden && !reading.current) refresh()
    }
    phoneScreen.addEventListener('change', resize)
    window.addEventListener('popstate', pop)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      phoneScreen.removeEventListener('change', resize)
      window.removeEventListener('popstate', pop)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  // iOS positions the keyboard over the layout viewport. Keep the composer
  // and dialog actions within the visible area without interfering with zoom.
  useLayoutEffect(() => {
    const view = window.visualViewport
    if (!view || !mobile) return
    const root = document.documentElement
    const fit = () => {
      if (view.scale !== 1) return
      root.style.setProperty('--visible-height', view.height + 'px')
      root.style.setProperty('--visible-top', view.offsetTop + 'px')
    }
    fit()
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
      root.style.removeProperty('--visible-height')
      root.style.removeProperty('--visible-top')
    }
  }, [mobile])
  async function act(action, fields = {}, silent = false, id = data.room?.id) {
    if (!silent && writing.current) return
    if (!silent) {
      writing.current = true
      setBusy(action)
      setError('')
    }
    const uid = data.me.id
    try {
      const result = await request(action, { ...fields, actor: uid, room: id })
      if (uid !== session.current) return
      if (action === 'logout') {
        current.current = ''
        history.replaceState(null, '', data.preview ? '?account=1' : location.pathname)
        setData({ me: null, preview: data.preview })
      }
      if (action === 'create' || action === 'join') {
        current.current = result.room
        history.replaceState(null, '', roomUrl(result.room))
      }
      if (!silent) await refresh()
      return result
    } catch (err) {
      if (uid === session.current) setError(err.message)
    } finally {
      if (!silent) {
        setBusy('')
        writing.current = false
      }
    }
  }
  function switchRoom(id, plan = false, starter) {
    if (id === current.current) return
    history.pushState({ fromHome: mobile && !data.room }, '', roomUrl(id) + (plan ? '&plan=1' : ''))
    current.current = id
    refresh(id, starter)
  }
  function goBack() {
    if (history.state?.fromHome) return history.back()
    history.replaceState(null, '', location.pathname)
    current.current = ''
    refresh()
  }
  return (
    <>
      {offline && (
        <div className="offline" role="status">
          Reconnecting…
        </div>
      )}
      {!data ? (
        <div className="loading">
          <Bot size={64} mood="thinking" />
        </div>
      ) : !data.me ? (
        <Auth
          mobile={mobile}
          preview={data.preview}
          onSuccess={() => {
            history.replaceState(null, '', location.pathname + location.hash)
            return refresh()
          }}
        />
      ) : (
        <Workspace
          key={data.me.id + '-' + data.room?.id}
          mobile={mobile}
          goBack={goBack}
          data={data}
          busy={busy}
          act={act}
          error={error}
          clearError={() => setError('')}
          switchRoom={switchRoom}
        />
      )}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
