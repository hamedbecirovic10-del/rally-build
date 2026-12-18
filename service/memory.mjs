import { check, line } from './ledger-core.mjs'
import { personal } from './choices.mjs'
import { actionIntent } from './actions.mjs'
import { scrub } from './reasoning.mjs'

// The compact pack and its receipts are for the isolated, synthetic demo.
// Normal chat uses this index to find candidates for context.mjs, never as
// authority for a message, task state or disclosure to another audience.
export const CONTEXT_LIMIT = 3200
const privateCount =
  /unread (?:gmail|e-?mail|inbox)|unread messages?.*gmail|gmail.*unread|github issues|issues i (?:opened|created)/i
const appCommand = (text) => privateCount.test(text) || !!actionIntent(text)
const privateControl = (text) => appCommand(text) || Object.keys(personal(text)).length > 0

export function safeUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 1500) return
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
    const address = url.origin + url.pathname
    return scrub(address) === address ? address : undefined
  } catch {
    return
  }
}

// Keep credentials and signed query strings out of historical passages,
// including cases where a token would straddle an excerpt boundary.
export function historyText(value) {
  return scrub(value)
    .replace(/https?:\/\/[^\s<>"\]]+/giu, (raw) => {
      if (!/[?#@]/.test(raw)) return raw
      return safeUrl(raw) || '[redacted]'
    })
    .replace(/\b(password|access[_ -]?token|api[_ -]?key)\s*[:=]\s*["']?[^\s"']+/gi, '$1 [redacted]')
}

const skip = new Set(
  'a about after again all also am an and any are as ask at be been before both but by can could did do does done for from get go had has have he help her here him his how i if in into is it its just know last let like look make me mine more my need new no not of on or our out please post rally re recap remember said say see she should so some still summarize tell than that the their them then there these they this time to tomorrow too us was we were what when where which who why will with would yes you your yesterday message messages chat conversation give show find earlier decided discuss discussed mention mentioned recall search give using about now over up down think want would going just shared anything may btw ok okay thanks great'.split(
    ' ',
  ),
)
const aliases = new Map([
  ['tickets', 'ticket'],
  ['reservations', 'reservation'],
  ['booked', 'booking'],
  ['meetup', 'meet'],
  ['meeting', 'meet'],
  ['meetings', 'meet'],
  ['ferries', 'ferry'],
  ['lodging', 'hotel'],
  ['accommodation', 'hotel'],
  ['staying', 'stay'],
  ['flights', 'flight'],
  ['trains', 'train'],
  ['meals', 'meal'],
  ['restaurants', 'restaurant'],
  ['plans', 'plan'],
  ['tasks', 'task'],
  ['decisions', 'decision'],
  ['spending', 'budget'],
  ['costs', 'cost'],
  ['priced', 'price'],
  ['slides', 'slide'],
  ['presenting', 'present'],
  ['presents', 'present'],
  ['keys', 'key'],
  ['dates', 'date'],
  ['bringing', 'bring'],
  ['brought', 'bring'],
  ['packed', 'pack'],
  ['packing', 'pack'],
  ['rains', 'rain'],
  ['raining', 'rain'],
  ['agreed', 'decision'],
  ['deadlines', 'deadline'],
  ['owners', 'owner'],
])
// Limited query expansion for common planning vocabulary. These matches
// are explicitly identified so they cannot be mistaken for literal hits.
const related = new Map([
  ['stay', ['hotel', 'hostel', 'apartment', 'cottage', 'cabin', 'airbnb']],
  ['hotel', ['stay', 'hostel', 'apartment', 'cottage', 'cabin', 'airbnb']],
  ['restaurant', ['dinner', 'lunch', 'cafe', 'meal']],
  ['meal', ['dinner', 'lunch', 'breakfast', 'restaurant']],
  ['boat', ['ferry', 'ship']],
  ['deadline', ['due', 'submit', 'submission']],
  ['owner', ['assigned', 'responsible', 'owns']],
  ['price', ['cost', 'budget']],
  ['cost', ['price', 'budget']],
  ['venue', ['location', 'address']],
  ['location', ['venue', 'address']],
])
const normalize = (text) => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
function words(text) {
  const values = normalize(text).match(/[\p{L}\d]+/gu) || []
  return [
    ...new Set(
      values
        .filter((w) => w.length <= 60 && (w.length > 1 || /\d/.test(w)) && !skip.has(w))
        .map((w) => aliases.get(w) || w),
    ),
  ]
}
function tags(text) {
  const found = [...text.matchAll(/\[\[([^\]\n]{1,48})\]\]|#([\p{L}\d_-]{2,36})/gu)]
  return [
    ...new Set(
      found
        .map((m) => {
          const tag = normalize(m[1] || m[2])
            .trim()
            .replace(/[\s_-]+/g, '-')
          return aliases.get(tag) || tag
        })
        .filter(Boolean),
    ),
  ]
}
// Match normalized words while retaining offsets in the original message.
// Prefer a passage with multiple different query terms over the first hit.
export function focus(text, terms, max) {
  if (!terms.length) return 0
  const hits = []
  for (const match of text.matchAll(/[\p{L}\p{M}\d]+/gu)) {
    const word = normalize(match[0])
    const key = aliases.get(word) || word
    if (terms.includes(key)) hits.push({ key, pos: match.index })
  }
  let best = 0,
    count = 0
  const window = new Map()
  for (let left = 0, right = 0; left < hits.length; left++) {
    while (right < hits.length && hits[right].pos - hits[left].pos < max - 80) {
      const { key } = hits[right++]
      window.set(key, (window.get(key) || 0) + 1)
    }
    const { key, pos } = hits[left]
    if (window.size > count) {
      count = window.size
      best = pos
    }
    if (window.get(key) === 1) window.delete(key)
    else window.set(key, window.get(key) - 1)
  }
  return Math.min(Math.max(0, best - 50), text.length - max)
}
function passage(value, terms, max, offset) {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return { text }
  let start = offset ?? focus(text, terms, max)
  if (/[\uDC00-\uDFFF]/.test(text[start])) start--
  let end = start + max
  if (/[\uDC00-\uDFFF]/.test(text[end])) end--
  return { start, text: (start ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '') }
}
const excerpt = (text, max = 200) => passage(text, [], max).text
function classify(post, artifact) {
  if (artifact) return artifact.kind
  if (post.planId) return 'plan'
  if (post.bot) return 'answer'
  if (/^(?:@rally\s+)?(?:remember|decision)[: ]/i.test(post.text)) return 'decision'
  if (/^\s*@rally\b/i.test(post.text) || /\?\s*$/.test(post.text)) return 'question'
  return post.media?.length || /https?:\/\//.test(post.text) ? 'reference' : 'message'
}
function allowed(post, dest, exclude) {
  if (
    post.control ||
    post.actionId ||
    post.pick ||
    post.planId ||
    post.system ||
    post.media?.some((f) => f.voice)
  )
    return false
  if (dest && (post.media?.length || post.artifact)) return false
  // Only synthetic answers have a receipt. Keep generated summaries and
  // tool output out of the historical search index.
  if (post.bot) return !!post.memory && post.model === 'Local'
  return !exclude(post.text || '')
}
const sourceText = (post) => [post.text, ...(post.media || []).map((f) => f.name)].filter(Boolean).join(' ')
const scope = (room, dest, seq) => JSON.stringify(['memory-card', room, dest, seq])
function readPost(db, room, dest, row) {
  return dest ? db.open(room + dest + row.id, row.body) : JSON.parse(row.body)
}
function indexPost(db, room, dest, row, exclude) {
  const post = readPost(db, room, dest, row)
  if (!allowed(post, dest, exclude)) return
  const text = sourceText(post)
  if (!text.trim() || historyText(text) !== text || historyText(post.author || '') !== (post.author || ''))
    return
  const type = classify(post, row.kind ? row : null)
  const correction =
    type === 'message' && /\b(?:correction|update|changed|moved|instead|revised|actually)\b/i.test(text)
  const priority = correction
    ? 4
    : ({ decision: 4, task: 3, plan: 2, reference: 1, answer: -2, question: -1 }[type] ?? 0)
  const marked = tags(text)
  const terms = [...new Set([...marked, ...words(text)])]
  const card = {
    id: post.id,
    by: post.author,
    type,
    correction: correction || undefined,
    text: excerpt(text),
    sample: !!post.sample,
    topics: terms.filter((t) => /\p{L}/u.test(t)).slice(0, 18),
    marked: marked.slice(0, 6),
    plan: post.planId,
  }
  db.run(
    'INSERT INTO memory_cards VALUES(?,?,?,?,?,?,?)',
    row.seq,
    room,
    dest,
    post.time,
    priority,
    text.length,
    dest ? db.seal(scope(room, dest, row.seq), card) : JSON.stringify(card),
  )
  // Index the complete source, including text outside the preview. Private
  // keys are blind and scoped to this room AND this individual.
  const searchable = new Set([...terms, ...words(post.author || ''), type])
  const keys = [...searchable].map((term) => db.memoryTerm(room, dest, term))
  db.run(
    'INSERT OR IGNORE INTO memory_terms SELECT ?,?,value,? FROM json_each(?)',
    room,
    dest,
    row.seq,
    JSON.stringify(keys),
  )
}

// Catch up once per audience, including pre-existing rooms and imported chats.
// Sequence tracks ingestion. Source time tracks chronology for late imports.
function sync(db, room, dest, exclude, batches) {
  let through =
    db.one('SELECT through FROM memory_cursor WHERE room=? AND recipient=?', room, dest)?.through ?? 0
  const end = db.one('SELECT MAX(seq) AS n FROM posts WHERE room=? AND recipient=?', room, dest).n ?? 0
  while (through < end && batches-- > 0) {
    // A single public post can back twenty checklist rows. Index that post
    // once, then resolve each task independently in the live evidence graph.
    const rows = db.rows(
      `SELECT p.seq,p.id,p.body,(
        SELECT a.kind FROM artifacts a WHERE p.recipient='' AND a.room=p.room
        AND json_extract(a.source,'$.id')=p.id LIMIT 1
      ) AS kind FROM posts p WHERE p.room=? AND p.recipient=? AND p.seq>? AND p.seq<=? ORDER BY p.seq LIMIT 128`,
      room,
      dest,
      through,
      end,
    )
    if (!rows.length) break
    db.transaction(() => {
      for (const row of rows) indexPost(db, room, dest, row, exclude)
      through = rows.at(-1).seq
      db.run('INSERT OR REPLACE INTO memory_cursor VALUES(?,?,?)', room, dest, through)
    })
  }
}
function archive(
  db,
  room,
  dest,
  omit = '',
  exclude = dest ? privateControl : appCommand,
  batches = Infinity,
) {
  sync(db, room, dest, exclude, batches)
  const excluded = omit
    ? (db.one('SELECT seq FROM posts WHERE id=? AND room=? AND recipient=?', omit, room, dest)?.seq ?? -1)
    : -1
  const where = 'room=? AND recipient=? AND seq<>?'
  const params = [room, dest, excluded]
  const stats = db.one(
    'SELECT count(*) AS total,coalesce(sum(chars),0) AS chars FROM memory_cards WHERE ' + where,
    ...params,
  )
  const cache = new Map()
  function decode(row) {
    if (cache.has(row.seq)) return cache.get(row.seq)
    const details = dest ? db.open(scope(room, dest, row.seq), row.body) : JSON.parse(row.body)
    const card = { ...details, at: row.at, seq: row.seq, priority: row.priority }
    cache.set(row.seq, card)
    return card
  }
  function newest(n, offset = 0, important = false) {
    return db
      .rows(
        'SELECT * FROM memory_cards WHERE ' +
          where +
          (important ? ' AND priority>0 ORDER BY priority DESC,' : ' ORDER BY ') +
          'at DESC,seq DESC LIMIT ? OFFSET ?',
        ...params,
        n,
        offset,
      )
      .map(decode)
  }
  function hits(term, limit) {
    const key = db.memoryTerm(room, dest, term)
    return db
      .rows(
        'SELECT c.* FROM memory_terms t JOIN memory_cards c ON c.seq=t.seq ' +
          'WHERE t.room=? AND t.recipient=? AND t.term=? AND t.seq<>? AND c.room=t.room AND c.recipient=t.recipient ' +
          'ORDER BY c.priority DESC,c.at DESC,c.seq DESC LIMIT ?',
        room,
        dest,
        key,
        excluded,
        limit,
      )
      .map(decode)
  }
  // Two common words together can identify a much older, distinctive note.
  // Look for intersections in the index before applying the candidate cap.
  function intersections(keys) {
    const terms = new Map(keys.map((key) => [db.memoryTerm(room, dest, key), key]))
    return db
      .rows(
        'SELECT c.*,json_group_array(t.term) AS matched FROM memory_terms t JOIN memory_cards c ON c.seq=t.seq ' +
          'WHERE t.room=? AND t.recipient=? AND t.seq<>? AND t.term IN (' +
          keys.map(() => '?').join(',') +
          ') ' +
          'AND c.room=t.room AND c.recipient=t.recipient GROUP BY t.seq HAVING count(*)>1 ' +
          'ORDER BY count(*) DESC,c.priority DESC,c.at DESC,c.seq DESC LIMIT 40',
        ...params,
        ...terms.keys(),
      )
      .map((row) => ({ card: decode(row), terms: JSON.parse(row.matched).map((hash) => terms.get(hash)) }))
  }
  function byId(id) {
    const row = db.one(
      'SELECT c.* FROM memory_cards c JOIN posts p ON p.seq=c.seq AND p.room=c.room AND p.recipient=c.recipient WHERE c.room=? AND c.recipient=? AND p.id=?',
      room,
      dest,
      id,
    )
    return row ? decode(row) : null
  }
  function source(card) {
    const row = db.one(
      'SELECT id,body FROM posts WHERE room=? AND recipient=? AND seq=?',
      room,
      dest,
      card.seq,
    )
    return readPost(db, room, dest, row)
  }
  function quote(card, terms, max, ref) {
    const post = source(card)
    const records =
      !dest && (card.type === 'task' || card.type === 'decision')
        ? db.rows(
            "SELECT text,kind,done FROM artifacts WHERE room=? AND json_extract(source,'$.id')=? LIMIT 2",
            room,
            card.id,
          )
        : []
    const art = records.length === 1 && post.text.includes(records[0].text) ? records[0] : null
    const text = art?.text || sourceText(post)
    const done = art?.kind === 'task' ? (ref?.done ?? !!art.done) : undefined
    const prefix = done === undefined ? '' : done ? '[Done] ' : '[Open] '
    const part = passage(text, terms, max, ref?.start)
    return { body: prefix + part.text, start: part.start, done }
  }
  return { dest, stats, newest, hits, intersections, source, quote, byId }
}

// Retrieve direct hits first. A rare word carries more weight than a common
// topic. A second hop follows the same topic links shown on the map.
function search(store, query) {
  const keys = [...new Set([...tags(query), ...words(query)])].slice(0, 12)
  if (!keys.length && /\b(?:decided|decide)\b/i.test(query)) keys.push('decision')
  const found = new Map()
  const weights = new Map()
  let capped = false
  function match(card, key, why = 'match') {
    const item = found.get(card.seq) ?? {
      card,
      store,
      score: card.priority * 0.52,
      terms: [],
      why,
    }
    if (item.terms.includes(key)) return
    item.score += weights.get(key) + (card.marked.includes(key) ? 1.2 : 0)
    item.terms.push(key)
    found.set(card.seq, item)
  }
  for (const key of keys) {
    const hits = store.hits(key, 40)
    if (hits.length === 40) capped = true
    weights.set(key, 1 + Math.log(1 + (store.stats.total + 1) / (hits.length + 1)))
    for (const card of hits) match(card, key)
  }
  if (capped && keys.length > 1) {
    for (const { card, terms } of store.intersections(keys)) for (const key of terms) match(card, key)
  }
  if (![...found.values()].some((item) => item.card.priority >= 0)) {
    const alternatives = [...new Set(keys.flatMap((key) => related.get(key) || []))].slice(0, 8)
    for (const key of alternatives) {
      weights.set(key, 1)
      for (const card of store.hits(key, 10)) if (card.priority >= 0) match(card, key, 'related')
    }
  }
  // Distinguish references like "has the tickets" from mentions of ticket
  // prices, and favor actual times in questions about when to meet.
  for (const item of found.values()) {
    const text = normalize(item.card.text)
    if (/\b(?:when|time)\b/i.test(query) && /\b\d{1,2}(?::[0-5]\d|\s*[ap]m)\b/.test(text)) item.score += 1.5
    if (/\bwho\b/i.test(query) && /\b(?:has|have|got|owns|bringing|bring|will|responsible)\b/.test(text))
      item.score += 1.6
  }
  const direct = [...found.values()].sort(ranked)
  const links = new Map()
  const visited = new Set(keys)
  for (const { card } of direct.filter((r) => r.card.priority >= 0).slice(0, 3)) {
    for (const key of card.topics) {
      if (visited.size >= keys.length + 8) break
      if (visited.has(key) || key.length < 3) continue
      visited.add(key)
      const hits = store.hits(key, 12)
      for (const next of hits) {
        if (found.has(next.seq) || next.priority < 0 || !next.topics.includes(key)) continue
        const item = links.get(next.seq) ?? {
          card: next,
          store,
          score: next.priority * 0.3,
          terms: [],
          why: 'linked',
        }
        item.terms.push(key)
        item.score += 1 / hits.length + (card.marked.includes(key) || next.marked.includes(key) ? 2 : 0.25)
        links.set(next.seq, item)
      }
    }
  }
  const linked = [...links.values()].sort((a, b) => b.score - a.score || b.card.at - a.card.at)
  return { direct, linked }
}
const newestFirst = (a, b) => b.card.at - a.card.at || b.card.seq - a.card.seq
const ranked = (a, b) => b.score - a.score || newestFirst(a, b)

// Use the index for lookup only. Resolve the actual source in one bounded
// query, checking both audience and room again. Limit backfill work per live
// request. The public text search still covers posts awaiting indexing.
export function indexedMatches({ db, person, room, post, request, priv, localOnly, excludePublic }) {
  db.require(person, room)
  const dest = priv ? person : ''
  const exclude = priv ? localOnly || privateControl : excludePublic || appCommand
  const store = archive(db, room, dest, post.id, exclude, 4)
  const { direct, linked } = search(store, request)
  const hits = [...direct.slice(0, 16), ...linked.slice(0, 4)]
  if (!hits.length) return []
  const rows = db.rows(
    `SELECT seq,id,body FROM posts WHERE room=? AND recipient=? AND seq IN (${hits.map(() => '?').join(',')})`,
    room,
    dest,
    ...hits.map(({ card }) => card.seq),
  )
  const originals = new Map(rows.map((row) => [row.seq, row]))
  return hits.flatMap(({ card, terms, why }, rank) => {
    const row = originals.get(card.seq)
    if (!row || row.id !== card.id || row.id === post.id) return []
    const m = readPost(db, room, dest, row)
    if (m.id !== row.id || !allowed(m, dest, exclude)) return []
    return [{ m, terms, why, correction: !!card.correction, rank }]
  })
}

const primary = (why) => ['match', 'related', 'followup'].includes(why)
const quoteLength = (why) => (primary(why) ? 350 : 220)
// For "what time again?" reopen the actual prior sources. Never follow
// arbitrary IDs from text or from outside the current authorized stores.
function followup(stores, recent, query) {
  if (!/\b(?:when|what time|which day|where|who|that|there|those|them|it|again)\b/i.test(query)) return []
  if (
    words(query).some(
      (key) => !['date', 'day', 'place', 'location', 'name', 'exactly', 'repeat', 'remind'].includes(key),
    )
  )
    return []
  const previous = recent.find((item) => item.store === stores.at(-1))
  if (previous?.card.type !== 'answer') return []
  const refs = previous.store.source(previous.card).memory?.sources || []
  return refs
    .filter((ref) => primary(ref.why))
    .slice(0, 2)
    .flatMap((ref) => {
      const store = stores.find((s) => !!s.dest === ref.private)
      const card = store?.byId(ref.id)
      return card ? [{ card, store, why: 'followup', terms: [], start: ref.start }] : []
    })
}
// Suppress repeats before allocating slots. When previews are truncated the
// matching passages may differ, so compare those later at packing time.
function distinct(rows) {
  const seen = new Set()
  return rows.filter(({ store, card }) => {
    if (card.text.endsWith('…')) return true
    const key = JSON.stringify([store.dest, card.by, card.type, card.text])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
function pack(stores, query, currentPlan, existing) {
  const results = existing ? [existing] : stores.map((store) => search(store, query))
  const usable = (item) => item.card.type !== 'plan' || item.card.plan === currentPlan
  const hits = results
    .flatMap((r) => r.direct)
    .filter(usable)
    .sort(ranked)
  const exact = distinct(hits.filter((r) => r.card.priority >= 0))
  const literal = exact.filter((r) => r.why === 'match')
  const relevant = literal.length ? literal : exact
  const direct = relevant.filter(
    (r) => r.score >= relevant[0].score * 0.52 || r.terms.length >= relevant[0].terms.length,
  )
  const linked = distinct(
    results
      .flatMap((r) => r.linked)
      .filter(usable)
      .sort(ranked),
  )
  const recent = stores
    .flatMap((store) => store.newest(5).map((card) => ({ card, store, terms: [], why: 'recent' })))
    .filter(usable)
    .sort(newestFirst)
  const prior = direct.length ? [] : followup(stores, recent, query).filter(usable)
  const focused = direct.length || prior.length
  // Don't automatically send off-topic chatter with a focused lookup.
  // Keep the surrounding conversation for an open-ended recap or a follow-up.
  const topicWords = new Set(direct.slice(0, 2).flatMap(({ card }) => card.topics))
  const nearby = direct.length
    ? recent.filter(({ card }) => card.topics.some((word) => topicWords.has(word)))
    : recent
  const pinned = focused
    ? []
    : stores
        .flatMap((store) =>
          store.newest(6, 0, true).map((card) => ({ card, store, terms: [], why: 'saved' })),
        )
        .filter(usable)
        .sort(newestFirst)
  const candidates = [
    ...direct.slice(0, 4),
    ...prior,
    ...linked.slice(0, 2),
    ...nearby.slice(0, focused ? 2 : 3),
    ...(focused ? direct.slice(4, 6) : [...pinned.slice(0, 4), ...hits.slice(0, 2), ...recent.slice(3, 6)]),
  ]
  const chosen = []
  const seen = new Set()
  const textSeen = new Set()
  const messages = { evidence: [], ...(stores.some((s) => s.dest) ? { mine: [] } : {}) }
  for (const item of candidates) {
    const { card, store, terms, why } = item
    if (seen.has(card.seq)) continue
    seen.add(card.seq)
    const { body, start, done } = store.quote(card, terms, quoteLength(why), { start: item.start })
    const key = JSON.stringify([store.dest, card.by, body])
    if (textSeen.has(key)) continue
    textSeen.add(key)
    const context = store.dest ? messages.mine : messages.evidence
    const entry = { by: excerpt(String(card.by), 65), body, type: card.type, time: card.at }
    context.push(entry)
    if (JSON.stringify(messages).length > CONTEXT_LIMIT) {
      context.pop()
      continue
    }
    chosen.push({ ...item, entry, start, done })
    if (chosen.length >= 9) break
  }
  if (messages.mine)
    messages.mine = chosen
      .filter((item) => item.store.dest)
      .sort((a, b) => newestFirst(b, a))
      .map((item) => item.entry)
  const trace = {
    count: stores.reduce((n, s) => n + s.stats.total, 0),
    archiveChars: stores.reduce((n, s) => n + s.stats.chars, 0),
    contextChars: JSON.stringify(messages).length,
    limit: CONTEXT_LIMIT,
    sources: chosen.map(({ card, store, why, terms, start, done }) => ({
      id: card.id,
      private: !!store.dest,
      why,
      start,
      done,
      via: why === 'linked' || why === 'related' ? terms[0] : undefined,
    })),
  }
  return { messages, chosen, trace }
}
export function recall(db, person, room, priv, request, postId, policy = {}) {
  db.require(person, room)
  check(db.previewRoom?.(person, room), 'Preview unavailable.', 404)
  const stores = [archive(db, room, '', postId, policy.excludePublic)]
  if (priv) stores.push(archive(db, room, person, postId, policy.localOnly))
  const { messages, chosen, trace } = pack(stores, request, db.proposal(person, room)?.id)
  function local() {
    const matches = chosen.filter((x) => primary(x.why))
    const count = matches[0]?.terms.length
    const focused = matches[0]?.card.correction
      ? matches.slice(0, 1)
      : matches.filter((m) => m.terms.length === count)
    const rows = (
      matches.length ? focused : words(request).length ? [] : chosen.filter((x) => x.card.priority >= 0)
    ).slice(0, 4)
    if (!rows.length)
      return 'I couldn’t find a matching source in this chat. Try a name, place or another detail.'
    const title =
      matches[0]?.why === 'related' ? 'Related notes' : matches.length ? 'From memory' : 'Local recap'
    return title + '\n' + rows.map(({ entry }) => entry.by + ' · ' + entry.body).join('\n')
  }
  return { messages, trace, local }
}

// Only the synthetic local preview exposes these diagnostics. Never accept
// a recipient ID or an arbitrary graph from a client.
function present(store, card, terms = [], why, text) {
  return {
    id: card.id,
    by: card.by,
    type: card.type,
    time: card.at,
    sample: card.sample,
    topics: card.topics,
    marked: card.marked,
    why,
    text:
      text ??
      (terms.length || ['task', 'decision'].includes(card.type)
        ? store.quote(card, terms, 200).body
        : card.text),
  }
}
export function memoryView(db, person, room, input) {
  db.require(person, room)
  check(db.previewRoom?.(person, room), 'Preview unavailable.', 404)
  check(typeof input.private === 'boolean', 'Choose group or private memory.', 400)
  const store = archive(db, room, input.private ? person : '')
  if (input.source) {
    const card = store.byId(line(input.source, 60))
    check(card, 'Memory unavailable.', 404)
    const post = store.source(card)
    return {
      source: {
        ...present(store, card),
        text: sourceText(post),
        platform: post.platform,
        url: safeUrl(post.url),
      },
    }
  }
  if (input.answer) {
    const row = db.one(
      'SELECT id,body FROM posts WHERE room=? AND recipient=? AND id=?',
      room,
      store.dest,
      line(input.answer, 60),
    )
    const post = row && readPost(db, room, store.dest, row)
    check(post?.bot && post.memory, 'Answer unavailable.', 404)
    const publicStore = input.private ? archive(db, room, '') : store
    const cards = post.memory.sources.flatMap((ref) => {
      if (ref.private && !input.private) return []
      const origin = ref.private ? store : publicStore
      const card = origin.byId(ref.id)
      if (!card) return []
      // Reconstruct the selected passage and then-current task state without
      // storing another copy of chat text in the assistant reply.
      const { body } = origin.quote(card, [], quoteLength(ref.why), ref)
      return [{ ...present(origin, card, [], ref.why, body), private: !!ref.private, via: ref.via }]
    })
    return { cards, trace: post.memory, stats: store.stats }
  }
  const query = input.query ? line(input.query, 300) : ''
  if (query) {
    const { direct, linked } = search(store, query)
    const { trace, chosen } = pack([store], query, db.proposal(person, room)?.id, { direct, linked })
    const cards = chosen.map(({ card, terms, why, entry }) => ({
      ...present(store, card, [], why, entry.body),
      via: why === 'linked' || why === 'related' ? terms[0] : undefined,
    }))
    const more = direct
      .filter((hit) => !cards.some((c) => c.id === hit.card.id))
      .slice(0, 24)
      .map(({ card, terms }) => present(store, card, terms))
    return { cards, more, trace, stats: store.stats }
  }
  const offset = input.offset ?? 0
  check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000000, 'Invalid memory page.', 400)
  const cards = store.newest(48, offset).map((c) => present(store, c))
  return { stats: store.stats, cards, offset, limit: CONTEXT_LIMIT }
}
