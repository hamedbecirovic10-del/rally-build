import { uid } from './ledger-core.mjs'

export function parseTime(t) {
  const parts = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/i.exec(t.trim())
  if (!parts) return NaN
  let hour = Number(parts[1])
  if (hour > 23) return NaN
  if (parts[3]) {
    if (hour === 0 || hour > 12) return NaN
    hour = (hour % 12) + (/pm/i.test(parts[3]) ? 12 : 0)
  } else if (hour > 0 && hour <= 10 && !parts[1].startsWith('0') && (!parts[2] || parts[1].length === 1))
    hour += 12
  return hour * 60 + Number(parts[2] || 0)
}
export const clock = (n) => [Math.floor(n / 60), n % 60].map((v) => String(v).padStart(2, '0')).join(':')
const costs =
  /(?:(?:€|\beur\b)\s*(\d+(?:[.,]\d+)?)\s*(?:max|pp\b|limit|ceiling|cap|budget|each|per (?:person|head))|\b(\d+(?:[.,]\d+)?)\s*(?:€|eur|euros?)\s*(?:max|limit|ceiling|cap|budget)|\b(?:budget|max(?:imum)?|limit|cap|ceiling|under|at most|up to)(?: of| is| at)?[:= ]+(?:€|eur\b)?\s*(\d+(?:[.,]\d+)?)(?![\d:]))/i
// This planner compares euro menus only. Never reinterpret a different
// currency as euros, including when a language model suggests a bare amount.
const foreignAmount =
  /(?:(?!€)\p{Sc}|\b(?:usd|gbp|chf|cad|aud|jpy|inr|dollars?|pounds?|francs?|yen|rupees?)\b)\s*\d|\d\s*(?:(?!€)\p{Sc}|(?:usd|gbp|chf|cad|aud|jpy|inr|dollars?|pounds?|francs?|yen|rupees?)\b)/iu
// Consume negative spans before matching "available" or "free" within
// them. Otherwise "not available until" sets both bounds to the same time.
const busyPhrase = String.raw`\b(?:unavailable|(?:not|no longer) (?:free|available)|busy|(?:can['’]t|cannot|can not) (?:make(?: it)?|come|attend|join))\s+`
const timeValue = String.raw`(\d+(?::\d+)?(?:\s*[ap]m)?)\b`
const busyRange = new RegExp(
  busyPhrase + String.raw`(?:from\s+)?` + timeValue + String.raw`\s*(?:to|until|till|[-–—])\s*` + timeValue,
  'gi',
)
const busyBetween = new RegExp(busyPhrase + 'between\\s+' + timeValue + '\\s+and\\s+' + timeValue, 'gi')
const unavailable = new RegExp(busyPhrase + '(?:(before|until|after|from|at)\\s+)?' + timeValue, 'gi')
const freePhrase = String.raw`\b(?:free|available|can (?:come|join|attend|make(?: it)?))\s+`
const freeRange = new RegExp(
  freePhrase + String.raw`(?:from\s+)?` + timeValue + String.raw`\s*(?:to|until|till|[-–—])\s*` + timeValue,
  'gi',
)
const freeBetween = new RegExp(freePhrase + 'between\\s+' + timeValue + '\\s+and\\s+' + timeValue, 'gi')
const timeRules = [
  [
    'from',
    /\b(?:(?:free|available) (?:from|at|after)|can (?:come|arrive|make(?: it)?)(?: at)?|earliest(?: is)?|no earlier than)\s+(\d+(?::\d+)?(?:\s*[ap]m)?)\b/i,
  ],
  [
    'until',
    /\b(?:(?:leave|finish|be done|be out|go)(?: by| at| before)?|(?:free|available) until)\s+(\d+(?::\d+)?(?:\s*[ap]m)?)\b/i,
  ],
]
export function explicit(text) {
  const result = {}
  const clean = text
    .replace(/https?:\/\/\S+/gi, '')
    .split(/\n|(?<=[.!?;])\s+/)
    .filter((p) => !/^\s*>/.test(p) && !p.includes('?'))
    .join(' ')
  const cash = costs.exec(clean)
  if (
    foreignAmount.test(clean) &&
    (cash || /\b(?:budget|max(?:imum)?|cap|limit|afford|spend|pay)\b/i.test(clean))
  ) {
    // Paid proposals need an explicit euro amount from this speaker.
    result.cost = NaN
  } else if (cash)
    result.cost = Number(cash.slice(1).find(Boolean).replace(',', '.')) - (/^under/i.test(cash[0]) ? 0.01 : 0)
  const blocked = []
  function available(_, start, end) {
    const from = parseTime(start)
    const until = parseTime(end)
    result.from = Math.max(result.from ?? 0, from)
    result.until = Math.min(result.until ?? 1440, until > from ? until : NaN)
    return ' '
  }
  function range(_, start, end) {
    const from = parseTime(start)
    const until = parseTime(end)
    // An ambiguous or overnight range cannot be applied to a single day.
    result.busy ??= []
    result.busy.push([from, until > from ? until : NaN])
    return ' '
  }
  const affirmative = clean
    .replace(busyRange, range)
    .replace(busyBetween, range)
    .replace(unavailable, (_, marker, time) => {
      const key = marker?.toLowerCase()
      const minute = parseTime(time)
      if (key === 'until' || key === 'before') result.from = minute
      else if (key === 'after' || key === 'from') result.until = minute
      else blocked.push(minute)
      return ' '
    })
    .replace(freeRange, available)
    .replace(freeBetween, available)
  // Existing encrypted preferences store a single unavailable instant.
  if (blocked.length) result.block = blocked.length === 1 ? blocked[0] : blocked
  for (const [name, re] of timeRules) {
    const value = re.exec(affirmative)?.[1]
    if (value) {
      const time = parseTime(value)
      result[name] = name === 'from' ? Math.max(result.from ?? 0, time) : Math.min(result.until ?? 1440, time)
    }
  }
  return result
}
// Exclusions accumulate across messages. Keep repeated statements idempotent and
// coalesce overlapping intervals so the stored list is bounded by the day.
function exclusions(field, previous, next) {
  const all = [previous, next].flat()
  if (field === 'block') {
    const points = [...new Set(all)]
    return points.length === 1 ? points[0] : points
  }
  if (all.some(([a, b]) => !Number.isFinite(a) || !Number.isFinite(b))) return all
  const merged = []
  for (const [from, until] of all.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && last[1] >= from) last[1] = Math.max(last[1], until)
    else merged.push([from, until])
  }
  return merged
}
const correction = /\b(?:instead|correction|actually|replace|no longer busy)\b/i
function accumulate(text, field, previous) {
  return (field === 'block' || field === 'busy') && previous != null && !correction.test(text)
}
// A negative "can't afford €18" is ambiguous. Only an explicit ceiling
// or an affirmative "can only afford" sets a cap without clarification.
const personalCap =
  /\b(?:(?:can['’]t|cannot|won['’]t|will not|do not want to|don['’]t want to) (?:spend|pay|afford) (?:over|more than)|(?:can only|only can|could only) (?:afford|spend|pay)|no more than)\s+(?:€|eur\b)?\s*(\d+(?:[.,]\d+)?)(?![\d:]|[.,]\d)/i
const possibleCap =
  /\p{Sc}\s*\d|\d\s*(?:\p{Sc}|(?:eur|euros?)\b)|\b(?:afford|my budget|my spending limit|only spend|only pay|spend (?:over|more than))\b/iu
export function personal(text, old = {}) {
  if (/^(?:forget|clear|remove) (?:all )?my (?:private )?(?:limits|constraints)[.!]?$/i.test(text))
    return { limits: null }
  const discreet =
    /\b(?:between us|private(?:ly)?|secret|my (?:max(?:imum)?|limit|cap|ceiling|budget)|(?:do not|don['’]t|never) (?:say|mention|tell|share|post|publish))\b/i.test(
      text,
    )
  const audience =
    /^(?:please )?(?:(?:tell|notify|inform) (?:everyone|the (?:group|team))|let (?:everyone|the group) know|share with (?:everyone|the group)|(?:post|send|write)(?: (?:this|a) message)? (?:to|in|into) (?:our |the )?(?:group(?: chat)?|chat|team))(?: that| saying)?[,:]?\s+(.+)$/is.exec(
      text,
    )
  const offer =
    audience?.[1] ??
    text.replace(/^(?:maybe |please )?(?:tell them|let them know|share|post|pass on)(?: that)?\s+/i, '')
  if (
    !discreet &&
    (audience || /\b(?:share|tell them|tell everyone|let them know|post this|pass on)\b/i.test(text))
  ) {
    const fact =
      /^I (?:can make(?: it)?(?: at)?|am free (?:at|from)) (\d{1,2}(?::[0-5]\d)?(?:\s*[ap]m)?)(?=$|\s|[,.!?;])/i.exec(
        offer,
      )
    if (
      audience &&
      fact &&
      Number.isFinite(parseTime(fact[1])) &&
      /^[.!\s]*$/.test(offer.slice(fact[0].length))
    )
      return { publish: fact[0] }
    return { preview: fact?.[0] || offer }
  }
  const limits = explicit(text)
  const cap = personalCap.exec(text)
  if (Number.isNaN(limits.cost) || (foreignAmount.test(text) && (discreet || possibleCap.test(text) || cap)))
    return { clarifyBudget: true }
  if (cap && !text.includes('?')) limits.cost = Number(cap[1].replace(',', '.'))
  if (possibleCap.test(text) && (!Number.isFinite(limits.cost) || (!discreet && text.includes('?'))))
    return { clarifyBudget: true }
  if ((discreet || !text.includes('?')) && Object.keys(limits).length) {
    if (
      Object.values(limits)
        .flat(2)
        .some((n) => !Number.isFinite(n))
    )
      return { hold: true }
    const updated = { ...old, ...limits }
    for (const field of Object.keys(limits))
      if (accumulate(text, field, old?.[field])) updated[field] = exclusions(field, old[field], limits[field])
    return { limits: updated }
  }
  return discreet || /^(?:no|cancel|never mind|keep it to yourself)[.!]?$/i.test(text) ? { hold: true } : {}
}

// Approvals bind to scheduling inputs. Ordinary chat, file counts and digits
// embedded in a link are not new limits. Keep time and price hints conservative
// for messages that will be interpreted by the model during the next replan.
export function affectsPlan(text) {
  const prose = text.replace(/https?:\/\/\S+/gi, ' ')
  return (
    Object.keys(explicit(prose)).length > 0 ||
    /\b(?:dinner|menu|tonight|tomorrow|available|unavailable|cancel|busy|budget|reschedule|late|can['’]t make it|cannot make it)\b/i.test(
      prose,
    ) ||
    /\p{Sc}|\b\d{1,2}(?::\d{2}|\s*(?:am|pm|o’clock|uhr))\b|\d\s*(?:eur|euros?)\b|\b(?:eur|at|before|after|by|until|from)\s*\d/iu.test(
      prose,
    ) ||
    /https?:\/\/\S*(?:menu|reservations?|restaurant|opentable|thefork)/i.test(text)
  )
}

export function shared(messages, hints = []) {
  const bySpeaker = new Map()
  for (const message of messages) {
    if (message.bot || message.artifact) continue
    const found = explicit(message.text)
    // An informal, public budget is still a constraint. Don't treat an amount in a question
    // or a quote about someone else as a first-person commitment.
    const cash =
      /^(?:i (?:have |have got |only have |just have )|(?:i['’]ve )?(?:only |just )?(?:got |have ))(?:€\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|euros?))[.! ]*$/i.exec(
        message.text.trim(),
      )
    if (cash) found.cost = Number((cash[1] || cash[2]).replace(',', '.'))
    if (!Object.keys(found).length) {
      for (const h of hints.filter((x) => x.id === message.id)) {
        const n = h.kind === 'cost' ? Number(h.value.replace(',', '.')) : parseTime(h.value)
        if (h.kind === 'cost' && foreignAmount.test(message.text)) continue
        if (Number.isFinite(n)) found[h.kind] = n
      }
    }
    const current = bySpeaker.get(message.actor) || {}
    for (const [field, amount] of Object.entries(found)) {
      const previous = current[field]
      current[field] = accumulate(message.text, field, previous?.amount)
        ? { amount: exclusions(field, previous.amount, amount), messages: [...previous.messages, message] }
        : { amount, messages: [message] }
    }
    bySpeaker.set(message.actor, current)
  }
  const all = [...bySpeaker.values()]
  const values = (key) => all.flatMap((row) => (row[key] ? [row[key].amount] : []))
  return {
    cost: Math.min(Infinity, ...values('cost')),
    from: Math.max(0, ...values('from')),
    until: Math.min(1440, ...values('until')),
    blocks: values('block').flat(),
    busy: values('busy').flat(),
    sources: [...new Set(all.flatMap((row) => Object.values(row).flatMap((x) => x.messages)))],
  }
}

export function nextDay() {
  const date = new Date()
  date.setDate(date.getDate() + 1)
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
// The same private constraints apply to a chat proposal and a multi-stop meetup.
// A busy interval ends exactly when the next valid activity can begin.
export function withinLimits(limits = {}, start, end, price) {
  const block = limits.block
  const hits = (t) => start <= t && t < end
  return (
    price <= (limits.cost ?? Infinity) &&
    start >= (limits.from ?? 0) &&
    end <= (limits.until ?? 1440) &&
    !(Array.isArray(block) ? block.some(hits) : hits(block)) &&
    !limits.busy?.some(([from, until]) => start < until && end > from)
  )
}

// Never serialize member rows, individual busy intervals, or private reasons in a public answer.
export async function choose({ offers, verified, sample }, publicFacts, people, readFree, date = nextDay()) {
  const candidates = offers.flatMap((offer) =>
    offer.slots.map((slot) => ({ offer, start: parseTime(slot), slot })),
  )
  if (
    !verified ||
    !candidates.length ||
    candidates.length > 48 ||
    candidates.some(
      ({ offer, start }) =>
        !Number.isInteger(start) ||
        !Number.isFinite(offer.price) ||
        offer.price < 0 ||
        !Number.isInteger(offer.duration) ||
        offer.duration < 1 ||
        start + offer.duration > 1440,
    )
  )
    throw Error('Unverified candidates')
  const intervals = candidates.map(({ slot, offer }) => {
    const d = new Date(date + 'T' + slot + ':00')
    return { start: d.toISOString(), end: new Date(+d + 60000 * offer.duration).toISOString() }
  })
  const calendars = await Promise.all(
    people.filter((p) => p.calendar).map((p) => readFree(p.id, intervals).catch(() => null)),
  )
  const failed = calendars.some(
    (a) => !Array.isArray(a) || a.length !== intervals.length || a.some((v) => typeof v !== 'boolean'),
  )
  const f = publicFacts
  for (const [i, c] of candidates.entries()) {
    const end = c.start + c.offer.duration
    const overlap = (t) => t >= c.start && t < end
    const overlapsRange = ([from, until]) => c.start < until && end > from
    const privateFit = people.every(({ limits }) => withinLimits(limits, c.start, end, c.offer.price))
    if ([f.from, f.until, ...f.blocks, ...(f.busy || []).flat()].some((x) => !Number.isFinite(x)))
      c.issue = 'I need a valid time before I can compare these options.'
    else if (c.offer.price > 0 && Number.isNaN(f.cost))
      c.issue = 'Please confirm the budget in euros per person.'
    else if (c.offer.price > f.cost)
      c.issue = 'The menu exceeds the public budget of €' + f.cost + ' per person.'
    else if (c.start < f.from) c.issue = 'The group can only start from ' + clock(f.from) + '.'
    else if (end > f.until)
      c.issue = 'The ' + c.offer.duration + ' minutes would run past ' + clock(f.until) + '.'
    else if (failed) c.issue = 'Calendar availability could not be confirmed.'
    else if (
      f.blocks.some(overlap) ||
      (f.busy || []).some(overlapsRange) ||
      !privateFit ||
      calendars.some((a) => !a[i])
    )
      c.issue = 'That option does not work for the whole group.'
  }
  // Prefer the earliest valid time. Use the menu's order to break ties.
  const winner = candidates.filter((c) => !c.issue).sort((a, b) => a.start - b.start)[0]
  const issue =
    f.from + offers[0].duration > f.until
      ? 'A ' +
        offers[0].duration +
        '-minute session starting at ' +
        clock(f.from) +
        ' would miss the ' +
        clock(f.until) +
        ' deadline.'
      : failed
        ? 'Availability could not be confirmed.'
        : candidates.every((c) => c.issue === candidates[0].issue)
          ? candidates[0].issue
          : 'No option fits the whole group.'
  return { winner, issue, date, candidates, sample }
}

export function proposal(out, menu, facts, link, previous, party) {
  const { winner, date, sample, issue, candidates } = out
  const offer = winner?.offer || menu.offers[0]
  const before = previous?.start
  const obsolete = before && before !== winner?.slot
  const prior = candidates.find((c) => c.slot === before && c.offer.price === (previous?.price ?? 0))
  const reason = winner
    ? menu.meeting
      ? 'First opening that fits the group.'
      : 'Earliest suitable time for this menu.'
    : 'No valid slot. ' + issue
  const changed = prior?.issue
    ? before + ' no longer fits. ' + prior.issue
    : 'The earliest opening has changed.'
  return {
    id: uid(),
    title: offer.title || menu.title,
    date,
    sample,
    party,
    verified: menu.verified,
    evidence: offer.evidence,
    price: offer.price,
    duration: offer.duration,
    ...(winner && { start: winner.slot, end: clock(winner.start + offer.duration) }),
    ...(obsolete && { previous: before }),
    reason: obsolete && winner ? changed : reason,
    budget: Number.isFinite(facts.cost) ? facts.cost : undefined,
    leave: facts.until < 1440 ? clock(facts.until) : undefined,
    sources: [...new Set([link, ...facts.sources])],
  }
}
