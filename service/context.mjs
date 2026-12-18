import { publicChoice, publicPlan } from './briefing.mjs'

// Build topic notes for this request only. Edges point to original public posts
// in the selected room. Neither the graph nor its scores are persisted.
const stop = new Set(
  'the and for are who whom whose what when how why was were did can our about from with could would should does have has had this these that those into its then there they them you your just any still please help rally tell remind give find show list summarize recap again earlier before decided decision decisions task tasks notes messages agreed'.split(
    ' ',
  ),
)
const words = (text) =>
  [
    ...new Set(
      text
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{N}]{2,64}/gu) || [],
    ),
  ].filter((w) => !stop.has(w))
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).toWellFormed() + '…')
const size = (value) => Buffer.byteLength(JSON.stringify(value))
export const contextBytes = 32768
const marks = (n) => Array(n).fill('?').join(',')
const published = "room=? AND recipient=''"
const textField = "CASE WHEN recipient='' THEN json_extract(body,'$.text') END"

function safeUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 1500) return
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
    return url.origin + url.pathname
  } catch {
    return
  }
}

function links(text) {
  const found = new Set()
  for (const [label] of text.matchAll(
    /\[\[[^\]\n]{1,80}\]\]|#[\p{L}\p{N}_-]{2,64}|https?:\/\/[^\s<>"\]]+/giu,
  )) {
    const value = /^http/i.test(label) ? safeUrl(label.replace(/[,.!)]+$/, '')) : label.toLowerCase()
    if (value) found.add(value)
    if (found.size === 6) break
  }
  return found
}

// Search existing ledger text, including old imports. Cap the result before
// decoding rows. Parameters are literal substrings, never a query language.
function search(db, room, terms, limit) {
  if (!terms.length) return []
  const hits = terms.map(() => ' (instr(lower(' + textField + '),?)>0)').join('+')
  return db.rows(
    `SELECT body, ${hits} AS hits FROM posts WHERE ${published}
    AND hits>0 ORDER BY hits DESC,seq DESC LIMIT ?`,
    ...terms,
    room,
    limit,
  )
}

function graph({ db, person, room, post, request, localOnly, excludePublic = localOnly, briefing }) {
  const query = briefing ? [] : words(request).slice(0, 10)
  const topics = links(request)
  const nodes = new Map()
  // Replies point at a message, while each checklist entry has a separate
  // completion state. Keep one primary node per source plus its other entries.
  const siblings = new Map()
  const byTopic = new Map()
  const counts = new Map()
  const quote = post.quote?.id
  const add = (m, card) => {
    if (!m || m.id === post.id || m.control || m.actionId || m.pick || (!m.text && !m.media?.length)) return
    if (m.bot && (!m.model || m.model === 'Local' || m.planId)) return
    if (nodes.has(m.id) && !card) return
    if (excludePublic(m.text || '')) return
    // Reviewed commitments may have a server-generated author prefix.
    const text = card?.text === m.author + ' · ' + m.text ? m.text : card?.text || m.text || ''
    if (card && (!m.text?.includes(text) || excludePublic(text))) return
    const url = safeUrl(m.url)
    const targets = links(text)
    if (url) targets.add(url)
    const node = { m, card, text, url, targets, neighbors: new Set() }
    const primary = nodes.get(m.id)
    if (card && primary?.card) {
      if (primary.card.id !== card.id) siblings.set(card.id, node)
    } else nodes.set(m.id, node)
  }
  const parse = ({ body }) => add(JSON.parse(body))
  const recent = db.stream(person, room, false, 96)
  recent.forEach((m) => add(m))
  // Resolve short follow-ups against the last eligible public turn. Never
  // search the public transcript using words from a private thread.
  if (!quote && query.length <= 4 && /\b(it|that|those|this|them|they|there|again)\b/i.test(request)) {
    const previous = recent.findLast((m) => !m.bot && nodes.has(m.id))
    if (previous) {
      for (const word of words(previous.text)) {
        if (word.length >= 4 && !query.includes(word)) query.push(word)
        if (query.length >= 8) break
      }
    }
  }
  search(db, room, query.slice(0, 8), 96).forEach(parse)
  // Use the canonical post as provenance. The serialized artifact source and
  // quoted snippets never supply text, authors or links to the model.
  const cards = (condition, values, limit = 48) =>
    db
      .rows(
        `SELECT p.body,a.id,a.kind,a.text,a.done
    FROM artifacts a JOIN posts p ON p.room=a.room AND p.recipient='' AND p.id=json_extract(a.source,'$.id')
    WHERE a.room=? AND a.kind IN ('task','decision') AND (${condition})
    ORDER BY a.rowid DESC LIMIT ?`,
        room,
        ...values,
        limit,
      )
      .forEach(({ body, ...card }) => add(JSON.parse(body), card))
  if (briefing) {
    // Reserve room for pending work even after a large batch of completions.
    cards("a.kind='task' AND a.done=0", [], 6)
    cards("a.kind='decision'", [], 3)
    cards("a.kind='task' AND a.done=1", [], 3)
  } else {
    cards('1', [])
    if (query.length) cards(query.map(() => 'instr(lower(a.text),?)>0').join(' OR '), query)
  }
  const loadIds = (ids) => {
    const absent = [...new Set(ids.filter((id) => id && id !== post.id && !nodes.has(id)))].slice(0, 16)
    if (absent.length)
      db.rows(
        `SELECT body FROM posts WHERE ${published} AND id IN (${marks(absent.length)})`,
        room,
        ...absent,
      ).forEach(parse)
  }
  loadIds([quote])
  const affinity = (node) => {
    const terms = new Set(
      words([node.m.author, node.text, ...(node.m.media || []).slice(0, 4).map((f) => f.name)].join(' ')),
    )
    node.hits = query.filter((term) => terms.has(term))
    node.direct = quote === node.m.id || [...topics].some((key) => node.targets.has(key))
    node.anchor = (node.direct ? 50 : 0) + node.hits.length + (node.card ? 0.5 : 0)
    return node.anchor > 0
  }
  const latest = (a, b) => b.m.time - a.m.time
  const anchors = [...nodes.values(), ...siblings.values()]
    .filter(affinity)
    .sort((a, b) => b.anchor - a.anchor || latest(a, b))
    .slice(0, 6)
  // One bounded hop in either direction, including replies with no matching
  // vocabulary. Resolve explicit note names, tags and repeated source URLs.
  const ids = anchors.map((n) => n.m.id)
  if (ids.length)
    db.rows(
      `SELECT body FROM posts WHERE ${published}
      AND (CASE WHEN recipient='' THEN json_extract(body,'$.quote.id') END) IN (${marks(ids.length)})
      ORDER BY seq DESC LIMIT 40`,
      room,
      ...ids,
    ).forEach(parse)
  const keys = [...new Set([...topics, ...anchors.flatMap((n) => [...n.targets])])].slice(0, 6)
  if (keys.length) {
    search(
      db,
      room,
      keys.map((key) => key.toLowerCase()),
      32,
    ).forEach(parse)
    db.rows(
      `SELECT body FROM posts WHERE ${published}
      AND (CASE WHEN recipient='' THEN json_extract(body,'$.url') END) IN (${marks(keys.length)}) LIMIT 12`,
      room,
      ...keys,
    ).forEach(parse)
  }
  loadIds([...anchors, ...nodes.values()].map((n) => n.m.quote?.id))
  const candidates = [...nodes.values(), ...siblings.values()].sort(latest)
  for (const node of candidates) {
    if (!node.hits) affinity(node)
    for (const word of node.hits) counts.set(word, (counts.get(word) || 0) + 1)
    const parent = nodes.get(node.m.quote?.id)
    if (parent && parent !== node) {
      node.neighbors.add(parent)
      parent.neighbors.add(node)
    }
    for (const topic of node.targets) {
      if (!byTopic.has(topic)) byTopic.set(topic, [])
      byTopic.get(topic).push(node)
    }
  }
  const priority = /\b(?:decid\w*|agreed|decisions?|notes?)\b/i.test(request)
    ? 'decision'
    : /\b(?:tasks?|todo|checklist|remaining|outstanding)\b/i.test(request)
      ? 'task'
      : null
  for (const [index, node] of candidates.entries()) {
    const topical = node.hits.reduce(
      (score, w) => score + 2 + Math.log((1 + candidates.length) / (1 + counts.get(w))),
      0,
    )
    const exact = query.length > 1 && node.text.toLowerCase().includes(query.join(' '))
    const artifact = node.card ? (briefing || node.card.kind === priority ? 6 : 2) : 0
    node.score = (node.direct ? 100 : 0) + topical + (exact ? 4 : 0) + artifact + 3 / (1 + index / 5)
    if (node.m.bot) node.score *= 0.35
    for (const topic of node.targets) {
      const peers = byTopic.get(topic)
      if (peers.length > 12) continue
      for (const peer of peers) if (peer !== node) node.neighbors.add(peer)
    }
  }
  // Propagate from the best original matches only. Repeated links and cycles
  // cannot compound a score or manufacture independent corroboration.
  for (const seed of anchors) {
    if (!seed.direct && !seed.hits.length) continue
    for (const neighbor of seed.neighbors)
      neighbor.boost = Math.max(neighbor.boost || 0, Math.min(seed.score * 0.72, 25))
  }
  const score = (n) => n.score + (n.boost || 0)
  return candidates.sort((a, b) => score(b) - score(a) || latest(a, b))
}

function excerpt(node, limit) {
  const { m, text, url, card, hits } = node
  let body = text
  if (text.length > limit && hits.length) {
    const lower = text.toLowerCase()
    const pos = hits
      .map((w) => lower.indexOf(w))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b)[0]
    if (pos >= limit - 80) body = '…' + text.slice(Math.max(0, pos - 120))
  }
  return {
    by: clip(m.author || 'Member', 64),
    body: clip(body, limit),
    time: m.time,
    source: url,
    kind: card?.kind || (m.bot ? 'assistant' : undefined),
    done: card?.kind === 'task' ? !!card.done : undefined,
    files: m.media?.slice(0, 4).map((f) => clip(f.name, 80)),
  }
}

function fit(value, budget) {
  let text = value
  while (size(text) > budget) text = clip(text, Math.floor(text.length * 0.8))
  return text
}

export function agentContext(options) {
  const { db, person, room, post, priv, request, page, localOnly, choice, web } = options
  db.require(person, room)
  const input = {
    request: fit(request, 12000),
    visibility: priv ? 'Only the requester' : 'Shared across paired chats',
    groupPlan: publicPlan(db.proposal(person, room)),
    groupChoice: publicChoice(choice),
    delivery: post.spoken ? 'Short spoken answer. Use natural sentences and avoid markdown.' : undefined,
    web,
    evidence: [],
    mine: priv ? [] : undefined,
    page: page ? { title: fit(page.title || '', 512), text: fit(page.text || '', 4800) } : undefined,
  }
  // Private history never participates in public relevance, graph traversal
  // or local recaps. Recheck legacy rows that predate the control flag.
  if (priv) {
    let budget = 4800
    const terms = words(request).slice(0, 8)
    const previous = []
    const seen = new Set()
    for (const m of db.stream(person, room, true, 96).reverse()) {
      if (
        m.id === post.id ||
        m.control ||
        m.pick ||
        m.actionId ||
        m.artifact ||
        !m.text ||
        (m.bot ? !m.model || m.model === 'Local' : localOnly(m.text))
      )
        continue
      const signature = JSON.stringify([m.bot, m.text.trim()])
      if (seen.has(signature)) continue
      seen.add(signature)
      const tokens = new Set(words(m.text))
      const hits = terms.filter((t) => tokens.has(t))
      const body = excerpt({ m, text: m.text, hits }, 700).body
      const index = previous.length
      previous.push({
        index,
        score: hits.length * 3 + 4 / (index + 1),
        item: { by: clip(m.author || 'Member', 64), body, time: m.time },
      })
    }
    const chosen = []
    for (const { item, index } of previous.sort((a, b) => b.score - a.score)) {
      if (size(item) > budget) continue
      chosen.push({ index, item })
      budget -= size(item) + 1
      if (chosen.length === 12) break
    }
    input.mine = chosen.sort((a, b) => b.index - a.index).map((x) => x.item)
  }
  const selected = new Map()
  const sources = new Map()
  const duplicates = new Set()
  const candidates = graph(options)
  let budget = contextBytes - size(input)
  for (const node of candidates) {
    const signature = JSON.stringify([
      node.m.actor || node.m.author,
      node.text.trim().replace(/\s+/g, ' ').toLowerCase(),
      node.card?.kind,
      node.card?.done,
      node.m.media?.map((f) => f.name),
    ])
    if (duplicates.has(signature)) continue
    const item = { ref: 'S' + (selected.size + 1), ...excerpt(node, 900) }
    // Reserve room for compact, prompt-local edge references.
    const cost = size(item) + 128
    if (cost > budget) continue
    duplicates.add(signature)
    selected.set(node, item)
    if (!sources.has(node.m.id)) sources.set(node.m.id, item)
    input.evidence.push(item)
    budget -= cost
    if (selected.size === 24) break
  }
  if (sources.has(post.quote?.id)) input.replyTo = sources.get(post.quote.id).ref
  for (const [n, item] of selected) {
    const parent = sources.get(n.m.quote?.id)
    if (parent) item.replyTo = parent.ref
    const links = [...n.neighbors]
      .map((p) => selected.get(p)?.ref)
      .filter((ref) => ref && ref !== parent?.ref)
    if (links.length) item.related = links.slice(0, 4)
  }
  return input
}
