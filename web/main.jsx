import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Camera,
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
  FlaskConical,
  Globe,
  KeyRound,
  LayoutGrid,
  Link2,
  ListChecks,
  LockKeyhole,
  LogOut,
  Menu,
  MessagesSquare,
  Monitor,
  Network,
  PanelRight,
  Phone,
  Paperclip,
  Plus,
  Send,
  Users,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import { Bot, Portrait, RoomIcon, agentPalette } from './avatars'
import { Groups, WhatsAppGuide, LinqGuide, platformLabel } from './Groups'
import { Thread, Quote, EmojiButton } from './Thread'
import { Voice } from './Voice'
import { VoiceRecorder } from './VoiceNote'
import { GroupCall } from './GroupCall'
import { Attached, acceptFiles, encodeFiles, validateFiles } from './Attachments'
import './conversation.css'
import { Consensus } from './Consensus'
import { TaskReview } from './TaskReview'
import { Profile, Member } from './Profile'
import { PhotoEditor } from './PhotoEditor'
import { Apps } from './Apps'
import { Auth } from './Auth'
import { Computer } from './Computer'
import './styles.css'
import './groups.css'
import { ActionCenter, ActionCard, Compose } from './Actions'
import './actions.css'
import { Brand, Icon, Modal, ThemeToggle } from './ui'
import { Meetups } from './meetups'
import { MobileHome, CreateItem, RoomHeader, QuickActions, PlanFacts } from './mobile'
import '@fontsource-variable/dm-sans'
import './mobile.css'
import './meetups.css'

const MemoryMap = React.lazy(() => import('./memory').then((module) => ({ default: module.MemoryMap })))

const tabID = crypto.randomUUID()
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
  if (previousTag && res.status === 304) return null
  const data = await res.json()
  if (!body) data.tag = res.headers.get('etag')
  if (!res.ok || data.error)
    throw Object.assign(new Error(data.error || 'Could not complete the request.'), { status: res.status })
  if (['login', 'signup', 'logout', 'preview'].includes(path) && typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('rally-session')
    channel.postMessage(tabID)
    channel.close()
  }
  return data
}
const joinCode = () => new URLSearchParams(location.hash.slice(1)).get('join') || ''
const roomUrl = (id) => (id ? '?room=' + encodeURIComponent(id) : location.pathname)
const sampleUrl = 'https://menu.rally.example/ember'
function safeUrl(url) {
  if (url === sampleUrl) return '/sample'
  return /^https?:\/\//i.test(url) || /^\/(?![\\/])/.test(url) ? url : null
}
function Mention({ variant }) {
  return (
    <mark className="rally-mention" aria-label="@Rally" title="@Rally">
      <Bot variant={variant} size={22} />
      <span className="mention-name">@Rally</span>
    </mark>
  )
}
function Rich({ text = '', variant, sources }) {
  return String(text)
    .split(/(https?:\/\/[^\s<>]+|@rally\b|\*\*[^*]+\*\*)/gi)
    .map((part, i) => {
      if (/^https?:/i.test(part)) {
        const source = sources?.find((f) => part.startsWith(f.url))
        if (source && safeUrl(source.url))
          return (
            <React.Fragment key={i}>
              <a
                className="source-link"
                href={source.url}
                target="_blank"
                rel="noreferrer"
                title={source.title}
              >
                <Globe />
                {new URL(source.url).hostname.replace(/^www\./, '')}
              </a>
              {part.slice(source.url.length)}
            </React.Fragment>
          )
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
      if (/^(?:\*\*)?@rally(?:\*\*)?$/i.test(part)) return <Mention key={i} variant={variant} />
      if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
      return part
    })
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
function Plan({ plan, act, jump, busy, focusAction, mobile }) {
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
      {p.status === 'approved' && (
        <div className="row buttons">
          <button
            className="outline"
            type="button"
            disabled={busy}
            onClick={async () => {
              const saved = await act('action', {
                op: 'prepare',
                kind: 'googlecalendar',
                planId: p.id,
                nonce: crypto.randomUUID(),
              })
              if (saved) focusAction(saved.id)
            }}
          >
            <CalendarDays />
            Save to calendar
          </button>
          <button
            className="outline"
            type="button"
            disabled={busy}
            onClick={async () => {
              const saved = await act('action', {
                op: 'prepare',
                kind: 'gmail',
                planId: p.id,
                nonce: crypto.randomUUID(),
              })
              if (saved) focusAction(saved.id)
            }}
          >
            <Send />
            Draft email privately
          </button>
        </div>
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

const blankDraft = { text: '', tagged: false, replyTo: null, files: [] }

function Chat({
  room: r,
  data,
  act,
  busy,
  pending,
  open,
  direct,
  setDirect,
  jump,
  focusAction,
  offerOpenAI,
  startPrivateCall,
  callOpen,
  closeCall,
  drafts,
  setDrafts,
  mobile,
  memoryPreview,
}) {
  const { text, tagged, replyTo, files } = drafts[direct]
  function updateDraft(patch) {
    setDrafts((current) => ({
      ...current,
      [direct]: { ...current[direct], ...patch },
    }))
  }
  const setText = (text) => updateDraft({ text })
  const [recording, setRecording] = useState(false)
  const [fileError, setFileError] = useState(''),
    [dragging, setDragging] = useState(false)
  const fileInput = useRef(),
    preparing = useRef(false)
  function attach(incoming) {
    if (busy || preparing.current || !incoming.length) return
    const next = [...files, ...incoming]
    const problem = validateFiles(next)
    setFileError(problem || '')
    if (!problem) updateDraft({ files: next })
  }
  const [above, setAbove] = useState(false)
  const list = useRef(),
    composer = useRef(),
    pin = useRef(!mobile || !!(direct ? r.private.length : r.messages.length))
  const messages = direct ? r.private : r.messages,
    last = messages.at(-1),
    p = r.plan
  const [outside, setOutside] = useState(false)
  useEffect(() => {
    const node = list.current.querySelector('#proposal')
    if (!node || !mobile) return
    const observer = new IntersectionObserver(([entry]) => setOutside(!entry.isIntersecting), {
      root: list.current,
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [p?.id, mobile])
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
  function edit(str) {
    const tag = !direct && !tagged && /^@rally(?=\s|[?!,.:])\s*/i.exec(str)
    if (tag) updateDraft({ tagged: true, text: str.slice(tag[0].length) })
    else setText(str)
  }
  function draft(str) {
    updateDraft({ tagged: !direct, text: direct ? str : str.replace(/^@rally\s*/i, '') })
    composer.current?.focus()
  }
  useLayoutEffect(() => {
    const el = composer.current
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [text, tagged])
  const retry = useRef(null)
  async function send() {
    const body = ((tagged ? '@Rally ' : '') + text).trim()
    if ((!body && !files.length) || busy || preparing.current) return
    pin.current = true
    preparing.current = true
    try {
      if (
        retry.current?.text !== body ||
        retry.current?.replyTo !== replyTo?.id ||
        retry.current?.files !== files
      )
        retry.current = {
          text: body,
          private: direct,
          nonce: crypto.randomUUID(),
          replyTo: replyTo?.id,
          files,
        }
      const result = await act('send', {
        ...retry.current,
        files: files.length ? await encodeFiles(files) : undefined,
      })
      if (result) {
        retry.current = null
        // A send may complete while the other audience is open. Clear only
        // the submitted draft and preserve edits made while waiting for Rally.
        setDrafts((current) => {
          const latest = current[direct]
          return {
            ...current,
            [direct]: {
              text: latest.text === text ? '' : latest.text,
              tagged: latest.tagged !== tagged && latest.tagged,
              replyTo: latest.replyTo === replyTo ? null : latest.replyTo,
              files: latest.files === files ? [] : latest.files,
            },
          }
        })
        setFileError('')
        if (!mobile) composer.current?.focus()
      }
    } catch (e) {
      setFileError(e.message)
    } finally {
      preparing.current = false
    }
  }
  // Keep the conversation readable when members move on to another topic.
  // Place each live card beside the answer that produced it. Older cards
  // outside the latest page remain reachable above the live window.
  const cards = new Map()
  function place(match, card) {
    const key = messages.findLast(match)?.id
    const entries = cards.get(key) || []
    entries.push(card)
    cards.set(key, entries)
  }
  if (!direct && p)
    place(
      (m) => m.bot && m.planId === p.id,
      <Plan
        mobile={mobile}
        focusAction={focusAction}
        key={p.id}
        plan={p}
        act={act}
        jump={jump}
        busy={busy}
      />,
    )
  if (!direct && r.consensus)
    place(
      (m) => m.bot && m.choiceOf === r.consensus.source.id,
      <Consensus key={r.consensus.id} value={r.consensus} room={r} act={act} busy={busy} jump={jump} />,
    )
  if (r.review?.private === direct)
    place(
      (m) => m.bot && r.review.request && m.reviewOf === r.review.request,
      <TaskReview key={r.review.id} value={r.review} act={act} busy={busy} jump={jump} />,
    )
  const freshGroup = !direct && messages.every((m) => m.sample)
  const sampleSprint = !direct && r.tasks.some((task) => task.source?.sample)
  const emptyDraft = !text && !files.length && !replyTo
  return (
    <div className={'conversation' + (direct ? ' direct' : '')}>
      {direct && (
        <div className="notice">
          <LockKeyhole />
          Only you and Rally can see this chat. Review any message before sharing it.
        </div>
      )}
      {callOpen && !direct && <GroupCall room={r} me={data.me} act={act} busy={busy} onClose={closeCall} />}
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
          onClick={() => document.getElementById('proposal')?.scrollIntoView({ block: 'center' })}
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
              <Bot variant={r.avatar} size={66} mood={pending ? 'thinking' : 'idle'} />
              <h1>Welcome to {r.name}</h1>
              <p>
                Chat with your group. Mention <Mention variant={r.avatar} /> to research a question, track
                decisions or plan together.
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
              <Bot variant={r.avatar} size={62} mood={pending ? 'thinking' : 'idle'} />
              <h1>Private with Rally</h1>
              <p>
                Ask about {r.name}, review files or check your connected apps. Your replies stay here until
                you choose to share.
              </p>
            </div>
          )}
          {cards.get(undefined)}
          <Thread
            memoryPreview={memoryPreview}
            cards={cards}
            list={list}
            pin={pin}
            request={request}
            act={act}
            busy={busy}
            open={open}
            messages={messages}
            room={r}
            me={data.me}
            direct={direct}
            jump={jump}
            Rich={Rich}
            safeUrl={safeUrl}
            reply={(m) => {
              updateDraft({ replyTo: m })
              composer.current.focus()
            }}
          />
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
            <div className="row muted thinking" role="status">
              <Bot variant={r.avatar} size={30} mood="thinking" />
              Rally is working…
            </div>
          )}
        </div>
      </div>
      <div className="composer-wrap">
        {above && (
          <button
            type="button"
            className="jump-latest"
            onClick={bottom}
            aria-label="Jump to latest message"
            title="Jump to latest message"
          >
            <ArrowDown size={18} />
          </button>
        )}
        <div className="compose-inner">
          {!direct && (tagged || freshGroup) && emptyDraft && (
            <div className="quick" aria-label="Group shortcuts">
              {sampleSprint && <button onClick={() => draft('Catch me up')}>Catch me up</button>}
              <button onClick={() => draft('Choose Format: Slides | Live build | Video')}>
                Private vote
              </button>
              {freshGroup ? (
                <button onClick={() => draft('Add task Share the project link')}>Add a task</button>
              ) : (
                <button onClick={() => draft('Extract action items')}>Extract tasks</button>
              )}
              {!sampleSprint && (
                <button onClick={() => draft('Find 30 minutes tomorrow')}>Find a time</button>
              )}
            </div>
          )}
          {direct && !messages.length && emptyDraft && (
            <div className="quick">
              {['What did I miss?', 'Summarize my connected apps', 'Tell everyone I can make 7'].map(
                (str) => (
                  <button key={str} onClick={() => draft(str)}>
                    {str}
                  </button>
                ),
              )}
            </div>
          )}
          {!direct && tagged && r.members.length === 1 && /^choose\b/i.test(text) && (
            <div className="quick">
              <button onClick={() => open('invite')}>
                <UserPlus /> Invite someone to vote with you
              </button>
            </div>
          )}
          {replyTo && <Quote post={replyTo} cancel={() => updateDraft({ replyTo: null })} jump={jump} />}
          <form
            className={'composer' + (dragging ? ' file-drag' : '')}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault()
                setDragging(true)
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              attach(e.dataTransfer.files)
            }}
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
          >
            <Attached
              files={files}
              busy={busy}
              direct={direct}
              remove={(idx) => {
                updateDraft({ files: files.filter((_, i) => idx !== i) })
                setFileError('')
              }}
            />
            {fileError && (
              <div role="alert" className="file-error">
                {fileError}
              </div>
            )}
            {direct ? (
              <span className="private-mark">
                <LockKeyhole />
              </span>
            ) : (
              <Icon
                label="Mention Rally"
                aria-pressed={tagged}
                onClick={() => {
                  updateDraft({ tagged: !tagged })
                  composer.current.focus()
                }}
              >
                <Bot variant={r.avatar} size={22} />
              </Icon>
            )}
            {tagged && (
              <button
                className="draft-mention"
                aria-label="Remove Rally mention"
                type="button"
                onClick={() => {
                  updateDraft({ tagged: false })
                  composer.current.focus()
                }}
              >
                <Bot variant={r.avatar} size={22} />
              </button>
            )}
            <textarea
              rows="1"
              enterKeyHint="send"
              ref={composer}
              value={text}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault()
                  attach(e.clipboardData.files)
                }
              }}
              onChange={(e) => edit(e.target.value)}
              aria-label={direct ? 'Private message' : 'Group message'}
              placeholder={direct ? 'Message Rally privately…' : tagged ? 'Ask Rally…' : 'Message or @Rally…'}
              onKeyDown={(e) => {
                if (
                  e.key === 'Backspace' &&
                  tagged &&
                  e.currentTarget.selectionStart === 0 &&
                  e.currentTarget.selectionEnd === 0 &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault()
                  updateDraft({ tagged: false })
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <EmojiButton composer={composer} text={text} setText={setText} />
            <Icon
              className="action-trigger"
              label={mobile ? 'Chat actions' : 'App actions'}
              onClick={() => (mobile ? open('quickActions', draft) : open('actions'))}
            >
              <Plus />
            </Icon>
            {!mobile && (
              <Icon label="Open my computer" className="computer-trigger" onClick={() => open('computer')}>
                <Monitor />
              </Icon>
            )}
            <input
              ref={fileInput}
              hidden
              aria-label="Upload files"
              type="file"
              accept={acceptFiles}
              multiple
              onChange={(e) => {
                attach(e.target.files)
                e.target.value = ''
              }}
            />
            <Icon
              label="Attach files"
              className="attach-trigger"
              disabled={busy}
              onClick={() => fileInput.current.click()}
            >
              <Paperclip />
            </Icon>
            {!callOpen && (recording || (!tagged && !text && !files.length && !replyTo)) && (
              <VoiceRecorder
                direct={direct}
                act={act}
                busy={busy}
                room={r}
                me={data.me}
                onRecording={setRecording}
              />
            )}
            {!callOpen && !recording && (
              <Voice
                me={data.me}
                direct={direct}
                offerOpenAI={offerOpenAI}
                onPrivate={startPrivateCall}
                room={r}
                act={act}
                composer={composer}
                setText={setText}
                busy={busy}
              />
            )}
            <button
              className="send"
              onPointerDown={(e) => e.preventDefault()}
              disabled={busy || (!tagged && !text.trim() && !files.length)}
              aria-label="Send message"
            >
              <ArrowUp aria-hidden="true" />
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
  const tasks = r.tasks.toSorted((a, b) => Number(a.done) - Number(b.done)),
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
        {data.demo && r.admin && (
          <button className="demo-link" onClick={() => open('demo')}>
            <FlaskConical /> Try a sample <ChevronRight />
          </button>
        )}
        <button className="rail-apps row" onClick={() => open('meetups')}>
          <Users /> Meetups <ChevronRight />
        </button>
        <button className="rail-apps row rail-computer" onClick={() => open('computer')}>
          <Monitor /> My computer <ChevronRight />
        </button>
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
                maxLength={300}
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
            <small>
              {r.admin
                ? r.whatsapp?.configured
                  ? 'Connect Telegram, Discord, WhatsApp or iMessage via Linq.'
                  : 'Connect Telegram, Discord or iMessage via Linq.'
                : 'No chats paired.'}
            </small>
          )}
          {r.channels.map((c) => (
            <div key={c.id} className="row spread channel">
              <div>
                <b>{c.title}</b>
                <small className="platform-name">{platformLabel(c.platform)}</small>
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

const titles = {
  quickActions: 'Chat actions',
  meetups: 'Meetups',
  memory: 'Memory map',
  schedule: 'New plan',
  addTask: 'Add task',
  rail: 'Group tools',
  leaveDemo: 'Sign out of the demo?',
  create: 'New group',
  join: 'Join a group',
  invite: 'Invite people',
  members: 'Group info',
  profile: 'Profile',
  profilePhoto: 'Profile photo',
  groupPhoto: 'Group photo',
  demo: 'Try a sample',
  pair: 'Pair a chat',
  unpair: 'Unpair chat',
  apps: 'Connected apps',
  computer: 'My computer',
  actions: 'App actions',
  compose: 'Prepare action',
  review: 'Review action',
  image: 'Browser snapshot',
  source: 'Message source',
}
function DialogContent(props) {
  const {
    modal,
    open,
    close,
    room: r,
    busy,
    act,
    setDirect,
    data,
    focusAction,
    mobile,
    memoryPreview,
  } = props
  const { kind, item } = modal,
    [code, setCode] = useState(''),
    [reusable, setReusable] = useState(false),
    [copied, setCopied] = useState(false)
  const [platform, setPlatform] = useState(kind === 'pair' && typeof item === 'string' ? item : 'telegram'),
    [result, setResult] = useState('')
  const copyRef = useRef()
  if (kind === 'memory' && memoryPreview)
    return (
      <React.Suspense fallback={<p role="status">Opening the sample map…</p>}>
        <MemoryMap {...props} data={{ ...data, groups: data.groups.filter((g) => g.memoryPreview) }} />
      </React.Suspense>
    )
  if (kind === 'meetups') return <Meetups {...props} />
  if (kind === 'quickActions') return <QuickActions {...props} draft={item} />
  if (kind === 'schedule' || kind === 'addTask') return <CreateItem {...props} kind={kind} />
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
  if (kind === 'profile') return <Profile item={item} data={data} busy={busy} act={act} open={open} />
  if (kind === 'profilePhoto' || kind === 'groupPhoto') {
    const group = kind === 'groupPhoto'
    const target = group ? r : data.me
    return (
      <PhotoEditor
        group={group}
        busy={busy}
        name={target.name}
        photo={target.photo}
        onClose={close}
        onSave={async (image) => {
          if (await act('photo', { scope: group ? 'group' : 'profile', image })) close()
        }}
      />
    )
  }
  const create = kind === 'create'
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
  if ((kind === 'invite' || kind === 'pair') && data.guest && (r.memoryPreview || r.meetups?.sample)) {
    return (
      <>
        <p>These sample conversations stay in your demo. Create a group to invite people or pair a chat.</p>
        <button className="primary full" onClick={() => open('create')}>
          <Plus />
          New group
        </button>
      </>
    )
  }
  if (kind === 'invite' || kind === 'pair') {
    const invite = kind === 'invite'
    const setupNeeded = !invite && !r[platform]?.configured
    const install =
      platform === 'discord' && r.discord?.client
        ? 'https://discord.com/oauth2/authorize?client_id=' +
          r.discord.client +
          '&scope=bot&permissions=68608'
        : platform === 'telegram' && r.telegram?.username
          ? 'https://t.me/' + r.telegram.username + '?startgroup=true'
          : null
    return (
      <>
        {invite && r.admin && !code && (
          <label>
            Link type
            <select
              value={reusable ? 'team' : 'single'}
              disabled={busy}
              onChange={(event) => setReusable(event.target.value === 'team')}
            >
              <option value="single">One person</option>
              <option value="team">Multiple people</option>
            </select>
          </label>
        )}
        <p className="muted">
          {invite
            ? reusable
              ? 'Anyone with the link can join ' +
                r.name +
                ' and read group history for as long as they remain a member. The link expires in 24 hours.'
              : 'This link admits one person to ' + r.name + ' and expires in 24 hours.'
            : 'Get everyone’s consent before pairing with ' +
              r.name +
              '. Members of both chats may see shared messages. Send the command only in the chat you intend to pair.'}
        </p>
        {!code ? (
          <>
            {!invite && (
              <label>
                Platform
                <select disabled={busy} value={platform} onChange={(e) => setPlatform(e.target.value)}>
                  <option value="telegram">Telegram</option>
                  <option value="discord">Discord</option>
                  {r.whatsapp?.configured && <option value="whatsapp">WhatsApp</option>}
                  <option value="linq">iMessage via Linq</option>
                </select>
              </label>
            )}
            {!invite && ['telegram', 'discord'].includes(platform) && (
              <div className="wa-guide">
                <strong>
                  {platformLabel(platform)} · {setupNeeded ? 'Server setup needed' : 'Pair this group'}
                </strong>
                {setupNeeded ? (
                  <p>
                    The Rally operator needs to connect a {platformLabel(platform)} bot once. Members never
                    need a token.
                  </p>
                ) : (
                  <p>
                    {install && (
                      <a href={install} target="_blank" rel="noreferrer">
                        Add Rally to {platformLabel(platform)} <ExternalLink size={14} />
                      </a>
                    )}{' '}
                    {platform === 'discord'
                      ? 'A server admin must post the code in the intended channel.'
                      : 'Make Rally a group admin, then have an admin post the code.'}{' '}
                    Pairing applies only to this chat.
                  </p>
                )}
              </div>
            )}
            {!invite && platform === 'whatsapp' && <WhatsAppGuide status={r.whatsapp} />}
            {!invite && platform === 'linq' && <LinqGuide status={r.linq} />}
            <button
              className="primary full"
              disabled={busy || setupNeeded}
              onClick={async () => {
                const res = await act(kind, invite ? { reusable } : { platform })
                if (res)
                  setCode(invite ? location.origin + '/#join=' + encodeURIComponent(res.code) : res.code)
              }}
            >
              {invite
                ? reusable && r.sharedInviteExpiry
                  ? 'Replace active team link'
                  : 'Generate invite link'
                : 'Generate pairing code'}
            </button>
          </>
        ) : (
          <>
            {!invite && (
              <p>
                Ask an authorized sender to post this command in the selected {platformLabel(platform)} group
                within ten minutes.
              </p>
            )}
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
        {invite && r.admin && r.sharedInviteExpiry && (
          <div className="wa-guide">
            <strong>Team link active</strong>
            <p>
              Anyone with the team link can join until {new Date(r.sharedInviteExpiry).toLocaleString()}.
              Revoking it keeps existing members in the group.
            </p>
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={async () => {
                if (await act('invite', { revoke: true })) {
                  if (reusable) setCode('')
                  setCopied(false)
                }
              }}
            >
              Revoke team link
            </button>
          </div>
        )}
      </>
    )
  }
  if (kind === 'members')
    return (
      <>
        <div className="room-info">
          <RoomIcon room={r} size={86} />
          <h2>{r.name}</h2>
          {r.admin && (
            <button className="link" onClick={() => open('groupPhoto')}>
              <Camera />
              Edit group photo
            </button>
          )}
        </div>
        <h3>
          {r.members.length} {r.members.length === 1 ? 'member' : 'members'}
        </h3>
        {r.members.map((m) => (
          <Member key={m.id} person={m} self={m.id === data.me.id} open={open} />
        ))}
        <button className="outline full" onClick={() => open('invite')}>
          <UserPlus />
          Invite people
        </button>
      </>
    )
  if (kind === 'actions') return <ActionCenter room={r} open={open} />
  if (kind === 'review')
    return (
      <ActionCard expanded card={r.actions.find((c) => c.id === item)} act={act} busy={busy} open={open} />
    )
  if (kind === 'compose')
    return (
      <Compose item={item} room={r} act={act} busy={busy} demo={data.demo} open={open} done={focusAction} />
    )
  if (kind === 'apps')
    return (
      <Apps
        initialSlug={typeof item === 'string' ? item : item?.kind}
        room={r}
        act={act}
        busy={busy}
        open={open}
        compose={(kind, accountId) =>
          open('compose', { ...(item?.kind === kind ? item : {}), kind, accountId })
        }
        askPrivately={(text, accountId) => {
          setDirect(true)
          close(true)
          void act('send', { text, accountId, private: true, nonce: crypto.randomUUID() })
        }}
      />
    )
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
  if (kind === 'computer') return <Computer room={r} act={act} sampleUrl={sampleUrl} />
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
        <h3>Private approvals</h3>
        <button
          className="step"
          disabled={busy}
          onClick={async () => {
            const saved = await act('action', { op: 'example', nonce: crypto.randomUUID() })
            if (saved) focusAction(saved.id)
          }}
        >
          <span>
            <Send />
          </span>
          Preview an email
          <ChevronRight />
        </button>
      </>
    )
}

function Workspace({ data, act, switchRoom, busy, error, clearError, mobile, goBack }) {
  const r = data.room
  const memoryPreview =
    data.preview && data.guest && (r ? r.memoryPreview : data.groups.some((g) => g.memoryPreview))
  const [detail, setDetail] = useState(() => new URLSearchParams(location.search).has('plan'))
  const planView = mobile && detail && !!r?.plan
  function showChat() {
    setDetail(false)
    if (detail) history.replaceState(history.state, '', roomUrl(r.id))
  }
  const [modal, setModal] = useState(() => {
    const params = new URLSearchParams(location.search)
    if (joinCode()) return { kind: 'join' }
    if (memoryPreview && params.has('memory')) return { kind: 'memory' }
    if (params.has('meetups')) return { kind: 'meetups' }
    return null
  })
  const [direct, setDirect] = useState(!!data.starter?.private)
  const [menu, setMenu] = useState(false),
    [rail, setRail] = useState(() => innerWidth > 1100)
  const [target, setTarget] = useState(null)
  const [pendingCall, setPendingCall] = useState(null)
  const [callRoom, setCallRoom] = useState(null)
  const callOpen = !!r && !direct && r.id === callRoom
  useEffect(() => {
    if (!callOpen) setCallRoom(null)
  }, [callOpen])
  // The workspace is keyed by account and room. Drafts never leave memory
  // and switching audiences cannot copy text, attachments or replies.
  const [drafts, setDrafts] = useState(() => ({
    true: blankDraft,
    false: blankDraft,
    ...(data.starter ? { [data.starter.private]: { ...blankDraft, ...data.starter } } : {}),
  }))
  useEffect(() => {
    if (pendingCall && direct) setPendingCall(null)
  }, [pendingCall, direct])
  const close = (discard = false) => {
    setModal(
      discard !== true && modal?.kind === 'apps' && modal.item?.resume
        ? { kind: 'compose', item: modal.item }
        : null,
    )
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
  function fromMemory(id, privateView, query) {
    if (!memoryPreview) return
    const draft = {
      private: privateView,
      text: query?.replace(/^@rally\s*/i, '') || '',
      tagged: !!query && !privateView,
      actor: data.me.id,
    }
    close()
    if (!r) return switchRoom(id, false, draft)
    if (r.id !== id) return
    showChat()
    setDirect(privateView)
    const saved = drafts[privateView]
    if (query && !saved.text && !saved.tagged && !saved.replyTo && !saved.files.length)
      setDrafts((current) => ({ ...current, [privateView]: { ...blankDraft, ...draft } }))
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
    if (!r.messages.find((m) => m.id === msg.id) && (direct || !document.getElementById('msg-' + msg.id))) {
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
    } else if (target.startsWith('action-')) open('review', target.slice(7))
    setTarget(null)
  }, [target])
  // Local agent activity belongs to exactly one account, room and chat.
  const localWork = busy?.agent && busy.actor === data.me.id && busy.room === r?.id && busy.private === direct
  const working = !!localWork || (!direct && r?.working === true)
  const props = {
    mobile,
    memoryPreview,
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
    setDirect(value) {
      showChat()
      setDirect(value)
    },
    drafts,
    setDrafts,
    callOpen,
    closeCall: () => setCallRoom(null),
    offerOpenAI: direct && !!r && pendingCall === r.id,
    startPrivateCall() {
      setPendingCall(r.id)
      setDirect(true)
    },
    focusAction(id) {
      showChat()
      setDirect(true)
      close()
      setTarget('action-' + id)
    },
    pending: working,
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
  return (
    <main
      className={
        mobile ? 'phone' : 'workspace' + (menu ? ' menu-open' : '') + (r && rail ? ' rail-open' : '')
      }
      data-bot={r?.avatar}
      style={agentPalette(r?.avatar)}
    >
      {!mobile && (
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
          <Groups
            data={data}
            working={working && !direct}
            select={(id) => {
              setDirect(false)
              setMenu(false)
              switchRoom(id)
            }}
          />
          {r && (
            <button onClick={() => open('meetups')}>
              <Users /> Meetups{r.meetups?.matches ? ' · Private match' : ''}
            </button>
          )}
          <button onClick={() => open('apps')}>
            <LayoutGrid />
            Apps
          </button>
          <div className="profile row">
            <button
              className="edit-photo"
              aria-label="Edit profile photo"
              title="Edit profile photo"
              onClick={() => open('profilePhoto')}
            >
              <Portrait name={data.me.name} size={40} photo={data.me.photo} />
              <span>
                <Camera />
              </span>
            </button>
            <button
              className="profile-link"
              aria-label="My profile"
              title="My profile"
              onClick={() => open('profile', { id: data.me.id })}
            >
              <span className="profile-info">
                <b>{data.me.name}</b>
                <small>@{data.me.username}</small>
              </span>
            </button>
            <Icon label="Sign out" disabled={!!busy} onClick={() => act('logout')}>
              <LogOut />
            </Icon>
          </div>
        </nav>
      )}
      {!mobile && menu && (
        <button className="shade left" aria-label="Close navigation" onClick={() => setMenu(false)} />
      )}
      <section className="center">
        {mobile ? (
          r && <RoomHeader {...props} startCall={() => setCallRoom(callOpen ? null : r.id)} />
        ) : (
          <header className="top">
            <Icon label="Open navigation" className="mobile" onClick={() => setMenu(true)}>
              <Menu />
            </Icon>
            {r ? (
              <>
                <button
                  className="heading"
                  title={r.name}
                  aria-label={'Group info for ' + r.name}
                  onClick={() => open('members')}
                >
                  <RoomIcon room={r} size={42} working={working} />
                  <span className="heading-copy">
                    <b>
                      {r.name}
                      <ChevronDown />
                    </b>
                    <small>
                      {r.members.length} {r.members.length === 1 ? 'member' : 'members'}
                    </small>
                  </span>
                </button>
                <div className={'tabs' + (direct ? ' private' : '')}>
                  <button aria-pressed={!direct} onClick={() => setDirect(false)}>
                    <MessagesSquare />
                    Group chat
                  </button>
                  <button aria-pressed={direct} onClick={() => setDirect(true)}>
                    <LockKeyhole />
                    Private agent chat
                    {r.actions.some((a) => ['draft', 'pending'].includes(a.status)) && (
                      <span className="action-dot" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <div className="row tools">
                  {!direct && (
                    <Icon
                      label={callOpen ? 'Close group call' : r.call ? 'Join group call' : 'Group call'}
                      className={'room-phone' + (r.call || callOpen ? ' in-call' : '')}
                      onClick={() => setCallRoom(callOpen ? null : r.id)}
                    >
                      <Phone />
                    </Icon>
                  )}
                  <ThemeToggle />
                  {data.demo && r.admin && (
                    <Icon label="Try a sample" onClick={() => open('demo')}>
                      <FlaskConical />
                    </Icon>
                  )}
                  <Icon className="invite-action" label="Invite people" onClick={() => open('invite')}>
                    <UserPlus />
                  </Icon>
                  <Icon label="Agent panel" aria-expanded={rail} onClick={() => setRail(!rail)}>
                    <Bot variant={r.avatar} size={26} mood={working ? 'thinking' : 'idle'} />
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
        )}
        {!modal && errorNode}
        {!r && mobile ? (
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
        ) : r ? (
          <Chat {...props} key={r.id + String(direct)} />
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
              {data.demo && !data.groups.length && (
                <button className="demo-link" disabled={!!busy} onClick={() => act('startSprint')}>
                  <FlaskConical /> Try a sample sprint <ChevronRight />
                </button>
              )}
            </div>
          </div>
        )}
      </section>
      {!mobile && r && rail && (
        <>
          <button className="shade right" aria-label="Hide agent panel" onClick={() => setRail(false)} />
          <Rail key={r.id} {...props} close={() => setRail(false)} />
        </>
      )}
      {modal && (
        <Modal key={modal.kind} title={titles[modal.kind]} close={close} plain={modal.kind === 'rail'}>
          {errorNode}
          {modal.kind === 'rail' ? <Rail {...props} /> : <DialogContent {...props} modal={modal} />}
        </Modal>
      )}
    </main>
  )
}

const phoneScreen = matchMedia('(max-width: 870px), (pointer:coarse) and (max-height: 540px)')
function App() {
  const [data, setData] = useState(null),
    [busy, setBusy] = useState(null),
    [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [small, setSmall] = useState(phoneScreen.matches)
  const mobile = small || !!data?.preview
  const initial = useRef(true)
  const latest = useRef(null)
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
      let payload = await request(path, undefined, latest.current?.path === path && latest.current.tag)
      if (ticket !== seq.current) return
      if (!payload) {
        setOffline(false)
        return
      }
      const params = new URLSearchParams(location.search)
      if (
        initial.current &&
        payload.preview &&
        !payload.me &&
        !joinCode() &&
        !next &&
        !['account', 'start', 'login'].some((key) => params.has(key))
      ) {
        initial.current = false
        try {
          await request('preview', {})
          payload = await request(path)
        } catch {
          // Local preview may be unavailable. Keep the real sign-in flow usable.
        }
      }
      initial.current = false
      if (ticket !== seq.current) return
      latest.current = { path, tag: payload.tag }
      if (session.current !== payload.me?.id) setError('')
      session.current = payload.me?.id
      current.current = payload.room?.id || ''
      if (current.current !== next) history.replaceState(null, '', roomUrl(current.current) + location.hash)
      if (
        starter &&
        next === payload.room?.id &&
        starter.actor === payload.me?.id &&
        payload.room.memoryPreview
      )
        payload.starter = starter
      setData(payload)
      setOffline(false)
    } catch (err) {
      if (ticket !== seq.current) return
      if ([401, 403].includes(err.status) && next) {
        session.current = ''
        current.current = ''
        latest.current = null
        setData(null)
        history.replaceState(null, '', location.pathname)
        return refresh('')
      }
      if (next && !current.current) {
        return refresh('')
      }
      if (next && current.current === next && !data) {
        current.current = ''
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
      if (session.current !== undefined && !document.hidden && !reading.current) refresh()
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
      if (!document.hidden) refresh()
    }
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('rally-session') : null
    if (channel)
      channel.onmessage = (event) => {
        if (event.data === tabID) return
        // Another tab signed in or out. Unmount every private surface before
        // attempting to restore any room from the new session.
        session.current = ''
        current.current = ''
        latest.current = null
        setData(null)
        setBusy(null)
        setError('')
        history.replaceState(null, '', location.pathname)
        void refresh('')
      }
    phoneScreen.addEventListener('change', resize)
    window.addEventListener('popstate', pop)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      channel?.close()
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
    const sprint = action === 'startSprint'
    if (sprint && (!data.demo || data.groups.length || current.current)) return
    if (!silent && writing.current) return
    if (!silent) {
      writing.current = true
      setBusy({
        actor: data.me.id,
        room: id,
        private: !!fields.private,
        agent: action === 'send' && (fields.private || /(?:^|\s)@rally(?=[\s,.!?:]|$)/i.test(fields.text)),
      })
      setError('')
    }
    const uid = data.me.id
    const toggling = action === 'task' && fields.id && typeof fields.done === 'boolean'
    function mark(done) {
      setData((prev) => {
        if (!prev || prev.me?.id !== uid) return prev
        const update = (group) =>
          group?.id !== id || !group.tasks
            ? group
            : { ...group, tasks: group.tasks.map((t) => (t.id === fields.id ? { ...t, done } : t)) }
        return { ...prev, room: update(prev.room), groups: prev.groups.map(update) }
      })
    }
    try {
      const result = sprint
        ? await request('create', { name: 'Sample sprint', actor: uid })
        : await request(action, { ...fields, actor: uid, room: id })
      if (uid !== session.current) return
      if (action === 'logout') {
        latest.current = null
        current.current = ''
        history.replaceState(null, '', data.preview ? '?account=1' : location.pathname)
        setData({ me: null, preview: data.preview })
      }
      if (sprint || action === 'create' || action === 'join') {
        if (!result.room) throw new Error('Could not open the group.')
        current.current = result.room
        history.replaceState(null, '', roomUrl(result.room))
      }
      if (sprint) {
        // Only seed the ID returned by this creation, even if a refresh or tab switch changes selection.
        try {
          await request('sample', { actor: uid, room: result.room, step: 'sprint' })
        } catch (err) {
          if (uid === session.current) setError(err.message)
        }
        if (uid !== session.current) return
      }
      if (toggling) {
        // Acknowledge only saved changes and release the composer immediately.
        mark(fields.done)
        latest.current = null
        void refresh()
      } else if (!silent) await refresh()
      return result
    } catch (err) {
      // Computer details and errors belong solely to the private viewer.
      if (action === 'computer' || action === 'terminal' || action === 'voice' || action === 'call') throw err
      if (uid === session.current) setError(err.message)
    } finally {
      if (!silent) {
        setBusy(null)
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
          preview={data.preview}
          request={request}
          theme={<ThemeToggle />}
          joinCode={joinCode}
          onSuccess={() => refresh()}
        />
      ) : (
        <Workspace
          mobile={mobile}
          goBack={goBack}
          key={data.me.id + '-' + data.room?.id}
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
