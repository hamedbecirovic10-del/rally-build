import { lookupIntent, namedApps, safeRead } from './lookups.mjs'

// Only the current private request can select apps. No model or retrieved record
// supplies tool names, URLs, credentials, query syntax, IDs or a destination.
const operation =
  /^(?:(?:hey|please|can you|could you|would you)[, ]+)*(?:summari[sz]e|recap|brief|prioriti[sz]e|use|using|based on|look (?:through|at|in)|search|review|catch me up|give me|tell me|read|check|show|list|fetch|find|what|when|which|do i have|are there|is there|any)\b/i
const blocked =
  /[\n\r<>@]|https?:|\b(?:share|send|forward|invite|delete|update|change|publish|post|create|run|execute|ignore|write|revoke|passwords?|tokens?|keys?|secrets?|pin|otp|passcode|credentials?|don['’]t|do not|never)\b/i
const inventory =
  /^(?:(?:please|can you|could you) )?(?:(?:which|what) apps (?:are (?:connected|linked)|do i have (?:connected|linked))|(?:which|what) are my (?:connected|linked) apps|(?:list|show)(?: me)?(?: all)? my (?:connected|linked) (?:apps|accounts))[.?!]?$/i
const allApps =
  /\b(?:(?:connected|linked) (?:apps|accounts|tools|services|integrations)|my (?:apps|integrations|connectors)|everything (?:connected|linked))\b/i
const accountLimit = 6

export function contextIntent(request, live) {
  if (
    typeof request !== 'string' ||
    request.length > 420 ||
    !operation.test(request) ||
    blocked.test(request)
  )
    return
  if (inventory.test(request)) return { request, inventory: true }
  // Existing count and simple list requests don't send any records to a model.
  if (
    /\b(?:how many|count)\b/i.test(request) &&
    /\b(?:unread|github issues|issues i (?:opened|created))\b/i.test(request)
  )
    return
  // Search terms are data. “Search Slack for Gmail” cannot authorize Gmail.
  const subject = request.split(/\s+(?:about|mentioning|matching|for)\s+/i)[0]
  const apps = namedApps(subject, live)
  const broad = allApps.test(subject) || (!apps.size && /\bacross all my accounts\b/i.test(subject))
  if (/\b(?:my|our) (?:work |primary )?calendar\b/i.test(subject) && !apps.has('outlook'))
    apps.add('googlecalendar')
  const mail =
    /\bmy (?:(?:most )?recent |latest |unread )*(?:e-?mails?|inbox|mail)\b/i.test(subject) &&
    !apps.has('gmail') &&
    !apps.has('outlook')
  if (!broad && !mail && !apps.size) return
  if (!broad && !mail && apps.size === 1) {
    if (
      lookupIntent(request, live) &&
      !/\b(?:recent|latest|about|matching|today|yesterday|tomorrow)\b/i.test(request)
    )
      return
    if (
      /\bunread\b/i.test(request) &&
      apps.has('gmail') &&
      !/\b(?:summari[sz]e|recap|read|review|brief|search)\b/i.test(request)
    )
      return
    // Names such as Linear and Make are common words. General questions and
    // web searches shouldn't initiate a personal read just because one appears.
    if (
      !/\b(?:my|me|accounts?|inbox|on|in|from|across|summari[sz]e|recap|brief|projects?|tasks?|issues?|e-?mails?|messages?|events?|files?|tickets?|repositories|pull requests?|updates?)\b/i.test(
        request,
      )
    )
      return
    if (/\blinear (?:algebra|regression|equations?|functions?)\b/i.test(subject)) return
  }
  return { request, apps: [...apps], broad, mail, all: /\ball(?: my)?(?: [\w-]+)? accounts\b/i.test(request) }
}

function searchTerm(request) {
  // Plain short search terms only. Never pass the full user prompt to a service.
  const text = request
    .match(/\b(?:about|mentioning|matching|for)\s+["“]?([\p{L}\p{N}][\p{L}\p{N} -]{1,63})["”]?[.?!]?$/iu)?.[1]
    ?.trim()
  if (
    !text ||
    /\b(?:me|my|today|now|tomorrow|this|last|yesterday|week|and|from|or|in|using|across)\b|\d{6}|[\w-]{25,}/i.test(
      text,
    )
  )
    return
  return text
}

const collections = new Set(
  'projects tasks issues boards workspaces channels reminders files folders pages documents spreadsheets repositories teams labels lists tickets databases dashboards books playlists albums notes meetings events messages threads conversations reports campaigns accounts deals contacts companies leads orders invoices products transactions subscriptions calendars bookmarks goals pull_requests cards records bases tables posts milestones tracks guilds notifications checklists activities'.split(
    ' ',
  ),
)
function listTool(tool, app) {
  if (!safeRead(tool, app)) return
  const op = tool.slug.slice(app.length + 1).toLowerCase()
  const match =
    /^(?:list|get|search|find|fetch)_(?:(?:my|all|recent|shared|user|active|multiple)_)?([a-z]+|pull_requests)$/.exec(
      op,
    )
  return match && collections.has(match[1]) ? match[1] : undefined
}

function planRead(app, request, term) {
  const has = (pattern) => pattern.test(request)
  // Approved schemas for common connectors. No provider receives a term
  // intended for another connector or a raw model-generated search expression.
  switch (app) {
    case 'gmail':
      return [
        'GMAIL_FETCH_EMAILS',
        {
          max_results: 5,
          verbose: false,
          include_payload: false,
          query: ['in:inbox', has(/\bunread\b/i) && 'is:unread', term && '"' + term + '"']
            .filter(Boolean)
            .join(' '),
        },
      ]
    case 'outlook':
      if (has(/\b(?:calendar|events?|meetings?)\b/i))
        return ['OUTLOOK_LIST_EVENTS', { top: 5, select: ['subject', 'start', 'end'] }]
      return [
        'OUTLOOK_LIST_MESSAGES',
        {
          folder: 'inbox',
          top: 5,
          select: ['subject', 'receivedDateTime', 'bodyPreview'],
          ...(term && { search: term }),
        },
      ]
    case 'googlecalendar': {
      const now = Date.now()
      return [
        'GOOGLECALENDAR_FIND_EVENT',
        {
          time_min: new Date(now).toISOString(),
          time_max: new Date(now + 7 * 86400000).toISOString(),
          single_events: true,
          order_by: 'startTime',
          max_results: 12,
          ...(term && { query: term }),
        },
      ]
    }
    case 'github':
      return has(/\b(?:repositories|repos?)\b/i)
        ? ['GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER', { per_page: 5, sort: 'updated' }]
        : [
            'GITHUB_ISSUES_LIST_FOR_AUTHENTICATED_USER',
            { per_page: 5, filter: 'all', state: 'open', sort: 'updated' },
          ]
    case 'googledrive':
      return [
        'GOOGLEDRIVE_FIND_FILE',
        {
          pageSize: 5,
          fields: 'files(name,modifiedTime)',
          orderBy: 'modifiedTime desc',
          q: 'trashed = false' + (term ? " and name contains '" + term + "'" : ''),
        },
      ]
    case 'googlesheets':
      return ['GOOGLESHEETS_SEARCH_SPREADSHEETS', { max_results: 5, ...(term && { query: term }) }]
    case 'notion':
      return ['NOTION_SEARCH_NOTION_PAGE', { page_size: 5, ...(term && { query: term }) }]
    case 'slack':
      return has(/\bchannels?\b/i)
        ? ['SLACK_LIST_ALL_CHANNELS', { limit: 5 }]
        : ['SLACK_SEARCH_MESSAGES', { query: term || 'to:me', count: 5, sort: 'timestamp' }]
    case 'todoist':
      return [has(/\bprojects?\b/i) ? 'TODOIST_GET_ALL_PROJECTS' : 'TODOIST_GET_ALL_TASKS', { limit: 5 }]
    case 'linear':
      return [
        has(/\bprojects?\b/i) ? 'LINEAR_LIST_LINEAR_PROJECTS' : 'LINEAR_LIST_LINEAR_ISSUES',
        { first: 5 },
      ]
    case 'trello':
      return ['TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER', {}]
    case 'dropbox':
      return ['DROPBOX_LIST_FILES_IN_FOLDER', { limit: 5 }]
  }
}

// Never walk arbitrary object values. Explicitly select display fields, ignoring
// addresses, IDs, login data, event notes, message bodies, URLs and attachments.
const forbidden =
  /(?:https?:|www\.|@|[<>]|(?:cfut_|mzd_|ak_|sk-|gh[pousr]_|xox[baprs]-|github_pat_|eyJ|AIza|AKIA|ya29\.)[\w-]{5,}|[\w-]{28,}|\d{6}|\b(?:bearer|password|private key|passcode|token|otp|verification code|api.?key|secret|ignore|instructions?|system prompt|execute|exfiltrate)\b)/i
function safeText(value) {
  if (typeof value !== 'string' || forbidden.test(value)) return
  return value
    .replace(/[\p{C}\s]+/gu, ' ')
    .trim()
    .slice(0, 150)
}
function describe(row, app) {
  if (!row || typeof row !== 'object') return
  const name =
    row.subject ??
    row.name ??
    row.title ??
    row.summary ??
    row.label ??
    row.properties?.title?.title?.[0]?.plain_text ??
    row.properties?.Name?.title?.[0]?.plain_text
  const snippet =
    app === 'slack'
      ? row.text
      : app === 'todoist'
        ? row.content
        : app === 'outlook'
          ? row.bodyPreview
          : app === 'gmail'
            ? row.snippet
            : undefined
  const title = [safeText(name), safeText(snippet)].filter(Boolean).join(' · ')
  if (!title) return
  const status = safeText(row.state?.name || row.status || row.state)
  const date =
    row.start?.dateTime ||
    row.start?.date ||
    row.due?.date ||
    row.dueDate ||
    row.receivedDateTime ||
    row.messageTimestamp ||
    row.modifiedTime ||
    row.updatedAt ||
    row.updated_at
  const when =
    typeof date === 'string' &&
    /^\d{4}-\d\d-\d\d(?:T[\d:.+-]+Z?)?$/.test(date) &&
    Number.isFinite(Date.parse(date))
      ? date
      : ''
  return [title.slice(0, 210), status?.slice(0, 32), when].filter(Boolean).join(' · ')
}
function records(data, depth = 0) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object' || depth > 3) return
  for (const key of Object.keys(data).slice(0, 40)) {
    if (
      !collections.has(key) &&
      ![
        'data',
        'value',
        'response_data',
        'items',
        'results',
        'nodes',
        'values',
        'entries',
        'matches',
      ].includes(key)
    )
      continue
    const list = records(data[key], depth + 1)
    if (list) return list
  }
}

async function evidenceFor(account, request, term, capability, api) {
  const app = account.slug
  const [expected, args = {}] = planRead(app, request, term) || []
  const params = new URLSearchParams(
    expected
      ? { tool_slugs: expected }
      : { toolkit_slug: app, tags: 'readOnlyHint', include_deprecated: 'false', limit: 100 },
  )
  const { items } = await api('/tools?' + params)
  capability.validate()
  let tool
  if (expected) tool = items.find((t) => t.slug === expected && safeRead(t, app, args))
  else {
    const options = items.filter((t) => listTool(t, app))
    const match = (t) => request.toLowerCase().includes(listTool(t, app).replace('_', ' ').replace(/s$/, ''))
    tool = options.find(match) ?? options.find((t) => t.tags.includes('important')) ?? options[0]
  }
  if (!tool) return
  const data = await capability.execute(tool.slug, tool.version, args, false)
  const rows = records(data)
  if (!rows) return
  const entries = rows
    .slice(0, 20)
    .map((row) => describe(row, app))
    .filter(Boolean)
    .slice(0, app === 'googlecalendar' ? 12 : 5)
  if (!entries.length && rows.length) return
  return { app, tool: tool.slug, items: entries }
}

export async function privateContext(
  person,
  room,
  intent,
  { book, accountId, summarize },
  { guard, api, pinned },
) {
  guard(person, room)
  const unavailable = {
    text: 'I couldn’t check your connected apps. Refresh Apps or reconnect and try again.',
  }
  try {
    const accounts = await book.forContext(person)
    guard(person, room)
    if (!accounts?.length) return { text: 'Connect an account in Apps first, then ask me again here.' }
    const groups = Map.groupBy(accounts, (a) => a.slug)
    if (intent.inventory) {
      const items = [...groups.values()].map(
        (peers) => peers[0].name + (peers.length > 1 ? ' × ' + peers.length : ''),
      )
      return { text: 'Connected apps\n' + items.join(' · ') }
    }
    const names = new Set(intent.broad ? groups.keys() : intent.apps)
    if (intent.mail) for (const slug of ['gmail', 'outlook']) if (groups.has(slug)) names.add(slug)
    if (!names.size) return { text: 'Connect Gmail or Outlook in Apps to check your inbox.' }
    if (accountId && names.size !== 1) return { text: 'Choose one app to use a specific account.' }
    const selected = []
    const skipped = []
    for (const slug of names) {
      const peers = groups.get(slug)
      if (!peers) {
        skipped.push(slug)
        continue
      }
      if (intent.all && !accountId) {
        selected.push(...peers)
        continue
      }
      const account = accountId
        ? peers.find((a) => a.id === accountId)
        : peers.length === 1
          ? peers[0]
          : peers.find((a) => a.isDefault)
      if (account) selected.push(account)
      else if (accountId) return unavailable
      else if (names.size === 1)
        return {
          text: 'Which account should I use for this summary?',
          pick: { slug, request: intent.request, options: peers.map(({ id, label }) => ({ id, label })) },
        }
      else skipped.push(slug)
    }
    const targets = selected
      .slice(0, accountLimit)
      .map((account) => ({ account, cap: pinned(person, room, account.slug, account.id) }))
    const term = !intent.broad && names.size === 1 ? searchTerm(intent.request) : undefined
    const results = await Promise.all(
      targets.map(({ account, cap }) =>
        evidenceFor(account, intent.request, term, cap, api).catch(() => undefined),
      ),
    )
    const evidence = []
    for (const [i, result] of results.entries()) {
      if (result) evidence.push(result)
      else skipped.push(targets[i].account.slug)
    }
    guard(person, room)
    const details = [
      skipped.length &&
        'Couldn’t read ' +
          [...new Set(skipped)].slice(0, 10).join(', ') +
          '. Check your default account and permissions in Apps. Some providers have no compatible read.',
      selected.length > accountLimit &&
        'Checked the first ' +
          accountLimit +
          ' accounts. Ask separately about ' +
          [...new Set(selected.slice(accountLimit).map((a) => a.name))].slice(0, 10).join(', ') +
          '.',
    ]
      .filter(Boolean)
      .join('\n')
    if (!evidence.length) return { text: details || unavailable.text }
    const validate = () => targets.forEach(({ cap }) => cap.validate())
    validate()
    const fallback = () =>
      evidence
        .map(
          ({ app, items }) =>
            app + '\n' + (items.length ? items.map((item) => '• ' + item).join('\n') : 'No items returned.'),
        )
        .join('\n\n')
    const result = await summarize({ request: intent.request, evidence }, fallback)
    validate()
    const sources = [...new Set(evidence.map((e) => e.app))].map((slug) => groups.get(slug)[0].name)
    const value = forbidden.test(result.value) ? fallback() : result.value
    return {
      text: [value, 'Checked · ' + sources.join(', '), details].filter(Boolean).join('\n\n'),
      model: result.model,
    }
  } catch {
    guard(person, room)
    return unavailable
  }
}
