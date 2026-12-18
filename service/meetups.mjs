import { check, hash, line, uid } from './ledger-core.mjs'
import { clock, nextDay, withinLimits } from './choices.mjs'

const activities = ['Coffee', 'Walk', 'Dinner', 'Catch up']
const invalid = (ok, message) => check(ok, message, 400)
const stale = (ok) => check(ok, 'This meetup changed. Review it again before replying.', 409)
const text = (value) => line(value, 80)
function number(value, min, max) {
  invalid(
    Number.isInteger(value) && value >= min && value <= max,
    'Enter a whole number from ' + min + ' to ' + max + '.',
  )
  return value
}
function minutes(value) {
  invalid(typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value), 'Choose a valid time.')
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
}
const at = (date, start) => Date.parse(date + 'T' + clock(start) + ':00')
function future(date, start) {
  invalid(
    typeof date === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date &&
      at(date, start) > Date.now() &&
      at(date, start) < Date.now() + 366 * 86400000,
    'Pick a future time within the next year.',
  )
  return date
}
function interval(from, until, duration) {
  const start = minutes(from)
  const end = minutes(until)
  invalid(start + duration <= end, 'Allow enough time for this activity before the end of the day.')
  return { start, end }
}
function activity(input) {
  const start = minutes(input.from)
  const duration = number(input.duration, 5, 720)
  invalid(start + duration < 1440, 'Choose an activity that ends before midnight.')
  return {
    title: text(input.title),
    place: text(input.place),
    price: number(input.price, 0, 100000),
    start,
    duration,
  }
}
function createEvent(person, input, size) {
  const core = activity(input)
  const date = future(input.date, core.start)
  const flexible = input.kind === 'flex'
  invalid(flexible || input.kind === 'turnout', 'Choose a meetup type.')
  const end = flexible ? minutes(input.until) : core.start + core.duration
  const extra = flexible && input.extra ? activity(input.extra) : null
  const latest = Math.min(end, extra ? extra.start - 5 : 1440)
  invalid(
    core.start + core.duration <= latest,
    'Allow time for the whole meetup and five minutes before the optional activity.',
  )
  return {
    id: uid(),
    host: person,
    kind: input.kind,
    core,
    date,
    end,
    extra,
    min: flexible ? null : number(input.min, 2, size),
    replies: {},
    votes: {},
    round: uid(),
  }
}
function reply(input) {
  if (input.pass === true) return { pass: true }
  const { start, end } = interval(input.from, input.until, 1)
  return { start, end, cap: number(input.cap, 0, 100000) }
}
function allows(person, event, start, extra = false) {
  const { core, replies } = event
  const answer = replies[person.id]
  if (answer?.pass || (event.kind === 'flex' && !answer)) return false
  const leg = extra ? event.extra : core
  const begin = extra ? leg.start : start
  const end = begin + leg.duration
  const price = core.price + (extra ? leg.price : 0)
  return (
    (!answer || (answer.start <= begin && answer.end >= end && answer.cap >= price)) &&
    withinLimits(person.limits, begin, end, price)
  )
}
// Every attendee is required for the shared activity. Only the second stop is optional.
function slot(event, members) {
  const { core, extra, replies, end } = event
  if (event.kind === 'turnout') return { start: core.start }
  if (members.some((m) => !replies[m.id])) return { status: 'collecting' }
  if (members.some((m) => replies[m.id]?.pass)) return { status: 'conflict' }
  const earliest = Math.max(
    core.start,
    ...members.map((m) => Math.max(replies[m.id].start, m.limits.from ?? 0)),
  )
  const last = Math.min(end, extra ? extra.start - 5 : 1440) - core.duration
  for (let start = earliest; start <= last; start++) {
    if (members.every((m) => allows(m, event, start))) return { start }
  }
  return { status: 'conflict' }
}
function eventView(space, event, person) {
  const { members, version } = space
  const { id, kind, host, core, date, end, extra, replies, votes } = event
  const { start, status } = slot(event, members)
  const expired = at(date, start ?? end - core.duration) <= Date.now()
  const token = hash(JSON.stringify([version, id, event.round, start]))
  const min = event.min ?? members.length
  const accepted = members.filter((m) => votes[m.id]?.token === token && votes[m.id].yes)
  const mine = votes[person.id]
  const confirmed = accepted.length >= min
  const declined = kind === 'flex' && members.some((m) => votes[m.id]?.token === token && !votes[m.id].yes)
  const result = expired ? 'past' : status || (declined ? 'declined' : confirmed ? 'confirmed' : 'voting')
  // Only a member's own answers, choices and eligibility may leave this module.
  return {
    id,
    kind,
    owner: host === person.id,
    core,
    date,
    end,
    extra,
    min,
    start,
    token: start != null && !expired ? token : undefined,
    status: result,
    reply: replies[person.id],
    vote: mine?.token === token ? { yes: mine.yes, extra: mine.extra } : undefined,
    count: kind === 'turnout' || confirmed ? accepted.length : undefined,
    extraCount: extra && confirmed ? accepted.filter((m) => votes[m.id].extra).length : undefined,
    canJoin: !expired && start != null && allows(person, event, start),
    canAdd: !expired && start != null && !!extra && allows(person, event, start, true),
  }
}
function cast(space, event, person, input) {
  const view = eventView(space, event, person)
  stale(view.token === input.token && ['voting', 'confirmed', 'declined'].includes(view.status))
  invalid(typeof input.yes === 'boolean' && typeof input.extra === 'boolean', 'Choose which parts to join.')
  invalid(!input.yes || view.canJoin, 'This meetup conflicts with your limits.')
  invalid(!input.extra || (input.yes && view.canAdd), 'The extra activity does not fit your reply.')
  event.votes[person.id] = { token: view.token, yes: input.yes, extra: input.extra }
}

function mutual(space, signal) {
  const other = space.signals.find((s) => s.owner === signal.friend && s.friend === signal.owner)
  if (!other || other.activity !== signal.activity || other.date !== signal.date) return
  const pair = space.members.filter((m) => [signal.owner, signal.friend].includes(m.id))
  if (pair.length !== 2) return
  const last = Math.min(other.end, signal.end) - 30
  for (let start = Math.max(other.start, signal.start); start <= last; start++) {
    if (!pair.every((m) => withinLimits(m.limits, start, start + 30, 0))) continue
    if (at(signal.date, start) <= Date.now()) return
    // A changed constraint must never revive an old acceptance, even if the
    // original time becomes available again. Unrelated members cannot disturb it.
    const token = hash(JSON.stringify([[other.id, signal.id].sort(), start, pair.map((m) => m.version)]))
    return {
      start,
      token,
      approved: signal.accepted === token,
      confirmed: signal.accepted === token && other.accepted === token,
    }
  }
}
function quietFor(space, id) {
  return space.signals
    .filter((s) => s.owner === id)
    .map((s) => ({
      id: s.id,
      friend: s.friend,
      activity: s.activity,
      date: s.date,
      start: s.start,
      end: s.end,
      match: mutual(space, s),
    }))
}

function travelFor(space, id) {
  const { venues, travel, members } = space
  const mine = travel[id] ?? { times: {}, trips: [] }
  const comparable = members
    .map((m) => travel[m.id])
    .filter((t) => t && venues.every((v) => Number.isInteger(t.times[v.id])))
  let best
  if (venues.length >= 2 && comparable.length >= 2) {
    // Use the same travelers for every candidate. Minimize the greatest cumulative
    // burden first, then the total journey. No location tracking or address needed.
    const scores = venues.map((v) => {
      const loads = comparable.map((t) =>
        t.trips.slice(0, 3).reduce((sum, trip) => sum + trip.minutes, t.times[v.id]),
      )
      return { id: v.id, peak: Math.max(...loads), total: loads.reduce((a, b) => a + b, 0) }
    })
    best = scores.sort((a, b) => a.peak - b.peak || a.total - b.total)[0].id
  }
  return { venues, best, ...mine }
}
function loadSpace(db, room, row = db.one('SELECT body,version FROM meetups WHERE room=?', room)) {
  const data = row
    ? db.open('meetups:' + room, row.body)
    : { events: [], signals: [], venues: [], travel: {} }
  const members = db.meetupMembers(room)
  data.signals = data.signals.filter((s) => at(s.date, s.end) > Date.now())
  const space = { ...data, room, version: row?.version ?? uid(), members }
  if (space.sample) for (const event of space.events) demoVotes(space, event)
  return space
}
function save(db, space) {
  const { members, room, version, admin, ...data } = space
  db.run(
    'INSERT OR REPLACE INTO meetups(room,version,body) VALUES(?,?,?)',
    room,
    version,
    db.seal('meetups:' + room, data),
  )
}
function snapshot(space, id) {
  const person = space.members.find((m) => m.id === id)
  check(person)
  return {
    sample: !!space.sample,
    members: space.members.map(({ id, name, username }) => ({ id, name, username })),
    events: space.events.map((e) => eventView(space, e, person)),
    quiet: quietFor(space, id),
    travel: travelFor(space, id),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tomorrow: nextDay(),
  }
}
export function meetupSummary(db, room, id) {
  const row = db.one('SELECT body,version FROM meetups WHERE room=?', room)
  if (!row) return
  const view = snapshot(loadSpace(db, room, row), id)
  // Even the presence of a new row could reveal a one-sided invite in a two-person room.
  if (
    !view.sample &&
    !view.quiet.length &&
    !view.travel.venues.length &&
    !view.travel.trips.length &&
    !view.events.length
  )
    return
  return {
    key: hash(JSON.stringify(view)),
    sample: view.sample,
    active: view.events.filter((e) => e.status !== 'past').length,
    matches: view.quiet.filter((s) => s.match).length,
  }
}

function saveSignal(space, person, input) {
  const friend = space.members.find((m) => m.id === input.friend)
  invalid(friend && friend.id !== person.id, 'Choose a friend in this group.')
  invalid(activities.includes(input.activity), 'Choose an activity.')
  const { start, end } = interval(input.from, input.until, 30)
  const date = future(input.date, start)
  const existing = space.signals.find((s) => s.owner === person.id && s.friend === friend.id)
  stale((existing?.id ?? null) === (input.id ?? null))
  if (existing) space.signals.splice(space.signals.indexOf(existing), 1)
  const signal = {
    id: uid(),
    owner: person.id,
    friend: friend.id,
    activity: input.activity,
    date,
    start,
    end,
  }
  space.signals.push(signal)
  return signal
}

function demoVotes(space, event) {
  if (!space.sample) return
  const chosen = space.sample.slice(0, event.kind === 'turnout' ? event.min - 1 : space.sample.length)
  for (const id of chosen) {
    const member = space.members.find((m) => m.id === id)
    const view = eventView(space, event, member)
    if (view.canJoin) cast(space, event, member, { yes: true, extra: view.canAdd, token: view.token })
  }
}
function addEvent(space, person, input) {
  const event = createEvent(person.id, input, space.members.length)
  space.events = space.events.filter((e) => at(e.date, e.end) > Date.now())
  invalid(space.events.length < 24, 'Close an older meetup before adding another.')
  space.events.unshift(event)
  if (space.sample) {
    if (event.kind === 'flex') {
      for (const id of space.sample) event.replies[id] = { start: 0, end: 1439, cap: 100000 }
    }
    demoVotes(space, event)
  }
  return event
}
function change(space, person, input) {
  const id = person.id
  switch (input.op) {
    case 'create': {
      invalid(space.members.length >= 2, 'Invite a friend to the group first.')
      return addEvent(space, person, input).id
    }
    case 'reply':
    case 'vote':
    case 'cancel': {
      const event = space.events.find((e) => e.id === input.id)
      stale(event)
      if (input.op === 'cancel') {
        check(event.host === id, 'Only the organizer can close this meetup.')
        space.events.splice(space.events.indexOf(event), 1)
      } else if (input.op === 'vote') cast(space, event, person, input)
      else {
        const view = eventView(space, event, person)
        stale(event.kind === 'flex' && view.status !== 'past')
        // The form is personal. A different member can respond at the same time.
        stale(JSON.stringify(view.reply ?? null) === JSON.stringify(input.previous ?? null))
        const next = reply(input)
        if (JSON.stringify(next) !== JSON.stringify(view.reply)) {
          event.replies[id] = next
          event.votes = {}
          event.round = uid()
          demoVotes(space, event)
        }
      }
      break
    }
    case 'signal':
      saveSignal(space, person, input)
      break
    case 'forget':
    case 'accept': {
      const mine = space.signals.find((s) => s.id === input.id && s.owner === id)
      stale(mine)
      if (input.op === 'forget') space.signals.splice(space.signals.indexOf(mine), 1)
      else {
        const match = mutual(space, mine)
        stale(match && match.token === input.token)
        invalid(typeof input.yes === 'boolean', 'Choose whether to accept.')
        mine.accepted = input.yes ? match.token : null
        if (space.sample?.includes(mine.friend)) {
          space.signals.find((s) => s.owner === mine.friend && s.friend === id).accepted = match.token
        }
      }
      break
    }
    case 'venue': {
      const name = text(input.name)
      invalid(space.venues.length < 8, 'This group already has eight meeting spots.')
      invalid(
        !space.venues.some((v) => v.name.toLowerCase() === name.toLowerCase()),
        'That spot is already in the list.',
      )
      const venue = { id: uid(), name }
      space.venues.push(venue)
      space.sample?.forEach((member, index) => {
        space.travel[member].times[venue.id] = 12 + index * 6
      })
      break
    }
    case 'deleteVenue': {
      check(person.id === space.admin, 'Only the group owner can remove meeting spots.')
      stale(space.venues.some((v) => v.id === input.id))
      space.venues = space.venues.filter((v) => v.id !== input.id)
      for (const t of Object.values(space.travel)) delete t.times[input.id]
      break
    }
    case 'estimates':
    case 'trip':
    case 'removeTrip': {
      const travel = (space.travel[id] ??= { times: {}, trips: [] })
      if (input.op === 'estimates') {
        invalid(input.times && typeof input.times === 'object', 'Enter journey times.')
        const times = {}
        for (const v of space.venues) {
          stale(Object.hasOwn(input.times, v.id))
          if (input.times[v.id] !== null) times[v.id] = number(input.times[v.id], 0, 720)
        }
        travel.times = times
      } else if (input.op === 'trip') {
        const place = space.venues.find((v) => v.id === input.venue)
        stale(place)
        travel.trips.unshift({
          id: uid(),
          place: place.name,
          minutes: number(input.minutes, 0, 720),
          at: Date.now(),
        })
        travel.trips = travel.trips.slice(0, 3)
      } else travel.trips = travel.trips.filter((t) => t.id !== input.id)
      break
    }
    default:
      invalid(false, 'Unknown meetup action.')
  }
}

export function meetups(db, room, id, input) {
  const info = db.require(id, room)
  if (input.op === 'read') return { view: snapshot(loadSpace(db, room), id) }
  return db.transaction(() => {
    const space = loadSpace(db, room)
    const person = space.members.find((m) => m.id === id)
    space.admin = info.creator
    const created = change(space, person, input)
    save(db, space)
    return { created, view: snapshot(space, id) }
  })
}

// Accessible only through the guest preview. Synthetic members have no sessions.
// A new sample never adds a participant or an approval to an existing group.
export function sampleMeetups(db, person) {
  const room = db.create(person, 'The regulars')
  return db.transaction(() => {
    const sample = ['Mia', 'Leo', 'Nina', 'Mate'].map((name) => {
      const id = uid()
      db.run(
        'INSERT INTO people VALUES(?,?,?,?,?)',
        id,
        name,
        id + '@sample.invalid',
        uid(),
        Buffer.from(uid() + uid().slice(0, 28)),
      )
      db.run('INSERT INTO member_profiles(account,username) VALUES(?,?)', id, 'sample_' + id.slice(0, 8))
      db.run('INSERT INTO roster(room,person) VALUES(?,?)', room, id)
      return id
    })
    const space = loadSpace(db, room)
    space.sample = sample
    const owner = space.members.find((m) => m.id === person)
    const date = nextDay()
    const birthday = addEvent(space, owner, {
      kind: 'flex',
      title: 'Mia’s birthday',
      date,
      place: 'Harbor Square fountain',
      price: 0,
      from: '18:00',
      until: '20:00',
      duration: 20,
      extra: { title: 'Dinner at Ember', price: 18, place: 'Ember, next door', from: '20:00', duration: 60 },
    })
    birthday.replies[sample[0]].start = 1170
    birthday.replies[sample[1]].end = 1200
    addEvent(space, owner, {
      kind: 'turnout',
      title: 'Game night',
      date,
      place: 'The clubhouse',
      price: 0,
      from: '21:30',
      duration: 60,
      min: 3,
    })
    saveSignal(
      space,
      space.members.find((m) => m.id === sample[0]),
      { friend: person, activity: 'Coffee', date, from: '15:30', until: '17:00' },
    )
    space.venues = ['Harbor Square', 'Oak Street Café', 'Riverside Park'].map((name) => ({ id: uid(), name }))
    const estimates = [
      [12, 35, 22],
      [36, 9, 24],
      [20, 20, 16],
      [13, 21, 29],
      [25, 28, 10],
    ]
    for (const [i, id] of [person, ...sample].entries()) {
      const trips = [0, 1, 2].map((j) => ({
        id: uid(),
        place: space.venues[j].name,
        minutes: [12, 43, 15, 12, 23][i],
        at: Date.now() - (j + 1) * 86400000,
      }))
      const times = Object.fromEntries(space.venues.map((v, j) => [v.id, estimates[i][j]]))
      space.travel[id] = { times, trips }
    }
    save(db, space)
    return { room, view: snapshot(space, person) }
  })
}
