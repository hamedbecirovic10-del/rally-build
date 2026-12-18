import React, { useState } from 'react'
import { Search, X, ExternalLink, Settings2, MessageCircle } from 'lucide-react'
import { RoomIcon } from './avatars'

const today = (time) => new Date(time).toDateString() === new Date().toDateString()
const shortTime = (time) =>
  new Date(time).toLocaleString(
    undefined,
    today(time) ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' },
  )

export function Groups({ data, select, working }) {
  const [query, setQuery] = useState('')
  const rooms = data.groups
    .filter((g) => g.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (b.preview?.time || 0) - (a.preview?.time || 0))
  return (
    <>
      <div className="group-label row spread">
        Groups <small>{data.groups.length}</small>
      </div>
      {data.groups.length > 0 && (
        <div className="room-search">
          <Search />
          <input
            type="text"
            aria-label="Search groups"
            placeholder="Search groups"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button className="icon" aria-label="Clear search" onClick={() => setQuery('')}>
              <X />
            </button>
          )}
        </div>
      )}
      <div className="groups">
        {rooms.map((g) => {
          const m = g.preview
          const sender = m?.actor === data.me.id ? 'You' : m?.bot ? 'Rally' : m?.author
          return (
            <button key={g.id} aria-current={data.room?.id === g.id} onClick={() => select(g.id)}>
              <RoomIcon room={g} working={working && g.id === data.room?.id} />
              <span className="group-line">
                <span className="group-ident">
                  <b>{g.name}</b>
                  {m && <time dateTime={new Date(m.time).toISOString()}>{shortTime(m.time)}</time>}
                </span>
                <small>{m ? sender + ' · ' + (m.text || 'Attachment') : 'Start a conversation'}</small>
              </span>
            </button>
          )
        })}
        {!rooms.length && query && <small className="empty-search">No matching groups</small>}
      </div>
    </>
  )
}

export function WhatsAppGuide({ status }) {
  const onServer = status?.configured
  return (
    <div className="wa-guide">
      <strong>
        <MessageCircle />
        WhatsApp Business
      </strong>
      <p>
        Use an invite-only Cloud API group with up to 8 participants. Personal groups can’t be linked here.
      </p>
      <div className="wa-state">
        <Settings2 />
        {onServer ? 'Server settings supplied · connection unverified' : 'Server setup needed'}
      </div>
      <details open={!onServer}>
        <summary>Setup instructions</summary>
        <ol>
          <li>
            Use an eligible Official Business Account and a Cloud API number. Check{' '}
            <a
              href="https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers"
              target="_blank"
              rel="noreferrer"
            >
              AI availability
            </a>{' '}
            in your market.
          </li>
          <li>
            Configure the server in <code>.env.rally</code> and restart. Keep secrets out of chat.
            {status?.missing?.length > 0 && (
              <div className="missing-keys">
                {status.missing.map((key) => (
                  <code key={key}>{key}</code>
                ))}
              </div>
            )}
          </li>
          <li>
            Subscribe to messages and group events on your public HTTPS webhook at{' '}
            <code>/hooks/whatsapp</code>.
          </li>
          <li>
            Create the API group and invite members. A designated sender posts the pairing command after
            everyone agrees. Start a request with <strong>@Rally</strong>.
          </li>
        </ol>
        <a
          href="https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/get-started"
          target="_blank"
          rel="noreferrer"
        >
          Meta’s setup guide <ExternalLink />
        </a>
      </details>
    </div>
  )
}

export function platformLabel(platform) {
  const labels = {
    call: 'Group call',
    telegram: 'Telegram',
    discord: 'Discord',
    whatsapp: 'WhatsApp',
    linq: 'iMessage via Linq',
  }
  return labels[platform] || platform
}

export function LinqGuide({ status }) {
  const ready = !!status?.configured
  return (
    <div className="wa-guide linq-guide">
      <strong>
        <MessageCircle />
        iMessage via Linq
      </strong>
      <p>Add your Linq number to an iMessage group. Ask everyone before pairing it with Rally.</p>
      <div className="wa-state">
        <Settings2 />
        {ready ? 'Server settings supplied · connection unverified' : 'Server setup needed'}
      </div>
      <details open={!ready}>
        <summary>Setup instructions</summary>
        <ol>
          <li>
            On the server, configure the Linq API token, webhook secret, Linq number in E.164 format, and a
            comma-separated list of authorized sender handles. Restart Rally after saving.
            {!!status?.missing?.length && (
              <div className="missing-keys">
                {status.missing.map((key) => (
                  <code key={key}>{key}</code>
                ))}
              </div>
            )}
          </li>
          <li>
            Subscribe to signed <code>message.received</code> events on the public HTTPS webhook at{' '}
            <code>/hooks/linq?version=2026-02-03</code>.
          </li>
          <li>
            An authorized sender posts <code>/pair CODE</code> in the iMessage group. Start requests with{' '}
            <strong>@Rally</strong>.
          </li>
        </ol>
      </details>
    </div>
  )
}
