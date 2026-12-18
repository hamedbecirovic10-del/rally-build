// Pick a public research question before any network call. Never give a search
// tool the chat log, a private app result, an attachment, or a member list.
const food =
  /\b(?:restaurants?|cafe|cafés?|eat|food|dinner|lunch|breakfast|meal|pizza|bar|supermarket|bakery|essen|abendessen)\b/i
const wantsPlace =
  /\b(?:where|recommend|suggest|choose|find|cheap|near|best|options?|spots?|places?|wo|suche)\b/i
const search =
  /\b(?:search (?:online|the web|for)|look up|google (?!drive|calendar|docs|sheets)|browse|web search|research (?!our|my)|opening hours|open now|current (?:prices?|versions?|rates?|delays?|status)|weather|latest (?:news|versions?|releases?|updates? on)|forecast|who won|official (?:docs|documentation)|train times|exchange rate)\b/i
const travel =
  /\b(?:hotels?|flights?|trains?|buses|routes?|travel|tickets?|fares?|concerts?|museums?|venues?|lodging|hostels?|dorms?|libraries|coworking)\b/i
const amount = /(?:€\s*\d+(?:[.,]\d+)?|\b\d+(?:[.,]\d+)?\s*(?:€|euros?\b|eur\b))/i
const location = /\b(?:in|near|around|by|at|from|to)\s+\p{L}{2,}/iu
const risky =
  /https?:|@|\b(?:password|token|key|secret|confidential|private|inbox|email|calendar|slack|gmail|my files|our chat|our messages)\b|\d{7}/i

export function researchQuery(request, publicTurns, names) {
  if (!request || request.length > 420 || risky.test(request)) return
  const nearby = publicTurns.slice(-8).reverse()
  const meal =
    food.test(request) ||
    (!travel.test(request) &&
      /\b(?:something|somewhere|where|there|options)\b/i.test(request) &&
      nearby.some((t) => food.test(t.text)))
  const explicit = search.test(request)
  if (
    !explicit &&
    !(
      wantsPlace.test(request) &&
      (meal || amount.test(request) || travel.test(request)) &&
      location.test(request)
    )
  )
    return
  // Exclude names, including the first name in "on <person>".
  let question = request.replace(/\s+(?:on|for)\s+\p{L}+\s*$/iu, (match) =>
    names.some((n) =>
      match
        .trim()
        .toLowerCase()
        .endsWith(' ' + n.split(' ')[0].toLowerCase()),
    )
      ? ''
      : match,
  )
  const members = new Set(names.flatMap((n) => n.toLowerCase().split(/\s+/)).filter((n) => n.length > 1))
  question = question.replace(/[\p{L}\p{M}'’-]+/gu, (w) => (members.has(w.toLowerCase()) ? '' : w))
  if (!explicit && meal && !food.test(question)) {
    const kind = nearby
      .map((t) => t.text.match(/\b(dinner|lunch|breakfast|abendessen)\b/i)?.[1])
      .find(Boolean)
    question += ' for ' + (kind || 'a meal')
  }
  if (!explicit && meal && !amount.test(question)) {
    const cap = nearby.find(
      (t) =>
        /\b(?:only have|just have|budget|can spend|maximum|max|at most)\b/i.test(t.text) &&
        amount.test(t.text),
    )
    if (cap) question += ' (budget ' + cap.text.match(amount)[0] + ')'
  }
  return question.trim() || undefined
}

// Treat an empty ping as a request to answer the last question. It is never
// replayed into the action, consent, app, or navigation dispatchers.
export function followUp(post, turns) {
  const prior = turns.filter(
    (t) =>
      t.id !== post.id &&
      t.time <= post.time &&
      !t.artifact &&
      !t.control &&
      !t.bot &&
      (t.text || t.media?.length),
  )
  const quoted = post.quote && prior.find((t) => t.id === post.quote.id)
  const last = prior.at(-1)
  if (quoted) return quoted
  if (!last || post.time - last.time > 30 * 60 * 1000) return
  const mine = prior.findLast(
    (t) =>
      t.actor === post.actor && post.time - t.time < 5 * 60 * 1000 && !/^\s*@rally[?! .]*$/i.test(t.text),
  )
  return mine || last
}

export function citedAnswer(body) {
  if (
    body.status !== 'completed' ||
    !body.output?.some((o) => o.type === 'web_search_call' && o.status === 'completed')
  )
    throw Error('Search incomplete')
  const sources = new Map()
  const answer = body.output
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content)
    .map((part) => {
      if (part.type !== 'output_text') throw Error('Missing answer')
      let text = part.text
      for (const a of [...(part.annotations || [])].sort((a, b) => b.start_index - a.start_index)) {
        if (a.type !== 'url_citation') continue
        const u = new URL(a.url)
        if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.href.length > 1200)
          continue
        if (!sources.has(u.href))
          sources.set(u.href, { url: u.href, title: String(a.title || u.hostname).slice(0, 120) })
        if (
          Number.isInteger(a.start_index) &&
          Number.isInteger(a.end_index) &&
          a.start_index >= 0 &&
          a.end_index <= text.length &&
          a.end_index > a.start_index
        ) {
          text = text.slice(0, a.start_index) + ' ' + u.href + ' ' + text.slice(a.end_index)
        }
      }
      return text.trim()
    })
    .join('\n')
  if (!sources.size || !answer || answer.length > 8000) throw Error('Missing sources')
  return { value: answer, sources: [...sources.values()].reverse().slice(0, 8) }
}
