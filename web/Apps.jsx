import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronRight,
  CircleDashed,
  Cloud,
  FileText,
  GitBranch,
  Hash,
  Info,
  LayoutGrid,
  LoaderCircle,
  LockKeyhole,
  Mail,
  MessageCircle,
  NotebookText,
  Plug,
  Presentation,
  RefreshCw,
  Search,
  SearchX,
  Send,
  ShieldCheck,
  SquareKanban,
  Table2,
  Triangle,
  Users,
  Video,
  X,
} from 'lucide-react'
import directory from './catalog.json'
import './apps.css'

const featured = [
  'gmail',
  'googlecalendar',
  'github',
  'googledrive',
  'notion',
  'slack',
  'linear',
  'googlesheets',
]
const identities = {
  gmail: [Mail, 'red'],
  googlecalendar: [CalendarDays, 'blue'],
  github: [GitBranch, 'ink'],
  googledrive: [Triangle, 'green'],
  notion: [NotebookText, 'ink'],
  slack: [Hash, 'plum'],
  linear: [CircleDashed, 'violet'],
  googlesheets: [Table2, 'green'],
  googledocs: [FileText, 'blue'],
  googleslides: [Presentation, 'ochre'],
  dropbox: [Cloud, 'blue'],
  telegram: [Send, 'blue'],
  discord: [MessageCircle, 'violet'],
  whatsapp: [MessageCircle, 'green'],
  zoom: [Video, 'blue'],
  trello: [SquareKanban, 'blue'],
}
const permissions = {
  googlecalendar: {
    short: 'Group free/busy check',
    detail:
      'Rally can check your availability for proposed times when you allow access in a group. Event names, guests and notes stay private.',
  },
  gmail: {
    short: 'Private unread count',
    detail:
      'In private chat, Rally can count unread messages in your Gmail inbox. It cannot read messages or send email.',
  },
  github: {
    short: 'Private issue count',
    detail:
      'In private chat, Rally can count open issues you authored on GitHub. It cannot read issue text or make changes.',
  },
}
const connectionOnly = {
  short: 'Connection only',
  detail:
    'Rally has no tools for this app. Connecting an account does not let Rally read data or take actions in it.',
}
const tones = ['violet', 'plum', 'green', 'blue', 'ochre', 'red']
const normalize = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[\s._-]/g, '')
const byTitle = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
const pageSize = 36

function AppIcon({ app }) {
  const key = normalize(app.slug)
  const [Symbol, tone] = identities[key] || [null, tones[key.charCodeAt(0) % tones.length]]
  return (
    <span aria-hidden="true" className={'toolkit-icon tone-' + tone}>
      {Symbol ? <Symbol /> : [...app.name][0]?.toUpperCase()}
    </span>
  )
}

function AppName({ app }) {
  return (
    <span className="toolkit-label">
      <strong title={app.name}>{app.name}</strong>
      <small>{(permissions[app.slug] || connectionOnly).short}</small>
    </span>
  )
}

function Empty({ icon: Symbol, title, children }) {
  return (
    <div className="apps-empty">
      <span>
        <Symbol />
      </span>
      <h3>{title}</h3>
      {children}
    </div>
  )
}

export function Apps({ act, room, busy, open }) {
  const [tab, setTab] = useState('Browse')
  const [detail, setDetail] = useState(null)
  const [query, setQuery] = useState('')
  const [count, setCount] = useState(pageSize)
  const [catalog, setCatalog] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [notice, setNotice] = useState('')
  const [authorizing, setAuthorizing] = useState('')
  const scroll = useRef(null)
  const search = useRef(null)
  const run = useRef(0)
  const currentAct = useRef(act)
  currentAct.current = act
  const preview = catalog?.configured !== true
  const disabled = busy || !!pending
  const active = accounts?.accounts || []
  const calendarCount = active.filter((account) => account.slug === 'googlecalendar').length
  const tabs = ['Browse', 'Connected', 'Group access']

  async function refresh() {
    const id = ++run.current
    setLoading(true)
    setConfirm(null)
    setNotice('')
    await Promise.all(
      ['connections', 'catalog'].map(async (action) => {
        const result = await currentAct.current('apps', { action }, true)
        if (run.current !== id) return
        if (action === 'catalog') setCatalog(result || null)
        else setAccounts(result || null)
      }),
    )
    if (run.current === id) setLoading(false)
  }

  useEffect(() => {
    refresh()
    return () => {
      run.current++
    }
  }, [])

  useEffect(() => {
    if (!authorizing) return
    function returned() {
      setAuthorizing('')
      refresh()
    }
    window.addEventListener('focus', returned, { once: true })
    return () => window.removeEventListener('focus', returned)
  }, [authorizing])

  const index = useMemo(() => {
    const items = catalog?.configured ? catalog.items : directory
    const sorted = [...new Map(items.map((item) => [item.slug, item])).values()].sort(byTitle)
    const popular = featured.map((key) => sorted.find((app) => app.slug === key)).filter(Boolean)
    const rest = sorted.filter((app) => !featured.includes(app.slug))
    return { popular, rest, all: [...popular, ...rest] }
  }, [catalog])

  const filter = normalize(query)
  const results = useMemo(
    () =>
      !filter
        ? index.rest
        : index.all.filter(
            (app) => normalize(app.name).includes(filter) || normalize(app.slug).includes(filter),
          ),
    [index, filter],
  )
  const selected = index.all.find((app) => app.slug === detail)
  const calendar = index.all.find((app) => app.slug === 'googlecalendar')
  const ready = accounts?.configured && !loading
  const access = room?.calendar

  function go(next, slug = null) {
    setTab(next)
    setDetail(slug)
    setConfirm(null)
    setNotice('')
    if (scroll.current) scroll.current.scrollTop = 0
  }

  function find(value) {
    setQuery(value)
    setCount(pageSize)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  async function connect(app) {
    if (disabled || preview || !ready || app.connectable === false) return
    setPending(app.slug)
    setNotice('')
    // Open during the click to retain the directory while authorization runs.
    const popup = window.open('about:blank', '_blank')
    if (popup) popup.opener = null
    const id = run.current
    const result = await act('apps', { action: 'connect', slug: app.slug }, true)
    setPending('')
    if (
      id !== run.current ||
      !/^https:\/\/(?:app|connect|backend)\.composio\.dev\/[a-zA-Z0-9]/.test(result?.redirect)
    ) {
      popup?.close()
      return
    }
    if (!popup || popup.closed) {
      window.location.assign(result.redirect)
      return
    }
    setAuthorizing(app.name)
    popup.location.replace(result.redirect)
  }

  async function disconnect(account) {
    if (disabled || loading) return
    setPending(account.id)
    const result = await act('apps', { action: 'disconnect', accountId: account.id }, true)
    if (result?.accounts) {
      setAccounts(result)
      setConfirm(null)
      setNotice(account.name + ' disconnected.')
      const id = run.current
      const updated = await act('apps', { action: 'connections' }, true)
      if (id === run.current && updated?.accounts) setAccounts(updated)
    }
    setPending('')
  }

  async function consent(enabled) {
    setPending('calendar')
    setNotice('')
    const saved = await act('calendar', { enabled })
    if (saved)
      setNotice(
        enabled ? 'Availability checks enabled for this group.' : 'Calendar access revoked for this group.',
      )
    setPending('')
  }

  function actionFor(app) {
    if (active.some((account) => account.slug === app.slug)) {
      return (
        <button type="button" className="apps-linked" onClick={() => go('Connected')}>
          <Check />
          Connected
        </button>
      )
    }
    if (preview) return null
    return (
      <button
        type="button"
        className="outline apps-connect"
        aria-label={(app.connectable === false ? 'Unavailable ' : 'Connect ') + app.name}
        disabled={disabled || !ready || app.connectable === false}
        onClick={() => connect(app)}
      >
        {pending === app.slug ? (
          <LoaderCircle className="spin" />
        ) : app.connectable === false ? (
          'Unavailable'
        ) : (
          'Connect'
        )}
      </button>
    )
  }

  function card(app) {
    return (
      <div key={app.slug} data-app={app.slug} className="toolkit-card">
        <button
          type="button"
          className="toolkit-open"
          aria-label={'About ' + app.name}
          onClick={() => go('Browse', app.slug)}
        >
          <AppIcon app={app} />
          <AppName app={app} />
          {preview && <ChevronRight />}
        </button>
        {actionFor(app)}
      </div>
    )
  }

  function accessPanel() {
    if (!room)
      return (
        <Empty icon={Users} title="Open a group to manage access">
          <small>Each group has its own calendar permission.</small>
        </Empty>
      )
    const needsAccount = calendarCount !== 1 || !ready
    return (
      <div className="apps-access">
        <h3>{room.name}</h3>
        <div className="apps-permission">
          <label>
            <AppIcon app={{ slug: 'googlecalendar', name: 'Google Calendar' }} />
            <span>Allow calendar access for this group</span>
            <input
              type="checkbox"
              checked={!!access}
              aria-label="Allow calendar access for this group"
              disabled={disabled || (!access && needsAccount)}
              onChange={(e) => consent(e.target.checked)}
            />
          </label>
          <p>{permissions.googlecalendar.detail}</p>
          {access && <small>Turn this off to revoke access for {room.name}.</small>}
          {needsAccount && !loading && (
            <div className="apps-needs">
              <small>
                {calendarCount > 1
                  ? 'Keep one Google Calendar account connected to check availability.'
                  : 'Connect one Google Calendar account to check availability.'}
              </small>
              {calendarCount > 1 ? (
                <button className="outline" type="button" onClick={() => go('Connected')}>
                  Manage
                </button>
              ) : (
                calendar && actionFor(calendar)
              )}
            </div>
          )}
        </div>
        <h3>
          <LockKeyhole />
          Private chat only
        </h3>
        {['gmail', 'github'].map((slug) => (
          <div className="apps-private" key={slug}>
            <AppIcon app={{ slug }} />
            <small>{permissions[slug].detail}</small>
          </div>
        ))}
        <small className="apps-note">Other connections have no tools enabled in Rally.</small>
      </div>
    )
  }

  return (
    <div className="apps-shell">
      <div className="apps-top">
        <div role="tablist" aria-label="App settings" className="apps-tabs">
          {tabs.map((name, i) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={'app-tab-' + i}
              aria-controls="app-panel"
              aria-selected={tab === name}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => go(name)}
              onKeyDown={(e) => {
                const next = { ArrowRight: (i + 1) % 3, ArrowLeft: (i + 2) % 3, Home: 0, End: 2 }[e.key]
                if (next === undefined) return
                e.preventDefault()
                go(tabs[next])
                document.getElementById('app-tab-' + next).focus()
              }}
            >
              {name}
              {name === 'Connected' && active.length > 0 && <span aria-hidden="true">{active.length}</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon"
          title="Refresh apps"
          aria-label="Refresh apps"
          disabled={loading || disabled}
          onClick={() => {
            setAuthorizing('')
            refresh()
          }}
        >
          <RefreshCw className={loading ? 'spin' : ''} />
        </button>
      </div>
      {tab === 'Browse' && !selected && (
        <div className="apps-search">
          <Search />
          <input
            ref={search}
            type="text"
            autoComplete="off"
            aria-label="Search apps"
            placeholder="Search apps"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
          {query && (
            <button
              className="icon"
              type="button"
              aria-label="Clear search"
              onClick={() => {
                find('')
                search.current.focus()
              }}
            >
              <X />
            </button>
          )}
        </div>
      )}
      {loading && (
        <div className="apps-message" role="status">
          <LoaderCircle className="spin" />
          Checking available apps…
        </div>
      )}
      {!loading && preview && (
        <div className="apps-message apps-preview" role="status">
          <Info />
          <div>
            <b>Directory preview</b>
            {catalog?.configured === false ? (
              <small>
                Set <code>COMPOSIO_API_KEY</code> on the server and restart to connect apps.{' '}
                <a
                  href="https://dashboard.composio.dev/~/project/settings/api-keys"
                  target="_blank"
                  rel="noreferrer"
                >
                  Project settings ↗
                </a>
              </small>
            ) : (
              <small>Live catalog unavailable. Refresh to try again.</small>
            )}
          </div>
        </div>
      )}
      {!loading && authorizing && (
        <div className="apps-message" role="status">
          <ArrowUpRight />
          Finish connecting {authorizing} in the new tab, then refresh.
        </div>
      )}
      {notice && (
        <div className="apps-message" role="status">
          <Check />
          {notice}
        </div>
      )}
      <div
        id="app-panel"
        role="tabpanel"
        aria-labelledby={'app-tab-' + tabs.indexOf(tab)}
        ref={scroll}
        className="apps-scroll"
      >
        {tab === 'Browse' &&
          (selected ? (
            <div className="apps-detail">
              <button type="button" onClick={() => go('Browse')}>
                <ArrowLeft />
                Back to apps
              </button>
              <div className="apps-feature">
                <AppIcon app={selected} />
                <h3>{selected.name}</h3>
                {actionFor(selected)}
              </div>
              <h3>
                <ShieldCheck />
                What Rally can do
              </h3>
              <p>{(permissions[selected.slug] || connectionOnly).detail}</p>
              {['telegram', 'discord', 'whatsapp'].includes(selected.slug) && (
                <div className="pair-cta">
                  <h3>
                    <MessageCircle />
                    Group messages
                  </h3>
                  <p>
                    Pair a chat separately so Rally can use its shared history and respond to mentions.
                    {selected.slug === 'whatsapp' && ' WhatsApp requires an eligible Cloud API group.'}
                  </p>
                  {room?.admin ? (
                    <button className="outline" type="button" onClick={() => open('pair', selected.slug)}>
                      Pair {selected.name} chat
                      <ChevronRight />
                    </button>
                  ) : (
                    <small>
                      {room ? 'Ask the group owner to pair a chat.' : 'Select a group to get started.'}
                    </small>
                  )}
                </div>
              )}
              {selected.slug === 'googlecalendar' && (
                <button className="outline" type="button" onClick={() => go('Group access')}>
                  Group access
                  <ChevronRight />
                </button>
              )}
              {!preview && selected.connectable !== false && (
                <small className="apps-note">
                  Review the provider’s requested permissions before connecting.
                </small>
              )}
            </div>
          ) : (
            <>
              {!filter && index.popular.length > 0 && (
                <>
                  <h3>
                    Popular apps{' '}
                    <span className="apps-total">All toolkits · {index.all.length.toLocaleString()}</span>
                  </h3>
                  <div className="apps-grid">{index.popular.map(card)}</div>
                </>
              )}
              {(filter || results.length > 0) && (
                <h3 aria-live="polite">
                  {filter ? 'Search results' : index.popular.length ? 'More toolkits' : 'All toolkits'}{' '}
                  <span>{results.length.toLocaleString()}</span>
                </h3>
              )}
              <div className="apps-grid">{results.slice(0, count).map(card)}</div>
              {!results.length && filter && (
                <Empty icon={SearchX} title="No matching apps">
                  <small>Try another name or clear the search.</small>
                </Empty>
              )}
              {!index.all.length && !filter && !loading && (
                <Empty icon={LayoutGrid} title="No apps available">
                  <small>Refresh to check the directory again.</small>
                </Empty>
              )}
              {count < results.length && (
                <button
                  className="outline apps-more"
                  type="button"
                  onClick={() => setCount((n) => n + pageSize)}
                >
                  Show more apps
                </button>
              )}
            </>
          ))}
        {tab === 'Connected' &&
          (active.length ? (
            <>
              <h3>Your accounts</h3>
              {active.map((account) => {
                const info = index.all.find((item) => item.slug === account.slug) || account
                const duplicate = active.some(
                  (other) => account.slug === other.slug && other.id !== account.id,
                )
                const app = duplicate ? { ...info, name: info.name + ' · …' + account.id.slice(-5) } : info
                return (
                  <div key={account.id} className="apps-account">
                    <div className="apps-feature">
                      <AppIcon app={app} />
                      <AppName app={app} />
                      <span className="apps-linked">
                        <Check />
                        Connected
                      </span>
                      {confirm !== account.id && (
                        <button
                          className="outline"
                          type="button"
                          aria-label={'Disconnect ' + app.name}
                          disabled={disabled || loading}
                          onClick={() => setConfirm(account.id)}
                        >
                          Disconnect
                        </button>
                      )}
                    </div>
                    {confirm === account.id && (
                      <div className="apps-confirm">
                        <b>Disconnect {app.name}?</b>
                        <small>This removes the connection from your Rally account across all groups.</small>
                        <div>
                          <button
                            type="button"
                            className="outline"
                            disabled={!!disabled}
                            onClick={() => setConfirm(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="primary"
                            disabled={!!disabled}
                            onClick={() => disconnect(account)}
                          >
                            Confirm disconnect
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </>
          ) : (
            !loading && (
              <Empty
                icon={Plug}
                title={accounts ? 'No connected accounts' : 'Could not verify your accounts'}
              >
                <small>
                  {preview
                    ? 'Explore available apps in the directory preview.'
                    : 'Choose an app to connect your account.'}
                </small>
                <button type="button" className="outline" onClick={() => go('Browse')}>
                  Browse apps
                </button>
              </Empty>
            )
          ))}
        {tab === 'Group access' && accessPanel()}
      </div>
    </div>
  )
}
