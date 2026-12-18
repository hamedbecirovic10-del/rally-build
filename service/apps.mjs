import { lookupIntent, liveNames, eligible, privateList } from './lookups.mjs'
import { hash } from './ledger.mjs'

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

function owner(user) {
  if (typeof user !== 'string' || !user.trim()) throw new Error('Sign in to manage apps.')
  return 'rally_' + hash(user)
}

function unavailable() {
  throw new Error('Could not verify the connected app. Check your connection and try again.')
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
  return {
    slug: item.slug,
    name: LABELS.get(item.slug) || String(item.name || item.slug).slice(0, 100),
    connectable:
      item.enabled !== false &&
      !item.no_auth &&
      !item.is_no_auth &&
      !item.meta?.isNoAuth &&
      !item.deprecated?.is_deprecated,
  }
}

export function createApps({ guard, env = process.env, transport = fetch }) {
  const key = env.COMPOSIO_API_KEY?.trim()
  let catalogCache
  let directory = new Map()
  let names
  const revoked = new Set()

  async function api(path, body, method = body ? 'POST' : 'GET') {
    if (!key) throw new Error('App connections are disabled.')
    try {
      const result = await transport(BASE + path, {
        method,
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(9000),
        redirect: 'error',
      })
      if (!result.ok) unavailable()
      if (result.status === 204) return {}
      const payload = await result.json()
      if (!payload || payload.error || payload.success === false || payload.successful === false)
        unavailable()
      return payload
    } catch {
      // Never pass through provider error bodies, OAuth URLs, user data or API keys.
      unavailable()
    }
  }

  async function session(uid) {
    const { session_id } = await api('/tool_router/session', { user_id: uid })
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
    return pages('/connected_accounts', { user_ids: uid, statuses: 'ACTIVE' }, (entry) => {
      const app = entry?.toolkit?.slug
      if (
        !id(entry?.id) ||
        !slug(app) ||
        entry.user_id !== uid ||
        entry.status !== 'ACTIVE' ||
        entry.is_disabled ||
        entry.auth_config?.is_disabled ||
        (entry.experimental?.account_type || 'PRIVATE') !== 'PRIVATE'
      )
        return
      return { id: entry.id, slug: app, name: LABELS.get(app) || directory.get(app) || app }
    })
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
    if (action === 'connections')
      return { configured: true, accounts: (await accounts(uid)).filter((item) => !revoked.has(item.id)) }
    if (action === 'connect' && slug(body.slug)) {
      const root = await session(uid)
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
      if (!target) unavailable()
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

  // Account IDs are resolved server-side from current ownership, never accepted from an agent.
  async function connection(user, room, app, fingerprint) {
    guard(user, room)
    const owned = (await accounts(owner(user))).filter((item) => item.slug === app)
    if (owned.length !== 1) throw new Error('Connect exactly one account for this app.')
    const account = owned[0].id
    if (fingerprint && fingerprint !== hash(JSON.stringify([account]))) unavailable()
    const validate = () => {
      guard(user, room)
      if (revoked.has(account)) unavailable()
    }
    validate()
    return { account, validate }
  }

  async function reader(user, room, app, fingerprint) {
    const { account, validate } = await connection(user, room, app, fingerprint)
    return async (endpoint, body) => {
      validate()
      const reply = await api('/tools/execute/proxy', {
        connected_account_id: account,
        endpoint,
        method: body ? 'POST' : 'GET',
        body,
      })
      validate()
      if (reply.status !== 200 || !reply.data || reply.data.error || reply.data.errors?.length) unavailable()
      return reply.data
    }
  }

  async function free(user, room, slots, fingerprint) {
    const { proposed, windows } = proposedWindows(slots)
    const read = await reader(user, room, 'googlecalendar', fingerprint)
    const busy = []
    for (const window of windows) {
      const data = await read('https://www.googleapis.com/calendar/v3/freeBusy', {
        items: [{ id: 'primary' }],
        timeMin: new Date(window.start).toISOString(),
        timeMax: new Date(window.end).toISOString(),
      })
      busy.push(...calendarRanges(data, window))
    }
    return proposed.map(
      (slot) => !busy.some((interval) => interval.start < slot.end && interval.end > slot.start),
    )
  }

  async function count(user, room, app) {
    if (app !== 'github' && app !== 'gmail') throw new Error('Unsupported private count.')
    const read = await reader(user, room, app)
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

  async function lookup(user, room, { app, resource }, select) {
    if (!slug(app) || ['googlecalendar', 'gmail', 'github'].includes(app)) unavailable()
    const { account, validate } = await connection(user, room, app)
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
    validate()
    const result = await api('/tools/execute/' + tool.slug, {
      connected_account_id: account,
      user_id: owner(user),
      version: tool.version,
      arguments: {},
    })
    validate()
    if (result.successful !== true || !result.data || result.data.error) unavailable()
    return privateList(result.data, resource)
  }
  return {
    manage,
    free,
    count,
    lookup,
    intent: (text) => lookupIntent(text, names),
    known: (slug) => directory.has(slug),
  }
}
