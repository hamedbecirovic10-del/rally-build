import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  LockKeyhole,
  MessageCircle,
  MessagesSquare,
  Network,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { MemoryGraph } from './memory-graph'
import { Bot } from './avatars'
import { Spin } from './ui'
import './memory.css'

const types = {
  decision: [BookOpen, 'Decision'],
  task: [CheckSquare, 'Task'],
  plan: [CalendarDays, 'Plan'],
  reference: [FileText, 'Attachment or link'],
  answer: [Sparkles, 'Rally reply'],
  question: [MessageCircle, 'Question'],
  message: [MessagesSquare, 'Message'],
}
const reasons = {
  saved: 'Saved item',
  recent: 'Recent context',
  linked: 'Linked topic',
  match: 'Direct match',
  followup: 'Prior reply',
  related: 'Related term',
}
const ferry = 'Where do we meet for the ferry?'
const format = (n) => n.toLocaleString('en')
const notes = (n) => format(n) + (n === 1 ? ' note' : ' notes')
const date = (n) => new Date(n).toLocaleDateString('en', { month: 'short', day: 'numeric' })
function ContextMeter({ trace, answer, privateView }) {
  const count = trace.sources.length
  return (
    <section className="memory-meter">
      <div>
        <Network />
        <b>{answer ? 'Context for this reply' : privateView ? 'Private recall preview' : 'Recall preview'}</b>
      </div>
      <div className="memory-score">
        <strong>
          {count} <span>of {notes(trace.count)}</span>
        </strong>
        <span>
          {format(trace.contextChars)} / {format(trace.limit)} chars
        </span>
      </div>
      <progress max={trace.limit} value={trace.contextChars} />
      <p>
        {answer
          ? 'Rally selected these notes for this reply.'
          : privateView
            ? 'Showing your private notes only. Private replies can also use group notes.'
            : 'Preview only. Nothing was posted.'}{' '}
        The bar shows how much of the chat history budget Rally used.
      </p>
    </section>
  )
}

function Note({ card, read }) {
  const [Symbol, type] = types[card.type] || types.message
  return (
    <button className="memory-note" onClick={() => read(card)}>
      <span className={'memory-glyph ' + card.type}>
        <Symbol />
      </span>
      <span className="memory-copy">
        <span className="memory-by">
          <b>{card.by}</b>
          {card.private && <LockKeyhole />}
          <small>
            {card.why ? reasons[card.why] : type} · {date(card.time)}
          </small>
        </span>
        <span className={'memory-excerpt' + (card.why ? ' selected' : '')}>{card.text}</span>
        {card.via && (
          <small>
            {card.why === 'related' ? 'Matched' : 'Linked by'} “{card.via}”
          </small>
        )}
      </span>
      <ChevronRight />
    </button>
  )
}
function Original({ note, goBack, find }) {
  const [Symbol, type] = types[note.type] || types.message
  return (
    <>
      <button className="memory-back" onClick={goBack}>
        <ArrowLeft /> Back to map
      </button>
      <div className="memory-original">
        <div className="memory-by">
          <span className={'memory-glyph ' + note.type}>
            <Symbol />
          </span>
          <b>{type}</b>
          <small>
            {note.private ? 'Private' : 'Group'}
            {note.sample ? ' · Sample' : ''}
          </small>
        </div>
        <blockquote>{note.text}</blockquote>
        <div className="memory-credit">
          {note.by} · {new Date(note.time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
        {/^https?:\/\//i.test(note.url) && (
          <a target="_blank" rel="noreferrer" href={note.url}>
            Original in {note.platform} <ArrowRight />
          </a>
        )}
      </div>
      {!!note.topics.length && (
        <>
          <h4>Explore related notes</h4>
          <div className="memory-tags">
            {note.topics.slice(0, 8).map((word) => (
              <button
                key={word}
                onClick={() => find(note.marked.includes(word) ? '#' + word : word, note.private)}
              >
                #{word}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
function Empty({ privateView }) {
  return (
    <div className="memory-empty">
      <Bot size={48} variant={privateView ? 1 : 0} />
      <h3>{privateView ? 'Your private map is empty' : 'No memories yet'}</h3>
      <p>
        {privateView
          ? 'In your private chat, try “Remember I’m bringing a spare camera.” Limits and account commands stay out of memory.'
          : 'Start a conversation or save a decision. Add a #topic or [[link]] to connect notes.'}
      </p>
    </div>
  )
}

export function MemoryMap({ data, room, act, modal, busy, drafts, fromMemory, open }) {
  const item = modal.item || {}
  const initialGroup =
    room?.id ||
    (data.guest &&
      (
        data.groups.find((g) => g.name === 'Island weekend') ||
        data.groups.find((g) => g.name === 'Summer trip')
      )?.id) ||
    data.groups[0]?.id ||
    ''
  const [id, setId] = useState(initialGroup)
  const [priv, setPriv] = useState(!!item.private)
  const [answer, setAnswer] = useState(item.answer)
  const [query, setQuery] = useState('')
  const [input, setInput] = useState('')
  const [offset, setOffset] = useState(0)
  const [topic, select] = useState('')
  const [payload, update] = useState(null)
  const [note, setNote] = useState()
  const [pending, wait] = useState(false)
  const [failure, setFailed] = useState(false)
  const [tick, retry] = useState(0)
  const [showMore, setShowMore] = useState(false)
  const serial = useRef(0)
  const panel = useRef()
  const group = data.groups.find((g) => g.id === id)
  const key = JSON.stringify([id, priv, answer, query, offset])
  const result = payload?.key === key ? payload.result : null
  const stamp = room ? (priv ? room.private : room.messages).at(-1)?.id : group?.preview?.time
  const top = () => panel.current?.closest('dialog')?.scrollTo(0, 0)
  useEffect(() => {
    if (!id) return
    const seq = ++serial.current
    setFailed(false)
    wait(true)
    act('memory', { private: priv, answer, query, offset }, true, id).then((result) => {
      if (seq !== serial.current) return
      if (result) update({ key, result })
      else setFailed(true)
      wait(false)
    })
    return () => {
      ++serial.current
    }
  }, [key, tick, stamp])
  useEffect(() => {
    top()
  }, [key, note])
  function find(value = '', privateScope = priv) {
    select('')
    setShowMore(false)
    setNote(null)
    setAnswer(null)
    setInput(value)
    setQuery(value.trim())
    setPriv(privateScope)
    setOffset(0)
    if (query === value.trim()) retry((n) => n + 1)
  }
  async function read(card) {
    const seq = ++serial.current
    wait(true)
    const privateScope = card.private ?? priv
    const response = await act('memory', { private: privateScope, source: card.id }, true, id)
    if (seq !== serial.current) return
    if (response) setNote({ ...response.source, private: privateScope })
    else setFailed(true)
    wait(false)
  }
  async function example() {
    const sample = await act('memoryDemo')
    if (sample) {
      setId(sample.room)
      find('', false)
    }
  }
  function page(number) {
    select('')
    setOffset(number)
  }
  const cards = result?.cards || []
  const visible = topic ? cards.filter((c) => c.topics.includes(topic)) : cards
  const isTrip = data.guest && ['Island weekend', 'Summer trip'].includes(group?.name)
  const demo = isTrip && !priv && cards.some((c) => c.sample && c.text.includes('blue clock'))
  const full = result?.stats.total || 0
  const saved = drafts[priv]
  const canDraft =
    query &&
    !saved?.text &&
    !saved?.files?.length &&
    !saved?.tagged &&
    !saved?.replyTo &&
    !answer &&
    query === input.trim()
  return (
    <div className="memory-panel" ref={panel}>
      {!id ? (
        <>
          <Empty />
          <button className="primary full" onClick={() => open('create')}>
            Create a group
          </button>
        </>
      ) : note ? (
        <Original note={note} find={find} goBack={() => setNote(null)} />
      ) : (
        <>
          {answer ? (
            <button className="memory-back" onClick={() => find()}>
              <ArrowLeft /> Explore {group?.name}
            </button>
          ) : (
            <>
              <div className="memory-filters">
                {room ? (
                  <strong>{group?.name}</strong>
                ) : (
                  <select
                    aria-label="Memory group"
                    value={id}
                    onChange={(ev) => {
                      setId(ev.target.value)
                      find('', false)
                    }}
                  >
                    {data.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="memory-switch" aria-label="Memory visibility">
                  <button aria-pressed={!priv} onClick={() => find('', false)}>
                    <MessagesSquare /> Group
                  </button>
                  <button aria-pressed={priv} onClick={() => find('', true)}>
                    <LockKeyhole /> Mine
                  </button>
                </div>
              </div>
              <form
                className="memory-search"
                onSubmit={(ev) => {
                  ev.preventDefault()
                  find(input)
                }}
              >
                <Search />
                <input
                  value={input}
                  onChange={(ev) => setInput(ev.target.value)}
                  aria-label="Search memory"
                  maxLength={300}
                  placeholder="Ask a question or find a topic"
                />
                {(input || query) && (
                  <button type="button" aria-label="Clear memory search" onClick={() => find()}>
                    <X />
                  </button>
                )}
                <button type="submit" disabled={!input.trim() || pending} aria-label="Preview recall">
                  <ArrowRight />
                </button>
              </form>
            </>
          )}
          {failure ? (
            <button className="outline full" onClick={() => retry((n) => n + 1)}>
              Reload memory
            </button>
          ) : !result ? (
            <div className="memory-pending">
              <Spin />
            </div>
          ) : (
            <>
              {result.trace && <ContextMeter trace={result.trace} answer={answer} privateView={priv} />}
              {!query && !answer && (
                <>
                  <div className="memory-stats">
                    <span>
                      <Database />
                      {notes(full)}
                    </span>
                    <span>{format(result.stats.chars)} characters</span>
                  </div>
                  {priv && (
                    <p className="memory-privacy">
                      <LockKeyhole />
                      Only your private messages and replies. Limits and account commands stay out.
                    </p>
                  )}
                </>
              )}
              {!!cards.length && (
                <MemoryGraph key={key} cards={cards} topic={topic} select={select} read={read} />
              )}
              {!cards.length && !query && !answer && <Empty privateView={priv} />}
              {demo && !query && !answer && !topic && (
                <button className="memory-try" onClick={() => find(ferry)}>
                  <Sparkles />
                  <span>{ferry}</span>
                  <ArrowRight />
                </button>
              )}
              {data.guest &&
                !room &&
                !query &&
                !answer &&
                !priv &&
                !demo &&
                offset === 0 &&
                !data.groups.some((g) => g.name === 'Island weekend') && (
                  <button className="memory-try" disabled={busy} onClick={example}>
                    <Sparkles />
                    <span>Add a sample trip with 44 notes</span>
                    <ArrowRight />
                  </button>
                )}
              {query &&
                result.trace &&
                !cards.some((c) => ['match', 'related', 'followup'].includes(c.why)) && (
                  <p className="memory-privacy">
                    No direct match. Rally can still use recent or saved context.
                  </p>
                )}
              {!!cards.length && (
                <>
                  <div className="memory-heading">
                    <h4>
                      {topic
                        ? '#' + topic
                        : query || answer
                          ? 'Selected sources'
                          : offset
                            ? 'Earlier notes'
                            : 'Recent notes'}{' '}
                      <small>{visible.length}</small>
                    </h4>
                    {topic ? (
                      <button onClick={() => select('')}>
                        Clear <X />
                      </button>
                    ) : canDraft || !room ? (
                      <button disabled={busy} onClick={() => fromMemory(id, priv, canDraft ? query : '')}>
                        {canDraft
                          ? priv
                            ? 'Draft privately'
                            : 'Draft in group'
                          : priv
                            ? 'Private chat'
                            : 'Open chat'}{' '}
                        <ChevronRight />
                      </button>
                    ) : null}
                  </div>
                  {topic && full > cards.length && !answer && !query && (
                    <button className="outline full" onClick={() => find('#' + topic)}>
                      Search all notes for #{topic}
                    </button>
                  )}
                  {visible.map((card) => (
                    <Note key={card.id} card={card} read={read} />
                  ))}
                </>
              )}
              {!cards.length && !answer && (canDraft || !room) && (
                <button
                  className="outline full"
                  disabled={busy}
                  onClick={() => fromMemory(id, priv, canDraft ? query : '')}
                >
                  {canDraft
                    ? priv
                      ? 'Draft privately'
                      : 'Draft in group'
                    : priv
                      ? 'Private chat'
                      : 'Open chat'}{' '}
                  <ChevronRight />
                </button>
              )}
              {result.more?.length > 0 && !topic && (
                <>
                  <button className="outline full" onClick={() => setShowMore(!showMore)}>
                    {showMore ? 'Hide' : 'Show'} other matches · {result.more.length}
                  </button>
                  {showMore && result.more.map((card) => <Note key={card.id} card={card} read={read} />)}
                </>
              )}
              {!query && !answer && (offset > 0 || offset + cards.length < full) && (
                <div className="memory-pager">
                  <button disabled={offset === 0} onClick={() => page(Math.max(0, offset - 48))}>
                    <ChevronLeft />
                    Newer
                  </button>
                  <span>
                    {offset + 1}–{offset + cards.length} / {full}
                  </span>
                  <button disabled={offset + cards.length >= full} onClick={() => page(offset + 48)}>
                    Older
                    <ChevronRight />
                  </button>
                </div>
              )}
              {!query && !answer && !!cards.length && (
                <p className="memory-privacy">
                  Tap a topic to see its notes or a dot to open the original. Search looks beyond this page.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
