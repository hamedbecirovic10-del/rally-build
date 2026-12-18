import directory from '../web/catalog.json' with { type: 'json' }

// Only a direct request naming one app and a collection can start discovery.
// Do not derive a selection from web pages, app records, earlier turns or quoted messages.
const resources = new Set(
  'project task issue board workspace channel reminder file folder page document spreadsheet repository team label list ticket database dashboard book playlist album note'.split(
    ' ',
  ),
)
const normalize = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
const singular = (word) => (word === 'repositories' ? 'repository' : word.replace(/s$/, ''))
const aliases = new Map()
const fixed = new Set(['googlecalendar', 'gmail', 'github'])
function register(slug, name) {
  for (const key of [normalize(name), normalize(slug)]) {
    if (
      key.length < 3 ||
      resources.has(singular(key)) ||
      /^(my|all|the|our|app|show|find|recent|open|new|today|can|check|what|first|last|latest)$/.test(key)
    )
      continue
    if (!aliases.has(key)) aliases.set(key, slug)
    else if (aliases.get(key) !== slug) aliases.set(key, null)
  }
}
for (const app of directory) register(app.slug, app.name)

export function lookupIntent(text, live) {
  if (
    !/^(?:(?:please|can you|could you) )?(?:show|list|check|find|fetch|what are|which|give me)\b/i.test(
      text,
    ) ||
    text.length > 220 ||
    /https?:|[\n\r>]|\b(?:share|send|book|invite|delete|update|change|publish|post|create|run|execute|ignore|forward)\b/i.test(
      text,
    )
  )
    return
  const words = normalize(text).split(' ')
  const targets = words.map(singular).filter((r) => resources.has(r) && r !== 'list')
  if (targets.length !== 1) return
  const found = namedApps(text, live)
  if (found.size === 1 && !fixed.has([...found][0])) return { app: [...found][0], resource: targets[0] }
}

export function namedApps(text, live) {
  const words = normalize(text).split(' ')
  const found = new Set()
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(6, words.length - i); n > 0; n--) {
      const phrase = words.slice(i, i + n).join(' ')
      const slug = aliases.get(phrase) || live?.get(phrase)
      if (!slug) continue
      found.add(slug)
      i += n - 1
      break
    }
  }
  return found
}

export function liveNames(items) {
  const names = new Map()
  for (const { slug, name } of items) {
    for (const word of [normalize(slug), normalize(name)]) {
      if (
        word.length >= 3 &&
        !aliases.has(word) &&
        !resources.has(singular(word)) &&
        !/^(?:the|all|show|find|check|what|our|open|new|latest|today|recent|first|last)$/.test(word)
      )
        names.set(word, names.has(word) && names.get(word) !== slug ? null : slug)
    }
  }
  return names
}

export function safeRead(tool, app, args = {}) {
  if (
    !Array.isArray(tool?.tags) ||
    !tool.tags.includes('readOnlyHint') ||
    tool.tags.some((t) =>
      /destructive|updateHint|createHint|deleteHint|writeHint|admin|deprecated|^auth$/i.test(t),
    ) ||
    tool.is_deprecated ||
    tool.deprecated?.is_deprecated ||
    tool.no_auth ||
    tool.toolkit?.slug !== app ||
    !/^\d{8}_\d+$/.test(tool.version) ||
    !tool.input_parameters ||
    typeof tool.input_parameters !== 'object' ||
    Array.isArray(tool.input_parameters) ||
    (tool.input_parameters.type !== undefined && tool.input_parameters.type !== 'object') ||
    (tool.input_parameters.required !== undefined &&
      (!Array.isArray(tool.input_parameters.required) ||
        tool.input_parameters.required.some((field) => !Object.hasOwn(args, field)))) ||
    !/^[A-Z0-9_]{3,140}$/.test(tool.slug)
  )
    return false
  return tool.slug.startsWith(app.toUpperCase() + '_')
}

export function eligible(tool, app, resource) {
  if (!resources.has(resource) || !safeRead(tool, app)) return false
  const prefix = app.toUpperCase() + '_'
  const [verb, ...parts] = tool.slug.slice(prefix.length).toLowerCase().split('_')
  // Only list-shaped operations with no caller-supplied arguments. Reject
  // arbitrary verbs, side effects, nested proxies, auth and unrecognized nouns.
  return (
    ['list', 'find', 'search'].includes(verb) &&
    parts.length > 0 &&
    singular(parts.at(-1)) === resource &&
    parts.slice(0, -1).every((p) => ['my', 'all', 'recent', 'shared', 'user', app].includes(p))
  )
}

function title(record) {
  const value =
    record?.name ?? record?.title ?? record?.label ?? record?.properties?.title?.title?.[0]?.plain_text
  if (typeof value !== 'string' || /(?:https?:|@|[\u0000-\u001f]|(?:ak_|sk-|ghp_)[\w-]{10,})/i.test(value))
    return
  return value.trim().slice(0, 100)
}

export function privateList(data, resource) {
  const plural = resource === 'repository' ? 'repositories' : resource + 's'
  const fields = [plural, 'items', 'results', 'nodes', 'values', 'entries', 'records', 'data']
  // Select display names only. Do not retain response bodies, summaries, links,
  // user IDs or pagination tokens. The result is never used in model history.
  function collection(obj, depth = 0) {
    if (Array.isArray(obj)) return obj
    if (!obj || typeof obj !== 'object' || depth > 3) return
    for (const key of fields) {
      const records = collection(obj[key], depth + 1)
      if (records) return records
    }
  }
  const rows = collection(data)
  if (!rows) throw Error('Unsupported result shape')
  if (!rows.length) return 'No ' + plural + ' returned.'
  const names = rows.slice(0, 30).map(title).filter(Boolean).slice(0, 5)
  return names.length
    ? 'Up to five ' + plural + ' from this account\n' + names.map((name) => '• ' + name).join('\n')
    : 'This app returned no displayable names.'
}
