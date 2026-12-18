import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FlaskConical,
  Inbox,
  LoaderCircle,
  LockKeyhole,
  Pencil,
  Send,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react'
import AppLogo from './AppLogo'

const kinds = {
  googlecalendar: ['Google Calendar', 'Save to calendar', 'Save', 'Saved'],
  gmail: ['Gmail', 'Send email', 'Send', 'Sent'],
  outlook: ['Outlook', 'Send email', 'Send', 'Accepted by Outlook'],
  slack: ['Slack', 'Post message', 'Post', 'Posted'],
  github: ['GitHub', 'Open issue', 'Open issue', 'Issue opened'],
  todoist: ['Todoist', 'Create task', 'Create task', 'Task created'],
}
const simulated = 'rally-demo-preview'
const labels = {
  pending: 'Review required',
  draft: 'Incomplete draft',
  declined: 'Declined',
  simulated: 'Simulated',
  sending: 'Submitting…',
  expired: 'Expired',
  revoked: 'Disconnected',
  stale: 'Outdated',
  failed: 'Failed',
  uncertain: 'Check delivery',
}
const detail = {
  declined: 'You declined this action. Nothing was sent.',
  simulated: 'Demo complete. Nothing was sent or created.',
  revoked: 'This account was disconnected. Nothing was sent.',
  stale: 'The plan or server mode changed. Prepare a new draft.',
  expired: 'The 30-minute review window closed. Nothing was sent.',
  failed: 'The request failed. Check the account and its permissions before preparing another draft.',
  uncertain: 'Delivery could not be confirmed. Check the app before sending again. Rally will not retry.',
  sending: 'Waiting for the connected app. No need to resubmit.',
}
const pending = (a) => ['pending', 'draft'].includes(a.status)
const isMail = (k) => k === 'gmail' || k === 'outlook'
const mark = (k) => <AppLogo app={{ slug: k, name: kinds[k][0] }} />
const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const summary = (a) => a.fields.subject || a.fields.title || a.fields.body || kinds[a.kind][1]
const state = (a) => labels[a.status] || kinds[a.kind][3]
const display = (a) =>
  a.id === simulated
    ? 'Demo account'
    : a.label + (a.label.includes('…' + a.id.slice(-6)) ? '' : ' · …' + a.id.slice(-5))
export function ActionCard({ card, act, open, busy, expanded = false }) {
  const [unfold, setUnfold] = useState(false)
  const [working, setWorking] = useState('')
  if (!card) return <small>Earlier action · Private</small>
  const { kind, fields: f, id, revision, status } = card
  const [name, title, verb] = kinds[kind]
  const active = pending(card)
  const full = active || expanded || unfold
  async function decide(op) {
    if (working || busy) return
    setWorking(op)
    try {
      await act('action', { id, revision, op })
    } finally {
      setWorking('')
    }
  }
  const lines = [
    [
      isMail(kind) ? 'From' : 'Account',
      card.from
        ? card.from + (card.from === card.label ? '' : ' · ' + card.label)
        : card.label || 'Select an account',
    ],
    ['Date', f.date],
    ['Time', f.start ? f.start + '–' + f.end + ' · ' + f.zone : ''],
    ['Visibility', kind === 'googlecalendar' ? 'Private · No guests or invitations' : ''],
    ['To', f.to],
    ['Cc', f.cc],
    ['Bcc', f.bcc],
    ['Channel', f.channel],
    ['Repository', f.repository],
    ['Project', kind === 'todoist' ? 'Inbox' : ''],
  ]
  return (
    <article className={'action-card action-' + status} data-action={id} aria-label={name + ' ' + title}>
      <div className="action-head">
        {mark(kind)}
        <div>
          <b>{title}</b>
          <small>
            {name}
            {card.accountId && card.accountId !== simulated ? ' · …' + card.accountId.slice(-6) : ''}
          </small>
        </div>
        <span className="action-state">
          {active ? (
            <Clock3 />
          ) : status === 'sending' ? (
            <LoaderCircle className="spin" />
          ) : status === 'simulated' ? (
            <FlaskConical />
          ) : status === 'sent' ? (
            <Check />
          ) : status === 'declined' ? (
            <X />
          ) : (
            <TriangleAlert />
          )}
          {state(card)}
        </span>
      </div>
      {!active && !expanded && (
        <button className="action-fold" aria-expanded={full} onClick={() => setUnfold(!unfold)}>
          <span>{summary(card)}</span>
          {full ? <ChevronDown /> : <ChevronRight />}
        </button>
      )}
      {full && (
        <div className="action-preview">
          <dl>
            {lines.map(([label, value]) =>
              value ? (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
          {(f.subject || f.title) && <h3>{f.subject || f.title}</h3>}
          {f.body && <div className="action-copy">{f.body}</div>}
          {card.planId && (
            <small className="action-link">
              <ShieldCheck />
              Based on your group’s approved plan
            </small>
          )}
        </div>
      )}
      {active ? (
        <div className="action-foot">
          <div className="action-hint">
            {card.demo ? <FlaskConical /> : <LockKeyhole />}
            <small>
              {card.demo
                ? 'Demo only. No external action.'
                : status === 'draft'
                  ? 'Complete the details before approval.'
                  : 'Only you can approve these details.'}
            </small>
            <time title={new Date(card.expires).toLocaleString()}>Until {time(card.expires)}</time>
          </div>
          <div className="action-buttons">
            <button
              type="button"
              className="outline"
              disabled={busy || !!working}
              onClick={() => decide('decline')}
            >
              Decline
            </button>
            <button
              type="button"
              className={status === 'draft' ? 'primary' : 'outline'}
              disabled={busy || !!working}
              onClick={() => open('compose', { kind, accountId: card.accountId, card })}
            >
              <Pencil />
              {status === 'draft' ? 'Finish draft' : 'Edit'}
            </button>
            {status === 'pending' && (
              <button
                type="button"
                className="primary"
                disabled={busy || !!working}
                onClick={() => decide('approve')}
              >
                {working === 'approve' ? (
                  <LoaderCircle className="spin" />
                ) : card.demo ? (
                  <FlaskConical />
                ) : (
                  <Send />
                )}
                {card.demo ? 'Simulate ' : 'Approve & '}
                {verb.toLowerCase()}
              </button>
            )}
          </div>
        </div>
      ) : (
        <small className="action-result">
          {detail[status] ||
            (kind === 'outlook'
              ? 'Outlook accepted the request. Delivery is unconfirmed.'
              : 'Confirmed by ' + name + '.')}
          {card.finished && ' · ' + time(card.finished)}
          {card.receipt && full && ' · Receipt ' + card.receipt}
        </small>
      )}
    </article>
  )
}

export function ActionCenter({ room, open }) {
  const cards = [...room.actions].sort((a, b) => Number(pending(b)) - Number(pending(a)))
  return (
    <div className="actions-center">
      <small className="action-protection">
        <LockKeyhole />
        Private to you in {room.name}
      </small>
      <div className="action-launchers">
        {Object.entries(kinds)
          .filter(([k]) => k !== 'googlecalendar')
          .map(([kind, [name, title]]) => (
            <button type="button" key={kind} onClick={() => open('compose', { kind })}>
              {mark(kind)}
              <span>
                <b>{title}</b>
                <small>{name}</small>
              </span>
              <ChevronRight />
            </button>
          ))}
        <button type="button" onClick={() => open('apps')}>
          <span className="action-other">
            <Inbox />
          </span>
          <span>
            <b>Accounts</b>
            <small>Manage apps</small>
          </span>
          <ChevronRight />
        </button>
      </div>
      {cards.length > 0 && (
        <>
          <h3>Recent actions</h3>
          {cards.map((a) => (
            <button type="button" className="action-recent" key={a.id} onClick={() => open('review', a.id)}>
              {mark(a.kind)}
              <span>
                <b>{summary(a)}</b>
                <small>
                  {kinds[a.kind][0]} · {state(a)} · {time(a.created)}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </>
      )}
    </div>
  )
}

export function Compose({ item, room, act, busy, demo, open, done }) {
  const { kind, card } = item
  const [name, verb] = kinds[kind]
  const [options, setOptions] = useState(null)
  const [account, setAccount] = useState(item.accountId || '')
  const [fields, setFields] = useState(item.resume || card?.fields || {})
  const [copy, setCopy] = useState(!!(fields.cc || fields.bcc))
  const [failed, setFailed] = useState(false)
  const nonce = useRef(crypto.randomUUID())
  const latest = room.actions.find((a) => a.id === card?.id)
  const stale = card && (!latest || !pending(latest) || latest.revision !== card.revision)
  useEffect(() => {
    let unmounted = false
    act('apps', { action: 'connections' }, true).then((result) => {
      if (unmounted) return
      if (!result?.accounts) setFailed(true)
      const list = (result?.accounts || []).filter((a) => a.slug === kind)
      const chosen = list.find((a) => a.isDefault)?.id || (list.length === 1 ? list[0].id : '')
      if (demo) list.push({ id: simulated, label: 'Demo account' })
      setOptions(list)
      setAccount(
        item.accountId
          ? list.find((a) => a.id === item.accountId)?.id || ''
          : chosen || (list.length === 1 ? list[0].id : ''),
      )
    })
    return () => {
      unmounted = true
    }
  }, [kind, item.accountId])
  function field(key, label, placeholder, optional = false) {
    const Component = key === 'body' ? 'textarea' : 'input'
    return (
      <label className={'write-' + key}>
        <span>{label}</span>
        <Component
          rows={key === 'body' ? 6 : undefined}
          aria-label={label}
          autoComplete="off"
          spellCheck={['body', 'title', 'subject'].includes(key)}
          required={!optional}
          placeholder={placeholder}
          value={fields[key] || ''}
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
        />
      </label>
    )
  }
  async function submit(e) {
    e.preventDefault()
    if (busy || !account || stale) return
    const saved = await act('action', {
      op: card ? 'edit' : 'prepare',
      kind,
      fields,
      accountId: account,
      id: card?.id,
      revision: card?.revision,
      nonce: nonce.current,
    })
    if (saved) done(saved.id)
  }
  return (
    <form className="action-compose" onSubmit={submit}>
      <div className="compose-provider">
        {mark(kind)}
        <div>
          <b>{verb}</b>
          <small>
            {name} · {room.name}
          </small>
        </div>
        {demo && (
          <span>
            <FlaskConical />
            Demo
          </span>
        )}
      </div>
      {stale ? (
        <p role="alert">This draft changed. Reopen it to review the latest version.</p>
      ) : (
        <>
          <div className="write-fields">
            <label>
              <span>{isMail(kind) ? 'From' : 'Account'}</span>
              <select
                aria-label="Sending account"
                required
                disabled={!options?.length}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              >
                <option value="" disabled>
                  {!options
                    ? 'Checking accounts…'
                    : !options.length
                      ? 'No account connected'
                      : 'Choose an account'}
                </option>
                {options?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {display(a)}
                    {a.isDefault ? ' · Default' : ''}
                  </option>
                ))}
              </select>
            </label>
            {kind === 'googlecalendar' ? null : isMail(kind) ? (
              <>
                <div className="write-to-row">
                  {field('to', 'To', 'name@example.com')}
                  {!copy && (
                    <button type="button" onClick={() => setCopy(true)}>
                      Cc / Bcc
                    </button>
                  )}
                </div>
                {copy && (
                  <>
                    {field('cc', 'Cc', 'Copy recipients', true)}
                    {field('bcc', 'Bcc', 'Hidden recipients', true)}
                  </>
                )}
                {field('subject', 'Subject', 'Email subject')}
              </>
            ) : kind === 'slack' ? (
              field('channel', 'Channel', 'Slack channel ID, e.g. C01234567')
            ) : (
              <>
                {kind === 'github' && field('repository', 'Repository', 'owner/repository')}
                {field('title', 'Title', kind === 'github' ? 'Issue title' : 'Task name')}
              </>
            )}
          </div>
          {kind === 'googlecalendar' ? (
            <div className="action-preview">
              <h3>{fields.title}</h3>
              <div className="action-copy">
                {fields.date} · {fields.start}–{fields.end} · {fields.zone}
                <br />
                Private · No guests or invitations
              </div>
            </div>
          ) : (
            field(
              'body',
              isMail(kind) || kind === 'slack' ? 'Message' : 'Description',
              kind === 'todoist' || kind === 'github' ? 'Add details (optional)' : 'Write a message…',
              kind === 'todoist' || kind === 'github',
            )
          )}
          <div className="action-hint">
            <LockKeyhole />
            <small>
              {card
                ? 'Saving changes replaces the previous review.'
                : 'Review the exact details before anything goes out.'}
            </small>
          </div>
          <div className="compose-submit">
            <button
              type="button"
              className="outline"
              onClick={() => open('apps', { kind, card, resume: fields, accountId: account || undefined })}
            >
              {failed
                ? 'Check connection'
                : options?.some((a) => a.id !== simulated)
                  ? 'Manage accounts'
                  : 'Connect ' + name}
            </button>
            <button className="primary" disabled={!account || busy}>
              {busy ? <LoaderCircle className="spin" /> : <ArrowRight />}
              {card ? 'Review changes' : 'Review draft'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}

export function AccountChoice({ pick, act, busy }) {
  return (
    <div className="account-choice">
      {pick.options.map((option) => (
        <button
          className="outline"
          key={option.id}
          type="button"
          disabled={busy}
          onClick={() =>
            act('send', {
              text: pick.request,
              accountId: option.id,
              private: true,
              nonce: crypto.randomUUID(),
            })
          }
        >
          <AppLogo app={{ slug: pick.slug, name: pick.slug }} />
          {display(option)}
        </button>
      ))}
    </div>
  )
}
