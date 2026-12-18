import { lookupIntent, liveNames, eligible, privateList } from './lookups.mjs'
import { contextIntent, privateContext } from './app-context.mjs'
import { hash } from './ledger-core.mjs'

const BASE = 'https://backend.composio.dev/api/v3.1'
const LABELS = new Map([
  ['googlecalendar', 'Google Calendar'],
  ['github', 'GitHub'],
  ['gmail', 'Gmail'],
  ['googledrive', 'Google Drive'],
  ['notion', 'Notion'],
  ['slack', 'Slack'],
])
const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
const slug = (value) => typeof value === 'string' && /^[a-z0-9_][a-z0-9_-]{0,99}$/.test(value)
const hosts = new Map([
  ['googlecalendar', 'www.googleapis.com'],
  ['gmail', 'gmail.googleapis.com'],
  ['outlook', 'graph.microsoft.com'],
  ['slack', 'slack.com'],
  ['github', 'api.github.com'],
  ['todoist', 'api.todoist.com'],
])

function validEndpoint(app, endpoint) {
  if (typeof endpoint !== 'string' || /[\s\\#]/.test(endpoint)) return false
  if (/^\/(?!\/)/.test(endpoint)) return true
  const url = URL.parse(endpoint)
  return url?.protocol === 'https:' && url.host === hosts.get(app) && !url.username && !url.password
}

// Composio documents displayName as the read-only, provider-side identity.
// Never copy the connection state, provider response or auth config into the UI.
function accountLabel(entry) {
  for (const value of [entry.state?.val?.displayName, entry.alias, entry.word_id]) {
    if (typeof value !== 'string' || !/^[\p{L}\p{M}\p{N} ._@+’'()-]{1,96}$/u.test(value)) continue
    const text = value.trim()
    if (
      !text ||
      /(?:\b(?:token|bearer|password|secret|authorization)\b|\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|ya29\.|eyJ|AIza|AKIA|api[_-]?key)|[a-zA-Z0-9]{28})/i.test(
        text,
      )
    )
      continue
    return text
  }
}

function owner(user) {
  if (typeof user !== 'string' || !user.trim()) throw new Error('Sign in to manage apps.')
  return 'rally_' + hash(user)
}

function unavailable() {
  throw new Error('Could not verify the connected app. Check your connection and try again.')
}

function uncertain() {
  throw Object.assign(new Error('Delivery could not be confirmed. Check the app before trying again.'), {
    code: 'DELIVERY_UNCERTAIN',
  })
}

function checkStatus(status, dispatch) {
  if (Number.isInteger(status) && status >= 200 && status < 300) return
  if (dispatch && !(status >= 400 && status < 500 && status !== 408 && status !== 499)) uncertain()
  unavailable()
}

function instant(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  )
    unavailable()
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) unavailable()
  return ms
}

function range(slot) {
  const start = instant(slot?.start)
  const end = instant(slot?.end)
  if (end <= start) unavailable()
  return { start, end }
}

// Merge only adjacent or overlapping proposals. Do not query unsuggested time in between.
function proposedWindows(slots) {
  if (!Array.isArray(slots) || !slots.length || slots.length > 48) unavailable()
  const proposed = slots.map(range)
  const windows = []
  for (const { start, end } of proposed.toSorted((a, b) => a.start - b.start)) {
    if (end - start > 6 * 3600000) unavailable()
    const previous = windows.at(-1)
    if (previous && start <= previous.end) previous.end = Math.max(end, previous.end)
    else windows.push({ start, end })
  }
  return { windows, proposed }
}

function calendarRanges(data, window) {
  if (instant(data?.timeMin) !== window.start || instant(data?.timeMax) !== window.end || data.error)
    unavailable()
  const calendars = Object.values(data.calendars || {})
  const target = calendars[0]
  if (
    calendars.length !== 1 ||
    !Array.isArray(target?.busy) ||
    (target.errors !== undefined && (!Array.isArray(target.errors) || target.errors.length))
  )
    unavailable()
  return target.busy.map(range)
}

function summary(item) {
  const noAuth = Boolean(item.no_auth || item.is_no_auth || item.meta?.isNoAuth)
  const categories = Array.isArray(item.meta?.categories)
    ? item.meta.categories
        .map((c) => c?.name)
        .filter((c) => typeof c === 'string' && c.length <= 64)
        .slice(0, 20)
    : []
  const description =
    typeof item.meta?.description === 'string'
      ? item.meta.description
          .replace(/[\p{C}\s]+/gu, ' ')
          .trim()
          .slice(0, 220)
      : ''
  return {
    slug: item.slug,
    name: LABELS.get(item.slug) || String(item.name || item.slug).slice(0, 100),
    connectable: item.enabled !== false && !noAuth && !item.deprecated?.is_deprecated,
    ...(noAuth && { noAuth }),
    ...(categories.length && { categories }),
    ...(description && { description }),
  }
}

function customAuth(env, app) {
  if (!env.COMPOSIO_AUTH_CONFIGS) return {}
  let map
  try {
    map = JSON.parse(env.COMPOSIO_AUTH_CONFIGS)
  } catch {
    unavailable()
  }
  if (!map || Array.isArray(map) || typeof map !== 'object') unavailable()
  if (!Object.hasOwn(map, app)) return {}
  if (!id(map[app])) unavailable()
  return { auth_configs: { [app]: map[app] } }
}

export function createApps({ guard, env = process.env, transport = fetch }) {
  const key = env.COMPOSIO_API_KEY?.trim()
  let catalogCache
  let directory = new Map()
  let names
  const revoked = new Set()

  async function api(path, body, method = body ? 'POST' : 'GET', dispatch = false) {
    if (!key) throw new Error('App connections are disabled.')
    let encoded
    try {
      encoded = body && JSON.stringify(body)
    } catch {
      unavailable()
    }
    let result, payload
    try {
      result = await transport(BASE + path, {
        method,
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        body: encoded,
        signal: AbortSignal.timeout(9000),
        redirect: 'error',
      })
      if (result.ok) payload = result.status === 204 ? {} : await result.json()
    } catch {
      // Do not retry a dispatch or expose provider error bodies or credentials.
      if (dispatch) uncertain()
      unavailable()
    }
    checkStatus(result.status, dispatch)
    if (!payload || typeof payload !== 'object') {
      if (dispatch) uncertain()
      unavailable()
    }
    if (payload.error || payload.success === false || payload.successful === false) unavailable()
    return payload
  }

  async function session(uid, app) {
    const { session_id } = await api('/tool_router/session', {
      user_id: uid,
      ...customAuth(env, app),
      instant: false,
      multi_account: { enable: true, max_accounts_per_toolkit: 10, require_explicit_selection: true },
    })
    if (!id(session_id)) unavailable()
    return '/tool_router/session/' + session_id
  }

  async function pages(path, args, convert) {
    const output = []
    const seen = new Set()
    const params = new URLSearchParams({ limit: 50, ...args })
    do {
      const { items, next_cursor } = await api(path + '?' + params)
      if (!Array.isArray(items)) unavailable()
      output.push(...items.map(convert).filter(Boolean))
      if (!next_cursor) return output
      if (typeof next_cursor !== 'string' || seen.has(next_cursor) || seen.size > 200) unavailable()
      seen.add(next_cursor)
      params.set('cursor', next_cursor)
    } while (true)
  }

  // The project directory has no account state. A fresh member-scoped session
  // checks availability again before an authorization link can be issued.
  async function catalog() {
    if (catalogCache?.expires > Date.now()) return catalogCache.items
    const items = pages('/toolkits', { limit: 1000 }, (item) => slug(item?.slug) && summary(item))
    catalogCache = { expires: Date.now() + 600000, items }
    try {
      const result = await items
      directory = new Map(result.map((item) => [item.slug, item.name]))
      names = liveNames(result)
      return result
    } catch (error) {
      catalogCache = undefined
      throw error
    }
  }

  async function accounts(uid) {
    const active = await pages(
      '/connected_accounts',
      { user_ids: uid, statuses: 'ACTIVE', account_type: 'PRIVATE' },
      (entry) => {
        const app = entry?.toolkit?.slug
        if (
          !id(entry?.id) ||
          entry.id === 'instant_account' ||
          !slug(app) ||
          entry.user_id !== uid ||
          entry.status !== 'ACTIVE' ||
          entry.is_disabled ||
          entry.auth_config?.is_disabled ||
          (entry.experimental?.account_type ?? 'PRIVATE') !== 'PRIVATE' ||
          (entry.account_type ?? 'PRIVATE') !== 'PRIVATE'
        )
          return
        const label = accountLabel(entry)
        return {
          id: entry.id,
          slug: app,
          name: LABELS.get(app) || directory.get(app) || app,
          ...(label && { label }),
        }
      },
    )
    const unique = new Map()
    for (const item of active) {
      const previous = unique.get(item.id)
      if (previous && previous.slug !== item.slug) unavailable()
      if (!revoked.has(item.id) && !previous?.label) unique.set(item.id, item)
    }
    return [...unique.values()]
  }

  async function manage(user, body) {
    const uid = owner(user)
    const action = body?.action
    if (!key) {
      if (action === 'catalog') return { configured: false, items: [] }
      if (action === 'connections') return { configured: false, accounts: [] }
      throw new Error('App connections are disabled.')
    }
    if (action === 'catalog') return { configured: true, items: await catalog() }
    if (action === 'connections') return { configured: true, accounts: await accounts(uid) }
    if (action === 'connect' && slug(body.slug)) {
      const root = await session(uid, body.slug)
      const { items } = await api(root + '/toolkits?toolkits=' + body.slug)
      if (
        !Array.isArray(items) ||
        !items.some((item) => item?.slug === body.slug && summary(item).connectable)
      )
        unavailable()
      const { redirect_url } = await api(root + '/link', { toolkit: body.slug })
      if (
        typeof redirect_url !== 'string' ||
        !/^https:\/\/(?:app|connect|backend)\.composio\.dev\/[a-zA-Z0-9]/.test(redirect_url)
      )
        unavailable()
      return { configured: true, redirect: redirect_url }
    }
    if (action === 'disconnect' && id(body.accountId)) {
      const owned = await accounts(uid)
      const target = owned.find((item) => item.id === body.accountId)
      if (!target || revoked.has(target.id)) unavailable()
      revoked.add(target.id)
      try {
        await api('/connected_accounts/' + target.id, undefined, 'DELETE')
      } catch (error) {
        revoked.delete(target.id)
        throw error
      }
      return {
        configured: true,
        disconnected: target.slug,
        accounts: owned.filter((item) => !revoked.has(item.id)),
      }
    }
    throw new Error('Invalid app request.')
  }

  async function ownedIds(user, room, app) {
    guard(user, room)
    if (!slug(app)) unavailable()
    const active = await accounts(owner(user))
    guard(user, room)
    return active
      .filter((item) => item.slug === app && !revoked.has(item.id))
      .map((item) => item.id)
      .sort()
  }

  // This capability stays on the server. An account ID supplied by the UI is
  // only a selector within the authenticated member's own active connections.
  function pinned(user, room, app, account) {
    function validate() {
      guard(user, room)
      if (revoked.has(account)) unavailable()
    }
    function after(dispatch) {
      try {
        validate()
      } catch (error) {
        if (dispatch) uncertain()
        throw error
      }
    }
    async function proxy(endpoint, body, method = body ? 'POST' : 'GET', dispatch = method !== 'GET') {
      if (!validEndpoint(app, endpoint) || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method))
        unavailable()
      validate()
      const reply = await api(
        '/tools/execute/proxy',
        {
          connected_account_id: account,
          endpoint,
          method,
          body,
        },
        'POST',
        dispatch,
      )
      after(dispatch)
      checkStatus(reply.status, dispatch)
      const data = reply.data
      if ((reply.status === 202 || reply.status === 204) && (data == null || data === '')) return {}
      if (data?.error || data?.ok === false || data?.success === false) unavailable()
      if (data == null || data === '' || data.errors?.length) {
        if (dispatch) uncertain()
        unavailable()
      }
      return data
    }
    async function execute(tool, version, args, dispatch = true) {
      if (
        typeof tool !== 'string' ||
        !/^[A-Z0-9_]{3,140}$/.test(tool) ||
        !tool.startsWith(app.toUpperCase() + '_') ||
        typeof version !== 'string' ||
        !/^\d{8}_\d+$/.test(version) ||
        !args ||
        typeof args !== 'object' ||
        Array.isArray(args)
      )
        unavailable()
      validate()
      const result = await api(
        '/tools/execute/' + tool,
        {
          connected_account_id: account,
          user_id: owner(user),
          version,
          arguments: args,
        },
        'POST',
        dispatch,
      )
      after(dispatch)
      if (result.data?.error || result.data?.ok === false || result.data?.success === false) unavailable()
      if (result.successful !== true || result.data == null || result.data.errors?.length) {
        if (dispatch) uncertain()
        unavailable()
      }
      return result.data
    }
    validate()
    return { validate, proxy, execute }
  }

  async function authorized(user, room, app, accountId) {
    const ids = await ownedIds(user, room, app)
    if (accountId == null && ids.length !== 1)
      throw Object.assign(new Error('Choose a connected account.'), { code: 'ACCOUNT_REQUIRED' })
    const selected = accountId ?? ids[0]
    if (!ids.includes(selected)) unavailable()
    return pinned(user, room, app, selected)
  }

  async function free(user, room, slots, fingerprint) {
    const { proposed, windows } = proposedWindows(slots)
    const ids = await ownedIds(user, room, 'googlecalendar')
    if (
      !ids.length ||
      (ids.length > 1 && !fingerprint) ||
      (fingerprint !== undefined && fingerprint !== hash(JSON.stringify(ids)))
    )
      unavailable()
    const calendars = ids.map((account) => pinned(user, room, 'googlecalendar', account))
    const busy = []
    for (const window of windows) {
      const body = {
        items: [{ id: 'primary' }],
        timeMin: new Date(window.start).toISOString(),
        timeMax: new Date(window.end).toISOString(),
      }
      const ranges = await Promise.all(
        calendars.map(async (calendar) => {
          const data = await calendar.proxy(
            'https://www.googleapis.com/calendar/v3/freeBusy',
            body,
            'POST',
            false,
          )
          return calendarRanges(data, window)
        }),
      )
      // A disconnect during another account's request invalidates the combined result.
      for (const calendar of calendars) calendar.validate()
      for (const intervals of ranges) busy.push(...intervals)
    }
    return proposed.map(
      (slot) => !busy.some((interval) => interval.start < slot.end && interval.end > slot.start),
    )
  }

  async function count(user, room, app, accountId) {
    if (app !== 'github' && app !== 'gmail') throw new Error('Unsupported private count.')
    const { proxy } = await authorized(user, room, app, accountId)
    const read = (endpoint, body) => proxy(endpoint, body, body ? 'POST' : 'GET', false)
    const result =
      app === 'github'
        ? (
            await read('https://api.github.com/graphql', {
              query:
                'query { search(type: ISSUE, query: "is:issue is:open author:@me", first: 1) { issueCount } }',
            })
          ).data?.search?.issueCount
        : (await read('https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX?fields=messagesUnread'))
            .messagesUnread
    if (!Number.isSafeInteger(result) || result < 0) unavailable()
    return result
  }

  async function lookup(user, room, { app, resource }, select, accountId) {
    if (!slug(app) || ['googlecalendar', 'gmail', 'github'].includes(app)) unavailable()
    const { execute, validate } = await authorized(user, room, app, accountId)
    const { items } = await api(
      '/tools?' + new URLSearchParams({ toolkit_slug: app, tags: 'readOnlyHint', limit: 100 }),
    )
    validate()
    if (!Array.isArray(items)) unavailable()
    const options = items.filter((t) => eligible(t, app, resource)).slice(0, 8)
    if (!options.length) return 'This app has no supported read-only list for that request.'
    const pick = await select({ app, resource, choices: options.map((t) => t.slug) })
    if (!Number.isInteger(pick) || pick < 0 || pick >= options.length)
      return 'I couldn’t choose a safe lookup. Try naming one app and one type of item.'
    const tool = options[pick]
    const data = await execute(tool.slug, tool.version, {}, false)
    return privateList(data, resource)
  }
  return {
    manage,
    free,
    count,
    lookup,
    contextIntent: (text) => contextIntent(text, names),
    context: (user, room, query, options) =>
      privateContext(user, room, query, options, { guard, api, pinned }),
    authorized,
    intent: (text) => lookupIntent(text, names),
    known: (slug) => directory.has(slug),
  }
}
