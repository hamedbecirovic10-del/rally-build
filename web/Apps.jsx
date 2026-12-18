import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronDown,
  ArrowUpRight,
  CircleDot,
  ListPlus,
  MailPlus,
  Pencil,
  Plus,
  Star,
  Check,
  ChevronRight,
  Info,
  LayoutGrid,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  Plug,
  RefreshCw,
  Search,
  SearchX,
  X,
} from 'lucide-react'
import AppIcon from './AppLogo'
import directory from './catalog.json'
import './apps.css'

const featured = ['gmail', 'googlecalendar', 'github', 'googledrive', 'notion', 'slack', 'outlook', 'todoist']
function namesOnly(short, example) {
  return {
    short,
    example,
    detail:
      'Ask for a simple list of names or a private summary of recent items when the provider supports it.',
  }
}
const permissions = {
  __proto__: null,
  linear: namesOnly('Project names', 'List my Linear projects'),
  googledrive: namesOnly('File names', 'List my Google Drive files'),
  googlesheets: namesOnly('Spreadsheet names', 'Show my Google Sheets spreadsheets'),
  slack: {
    short: 'Channels and messages',
    example: 'List my Slack channels',
    detail:
      'List channels or search message previews privately. Review a message before posting to a channel.',
  },
  notion: namesOnly('Page titles', 'Show my Notion pages'),
  googlecalendar: {
    example: 'What’s on my calendar tomorrow?',
    short: 'Availability and events',
    detail:
      'All connected primary calendars inform group availability. Your event titles and dates stay in private chat. Review a personal calendar hold before saving.',
  },
  gmail: {
    example: 'How many unread Gmail messages do I have?',
    short: 'Unread counts and email',
    detail: 'Count unread mail, summarize your inbox or review an email before sending.',
  },
  outlook: {
    example: 'Summarize my Outlook inbox',
    short: 'Inbox summaries and email',
    detail: 'Ask for a private summary of inbox previews or upcoming events. Review an email before sending.',
  },
  todoist: {
    example: 'Summarize my Todoist tasks',
    short: 'Read and prepare tasks',
    detail: 'Summarize tasks and projects privately. Review a task before adding it to your inbox.',
  },
  github: {
    example: 'How many GitHub issues did I open?',
    short: 'Count and open issues',
    detail:
      'Count issues you authored or summarize recent open issues and repositories privately. Review any new issue before publishing.',
  },
}
const composeActions = {
  __proto__: null,
  gmail: [MailPlus, 'Compose email'],
  outlook: [MailPlus, 'Compose email'],
  github: [CircleDot, 'Open issue'],
  slack: [MessageCircle, 'Message channel'],
  todoist: [ListPlus, 'Create task'],
}
const privateReads = {
  short: 'Account connection',
  detail:
    'Ask for a private summary by app name. Rally checks for compatible read-only lists. Some apps have no supported lists.',
}
const normalize = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[\s._-]/g, '')
const byTitle = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
const pageSize = 36

function description(app) {
  return (
    permissions[app.slug]?.short ||
    app.description ||
    (app.noAuth ? 'Available without sign-in' : app.name + ' connector')
  )
}

function AppName({ app, secondary }) {
  return (
    <span className="toolkit-label">
      <strong title={app.name}>{app.name}</strong>
      <small>{secondary || description(app)}</small>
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

function accountName(account) {
  return account.label || 'Account …' + account.id.slice(-5)
}

function displayName(account, peers) {
  const name = accountName(account)
  return peers.some((other) => account.id !== other.id && accountName(other) === name)
    ? name + ' · …' + account.id.slice(-5)
    : name
}

function AccountActions({ app, account, room, disabled, askPrivately, compose }) {
  const example = permissions[app.slug]?.example
  const [Symbol, title] = composeActions[app.slug] || []
  if (!example && !title) return null
  if (!room) return <small>Open a group to use this account in private chat.</small>
  return (
    <div className="account-actions">
      {example && (
        <button
          type="button"
          className="outline"
          disabled={disabled || !account}
          onClick={() => askPrivately(example, account.id)}
          title={example}
        >
          <LockKeyhole />
          Ask privately
        </button>
      )}
      {title && (
        <button
          type="button"
          className="outline"
          disabled={disabled || !account}
          onClick={() => compose(app.slug, account.id)}
        >
          <Symbol />
          {title}
        </button>
      )}
    </div>
  )
}

function AccountPicker({ app, peers, ...actions }) {
  const [choice, setChoice] = useState('')
  const target = choice
    ? peers.find(({ id }) => id === choice)
    : peers.find(({ isDefault }) => isDefault) || (peers.length === 1 ? peers[0] : null)
  return (
    <div className="apps-example">
      {peers.length > 1 || !target ? (
        <label className="account-picker">
          Account for {app.name}
          <select
            value={target?.id || ''}
            disabled={actions.disabled}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="" disabled>
              Choose an account
            </option>
            {peers.map((peer) => (
              <option value={peer.id} key={peer.id}>
                {displayName(peer, peers)}
                {peer.identity && peer.identity !== peer.label ? ' · ' + peer.identity : ''}
                {peer.isDefault ? ' · Default' : ''}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <AccountActions app={app} account={target} {...actions} />
    </div>
  )
}

const commonCategories = ['productivity', 'communication', 'developer tools']
const categoryName = (name) =>
  ({ __proto__: null, crm: 'CRM', 'sales & crm': 'Sales & CRM', ai: 'AI', 'ai & ml': 'AI & ML' })[name] ||
  name.charAt(0).toUpperCase() + name.slice(1)
function Categories({ options, current, onChange }) {
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 600px)').matches)
  useEffect(() => {
    const mobile = matchMedia('(max-width: 600px)')
    const update = () => setCompact(mobile.matches)
    mobile.addEventListener('change', update)
    return () => mobile.removeEventListener('change', update)
  }, [])
  const pills = commonCategories.filter((name) => options.includes(name)).slice(0, compact ? 2 : 3)
  const extra = options.filter((name) => !pills.includes(name))
  const more = extra.includes(current)
  return (
    <div className="apps-categories" aria-label="App categories" role="group">
      {['all', ...pills].map((name) => (
        <button key={name} type="button" aria-pressed={current === name} onClick={() => onChange(name)}>
          {categoryName(name)}
        </button>
      ))}
      {extra.length > 0 && (
        <label className="apps-extra" data-active={more}>
          <span>{more ? categoryName(current) : 'More'}</span>
          <ChevronDown />
          <select
            aria-label="More categories"
            value={more ? current : ''}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="" disabled>
              More categories
            </option>
            {extra.map((name) => (
              <option key={name} value={name}>
                {categoryName(name)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
export function Apps({ act, room, busy, open, askPrivately, compose, initialSlug }) {
  const [tab, setTab] = useState('Browse')
  const [detail, setDetail] = useState(initialSlug || null)
  const [category, setCategory] = useState('all')
  const [manage, setManage] = useState(false)
  const history = useRef(new Map())
  const [query, setQuery] = useState('')
  const [count, setCount] = useState(pageSize)
  const [catalog, setCatalog] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState('')
  const [edit, setEdit] = useState(null)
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

  async function refresh() {
    const id = ++run.current
    setLoading(true)
    setEdit(null)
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
    const categories = [...new Set(sorted.flatMap((app) => app.categories || []))].filter(Boolean).sort()
    return { popular, rest, categories, all: [...popular, ...rest] }
  }, [catalog])

  const filter = normalize(query)
  const current = index.categories.includes(category) ? category : 'all'
  const filtered = !!filter || current !== 'all'
  const results = useMemo(() => {
    if (!filtered) return index.rest
    return index.all.filter(
      (app) =>
        (current === 'all' || app.categories?.includes(current)) &&
        (!filter || normalize(app.name).includes(filter) || normalize(app.slug).includes(filter)),
    )
  }, [index, filter, filtered, current])
  const linqSearch =
    filter.length >= 3 && ['imessage', 'linq', 'applemessages'].some((term) => term.includes(filter))
  const byApp = useMemo(() => {
    const grouped = new Map()
    for (const account of active) {
      if (!grouped.has(account.slug)) grouped.set(account.slug, [])
      grouped.get(account.slug).push(account)
    }
    return grouped
  }, [active])
  const connected = [...byApp.entries()]
    .map(
      ([slug, peers]) =>
        index.all.find((app) => app.slug === slug) || { slug, name: peers[0].name, connectable: false },
    )
    .sort(byTitle)
  const selected =
    detail && (index.all.find((app) => app.slug === detail) || connected.find((app) => app.slug === detail))
  const example = permissions[selected?.slug]?.example
  const selectedAccounts = byApp.get(selected?.slug) || []
  const linked = selectedAccounts.length > 0
  const browsing = !selected && tab === 'Browse'
  const hasActions = !!(example || composeActions[selected?.slug])
  const ready = accounts?.configured && !loading
  const actionProps = { room, disabled: disabled || !ready, askPrivately, compose }

  function go(next, slug = null) {
    if (!selected) history.current.set(tab, scroll.current?.scrollTop || 0)
    setTab(next)
    setDetail(slug)
    setManage(false)
    setEdit(null)
    setNotice('')
    requestAnimationFrame(() => {
      if (scroll.current) scroll.current.scrollTop = slug ? 0 : history.current.get(next) || 0
    })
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

  async function updateAccount(account, action, label) {
    if (disabled || !ready) return
    const id = run.current
    setPending(account.id)
    setNotice('')
    try {
      const body = { action, accountId: account.id }
      if (action === 'rename') body.label = label
      const result = await act('apps', body, true)
      if (id !== run.current || !result?.accounts) return
      setAccounts(result)
      setEdit(null)
      if (action === 'disconnect') {
        setNotice(account.name + ' · ' + accountName(account) + ' disconnected.')
        const updated = await act('apps', { action: 'connections' }, true)
        if (id === run.current && updated?.accounts) setAccounts(updated)
      } else if (action === 'default') {
        setNotice(accountName(account) + ' is now your default for ' + account.name + '.')
      } else {
        setNotice(label ? 'Display name saved.' : 'Original account name restored.')
      }
    } finally {
      setPending('')
    }
  }

  function addAccount(app) {
    if (preview || app.connectable === false) return null
    return (
      <button
        type="button"
        className="account-add"
        aria-label={'Add ' + app.name + ' account'}
        disabled={disabled || !ready}
        onClick={() => connect(app)}
      >
        {pending === app.slug ? <LoaderCircle className="spin" /> : <Plus />}
        Add another account
      </button>
    )
  }

  function accountRow(account, peers, app) {
    const label = displayName(account, peers)
    const identity = account.identity && account.identity !== label ? account.identity : null
    const single = peers.length === 1
    const target = single ? app.name : app.name + ' ' + label
    const editing = edit?.id === account.id ? edit.action : null
    const locked = !ready || !!disabled
    const startEdit = (action) => {
      setEdit({ id: account.id, action, label: accountName(account) })
      setNotice('')
    }
    return (
      <div
        className="account-row"
        key={account.id}
        role="group"
        aria-label={app.name + ' · ' + label}
        data-account={account.id}
        data-default={!!account.isDefault}
      >
        <div className="account-row-top">
          <div className="account-identity">
            <span className="account-name">
              <strong>{label}</strong>
              {identity && <span>{identity}</span>}
            </span>
            {account.isDefault && (
              <span className="account-default" title="Default account">
                <Star />
                <span>Default</span>
              </span>
            )}
            {!editing && (
              <button
                type="button"
                className="icon"
                aria-label={'Rename ' + target}
                title="Edit display name"
                disabled={locked}
                onClick={() => startEdit('rename')}
              >
                <Pencil />
              </button>
            )}
          </div>
          {!editing && !manage && <span className="account-connected">Connected</span>}
          {!editing && manage && (
            <div className="account-manage">
              {!single && !account.isDefault && (
                <button type="button" disabled={locked} onClick={() => updateAccount(account, 'default')}>
                  Set default
                </button>
              )}
              <button
                type="button"
                disabled={locked}
                aria-label={'Disconnect ' + target}
                onClick={() => startEdit('disconnect')}
              >
                Disconnect
              </button>
            </div>
          )}
        </div>
        {editing === 'rename' ? (
          <form
            className="account-rename"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !locked) {
                e.preventDefault()
                e.stopPropagation()
                setEdit(null)
              }
            }}
            onSubmit={(e) => {
              e.preventDefault()
              updateAccount(account, 'rename', edit.label.trim())
            }}
          >
            <label>
              Display name
              <input
                autoFocus
                autoComplete="off"
                maxLength={40}
                value={edit.label}
                onFocus={(e) => e.target.select()}
                disabled={locked}
                placeholder="Personal or work"
                onChange={(e) => setEdit({ ...edit, label: e.target.value })}
              />
            </label>
            <small>Only you see this name. Leave it blank to restore the original.</small>
            <div>
              <button type="button" className="outline" disabled={locked} onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={locked || edit.label.trim().length > 40}>
                Save name
              </button>
            </div>
          </form>
        ) : editing === 'disconnect' ? (
          <div className="apps-confirm">
            <b>
              Disconnect {app.name} · {label}?
            </b>
            <small>
              This disconnects the selected account across all your Rally groups. Other accounts stay
              connected.
            </small>
            <div>
              <button type="button" className="outline" disabled={locked} onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={locked}
                onClick={() => updateAccount(account, 'disconnect')}
              >
                Confirm disconnect
              </button>
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  function actionFor(app) {
    if (byApp.has(app.slug))
      return (
        <button
          type="button"
          className="apps-linked"
          aria-label={'Manage ' + app.name + ' accounts'}
          onClick={() => go(tab, app.slug)}
        >
          <Check />
          Connected
        </button>
      )
    if (app.noAuth) return <span className="apps-linked apps-noauth">No sign-in</span>
    if (preview) return null
    return (
      <button
        type="button"
        className="apps-connect"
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
    const peers = byApp.get(app.slug)
    const countLabel = peers ? peers.length + ' account' + (peers.length > 1 ? 's' : '') : null
    return (
      <div
        key={app.slug}
        data-app={app.slug}
        className={'toolkit-card' + (tab === 'Connected' ? ' apps-account' : '')}
      >
        <button
          type="button"
          className="toolkit-open"
          aria-label={'About ' + app.name}
          onClick={() => go(tab, app.slug)}
        >
          <AppIcon app={app} />
          <AppName app={app} secondary={tab === 'Connected' ? countLabel : null} />
          {preview && !app.noAuth && !peers && <ChevronRight />}
        </button>
        {actionFor(app)}
      </div>
    )
  }

  return (
    <div className="apps-shell">
      <div className="apps-top">
        {!browsing && (
          <button
            type="button"
            className="apps-back"
            aria-label={selected && tab === 'Connected' ? 'Back to connected apps' : 'Back to apps'}
            onClick={() => go(selected ? tab : 'Browse')}
          >
            <ChevronLeft />
            {selected && tab === 'Connected' ? 'Connected apps' : 'Connect apps'}
          </button>
        )}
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
      {!selected && (
        <div className="apps-heading">
          <h2>{browsing ? 'Connect apps' : 'Connected apps'}</h2>
          {browsing && (
            <button
              type="button"
              className="apps-open-connected"
              aria-label="Connected"
              onClick={() => go('Connected')}
            >
              <span className="apps-stack">
                {connected.slice(0, 4).map((app) => (
                  <AppIcon key={app.slug} app={app} />
                ))}
              </span>
              {accounts ? connected.length + ' connected' : 'Connected'} <ChevronRight />
            </button>
          )}
        </div>
      )}
      {browsing && (
        <>
          <div className="apps-search">
            <Search />
            <input
              ref={search}
              type="text"
              autoComplete="off"
              aria-label="Search apps"
              placeholder="Search across apps"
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
          {index.categories.length > 0 && (
            <Categories
              options={index.categories}
              current={current}
              onChange={(next) => {
                setCategory(next)
                find(query)
              }}
            />
          )}
        </>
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
      <div id="app-panel" ref={scroll} className="apps-scroll">
        {selected ? (
          <div className="apps-detail" data-connector={selected.slug}>
            <div className="apps-feature">
              <AppIcon app={selected} />
              <h2>{selected.name}</h2>
              {linked ? (
                <button
                  type="button"
                  className="apps-connect"
                  aria-expanded={manage}
                  onClick={() => {
                    setManage(!manage)
                    setEdit(null)
                  }}
                >
                  {manage ? 'Done' : 'Manage'}
                </button>
              ) : (
                actionFor(selected)
              )}
            </div>
            <p className="apps-intro">{description(selected)}</p>
            {linked && (
              <>
                <h3>Accounts</h3>
                <div className="apps-rows">
                  {selectedAccounts.map((account) => accountRow(account, selectedAccounts, selected))}
                  {addAccount(selected)}
                </div>
              </>
            )}
            {linked && hasActions && (
              <>
                <h3>Use with Rally</h3>
                <AccountPicker key={selected.slug} app={selected} peers={selectedAccounts} {...actionProps} />
              </>
            )}
            <h3>What Rally can do</h3>
            <div className="apps-permissions">
              {selected.noAuth ? (
                <p>
                  There’s no account to connect for this app. It requires no sign-in. Rally’s personal tools
                  use connected accounts.
                </p>
              ) : (
                <>
                  <p className={selected.slug === 'googlecalendar' ? 'account-calendar' : ''}>
                    {(permissions[selected.slug] || privateReads).detail}
                  </p>
                  <small>
                    Private summaries send titles, dates or previews to Rally’s AI provider for one reply.
                  </small>
                  {example && !linked && <small>Try in private chat · “{example}”</small>}
                  {(example || selected.slug === 'googlecalendar') && (
                    <div>
                      <span>Reads</span>
                      <span>
                        {selected.slug === 'googlecalendar' ? 'Combined availability' : 'Private results'}
                      </span>
                    </div>
                  )}
                  {(composeActions[selected.slug] || selected.slug === 'googlecalendar') && (
                    <div>
                      <span>Writes</span>
                      <span>Review every time</span>
                    </div>
                  )}
                </>
              )}
            </div>
            {(['telegram', 'discord'].includes(selected.slug) ||
              (room?.whatsapp?.configured && selected.slug === 'whatsapp')) && (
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
            {!linked && !preview && selected.connectable !== false && !selected.noAuth && (
              <small className="apps-note">
                Review the provider’s requested permissions before connecting.
              </small>
            )}
          </div>
        ) : browsing ? (
          <>
            {!filtered && index.popular.length > 0 && (
              <>
                <h3>
                  Recommended for your group{' '}
                  <span className="apps-total">
                    {index.all.length.toLocaleString()} {index.all.length === 1 ? 'app' : 'apps'}
                  </span>
                </h3>
                <div className="apps-grid">{index.popular.map(card)}</div>
              </>
            )}
            {(filtered || results.length > 0) && (
              <h3 className="all-tools" aria-live="polite">
                {filter
                  ? 'Search results'
                  : filtered
                    ? categoryName(current)
                    : index.popular.length
                      ? 'More apps'
                      : 'All apps'}{' '}
                <span>{results.length.toLocaleString()}</span>
              </h3>
            )}
            <div className="apps-grid">{results.slice(0, count).map(card)}</div>
            {linqSearch && (
              <div className="pair-cta">
                <h3>
                  <MessageCircle />
                  iMessage via Linq
                </h3>
                {room?.admin ? (
                  <button className="outline" type="button" onClick={() => open('pair', 'linq')}>
                    Pair iMessage chat
                    <ChevronRight />
                  </button>
                ) : (
                  <small>Open a group you own to pair a chat.</small>
                )}
              </div>
            )}
            {!results.length && filtered && !linqSearch && (
              <Empty icon={SearchX} title="No matching apps">
                <small>Try another name or choose a different category.</small>
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    find('')
                    setCategory('all')
                  }}
                >
                  Clear filters
                </button>
              </Empty>
            )}
            {!index.all.length && !filtered && !loading && (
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
        ) : connected.length ? (
          <>
            <h3>
              Installed <span>{connected.length}</span>
            </h3>
            <div className="apps-grid">{connected.map(card)}</div>
            <small className="apps-privacy">
              <LockKeyhole />
              Try “Summarize my connected apps” in private chat. Short previews go to Rally’s AI provider for
              that reply only.
            </small>
          </>
        ) : (
          !loading && (
            <Empty icon={Plug} title={accounts ? 'No connected accounts' : 'Could not verify your accounts'}>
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
        )}
      </div>
    </div>
  )
}
