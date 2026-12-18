import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../service/http.mjs'
import { nextDay } from '../service/choices.mjs'

async function group(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-outings-test-'))
  let server, base, room
  const restart = async () => {
    if (server) await server.close()
    server = application({ directory, env: {}, provider: assert.fail })
    base = await server.listen()
  }
  await restart()
  t.after(async () => {
    await server.close()
    rmSync(directory, { recursive: true, force: true })
  })
  async function register(name) {
    let actor,
      cookie = ''
    async function api(path, body, expected = 200) {
      const res = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', origin: base, cookie },
        body: body ? JSON.stringify({ actor, room, ...body }) : undefined,
      })
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      const result = await res.json()
      assert.equal(res.status, expected, path + ' ' + JSON.stringify(result))
      return result
    }
    await api('signup', { name, email: name + '@example.com', password: randomUUID() })
    actor = (await api('state')).me.id
    const action = async (op = 'read', fields = {}, status) =>
      (await api('meetups', { op, ...fields }, status)).view
    return { api, action, id: actor, overview: () => api('state?overview=1') }
  }
  const [a, b, c, other] = await Promise.all(['Ana', 'Ben', 'Cal', 'Dee'].map(register))
  room = (await a.api('create', { name: 'Old friends' })).room
  async function invite(friend) {
    await friend.api('join', { code: (await a.api('invite', {})).code })
  }
  await invite(b)
  await invite(c)
  return { a, b, c, other, restart, invite, room }
}
const outing = () => ({
  date: nextDay(),
  kind: 'flex',
  title: 'Birthday',
  place: 'Fountain',
  from: '18:00',
  until: '20:00',
  duration: 20,
  price: 0,
  extra: { title: 'Dinner', place: 'Ember', from: '20:00', duration: 60, price: 18 },
})
const ballot = (e, yes = true, extra = false) => ({ id: e.id, token: e.token, yes, extra })

test('Flexible meetup uses all private windows, cost and explicit per-stop votes, persists and resets on changes', async (t) => {
  const { a, b, c, other, restart } = await group(t)
  const { id } = (await a.action('create', outing())).events[0]
  await other.action('read', {}, 403)
  await b.action('cancel', { id }, 403)
  await a.action('vote', { id, yes: true, extra: false }, 409)
  const before = await a.overview()
  const bReply = { id, from: '18:00', until: '20:00', cap: 47 }
  await b.action('reply', bReply)
  assert.deepEqual(await a.overview(), before, 'hidden reply cannot reveal who has responded')
  const anon = (await a.action()).events[0]
  assert.equal(anon.reply, undefined)
  assert.equal(anon.token, undefined)
  const aReply = { id, from: '19:30', until: '22:00', cap: 0 }
  assert.equal((await a.action('reply', aReply)).events[0].status, 'collecting')
  const e = (await c.action('reply', { id, from: '18:00', until: '21:00', cap: 25 })).events[0]
  assert.equal(e.start, 1170)
  assert.equal(e.canAdd, true)
  assert.equal(e.reply.cap, 25)
  await a.action('vote', ballot(e, true, true), 400)
  await b.action('vote', ballot(e, true, true), 400)
  await c.action('vote', ballot(e, true, true))
  await b.action('vote', ballot(e))
  const approved = (await a.action('vote', ballot(e))).events[0]
  assert.equal(approved.status, 'confirmed')
  assert.equal(approved.count, 3)
  assert.equal(approved.extraCount, 1)
  await restart()
  assert.deepEqual((await a.action()).events[0], approved)
  await a.action('vote', ballot(e, false))
  assert.equal((await c.action()).events[0].status, 'declined')
  await a.action('vote', ballot(e))
  const conflict = (await a.action('reply', { ...aReply, from: '19:45', previous: approved.reply })).events[0]
  assert.equal(conflict.status, 'conflict')
  assert.equal((await b.action()).events[0].vote, undefined)
  await c.action('vote', ballot(e), 409)
  const changed = (await a.action('reply', { ...aReply, previous: conflict.reply })).events[0]
  assert.equal(changed.start, e.start)
  assert.notEqual(changed.token, e.token)
  await a.action('vote', ballot(e), 409)
  await a.action('reply', { id, pass: true, previous: changed.reply })
  assert.equal((await c.action()).events[0].status, 'conflict')
  assert.equal((await c.action()).events[0].reply.pass, undefined)
  await a.action('cancel', { id })
  assert.equal((await c.action()).events.length, 0)
})

test('Minimum turnout counts individual yes votes, reopens on withdrawal and respects private group limits', async (t) => {
  const { a, b, c, other, invite } = await group(t)
  const options = { ...outing(), kind: 'turnout', min: 2, price: 8, extra: null }
  await a.action('create', { ...options, min: 4 }, 400)
  const e = (await a.action('create', options)).events[0]
  await a.action('vote', ballot(e))
  assert.equal((await a.action('vote', ballot(e))).events[0].count, 1)
  await c.action('vote', ballot(e, false))
  assert.equal((await b.action('vote', ballot(e))).events[0].status, 'confirmed')
  assert.equal((await a.action('vote', ballot(e, false))).events[0].status, 'voting')
  await c.api('send', { text: 'My max is €5', private: true, nonce: randomUUID() })
  const updated = (await c.action()).events[0]
  assert.equal(updated.canJoin, false)
  assert.equal(updated.count, 0)
  await c.action('vote', ballot(updated), 400)
  await a.action('vote', ballot(e), 409)
  await a.action('vote', ballot(updated))
  await invite(other)
  await b.action('vote', ballot(updated), 409)
  assert.equal((await other.action()).events[0].count, 0)
})
test('Quiet invites are invisible until reciprocal, match only the same activity in a 30-minute overlap, and withdraw privately', async (t) => {
  const { a, b, c, other, restart } = await group(t)
  const before = await b.overview()
  const outsiderView = await c.overview()
  const signal = { activity: 'Coffee', date: nextDay(), from: '15:10', until: '17:00' }
  await a.action('signal', { ...signal, friend: other.id }, 400)
  const one = (await a.action('signal', { ...signal, friend: b.id })).quiet[0]
  assert.deepEqual(await b.overview(), before)
  assert.deepEqual((await b.action()).quiet, [])
  assert.equal(one.match, undefined)
  let two = (await b.action('signal', { ...signal, friend: a.id, activity: 'Walk' })).quiet[0]
  assert.equal(two.match, undefined)
  two = (await b.action('signal', { ...signal, friend: a.id, id: two.id, from: '16:45', until: '17:30' }))
    .quiet[0]
  assert.equal(two.match, undefined)
  two = (await b.action('signal', { ...signal, friend: a.id, id: two.id, from: '15:30' })).quiet[0]
  assert.equal(two.match.start, 930)
  assert.equal(two.match.confirmed, false)
  assert.deepEqual(await c.overview(), outsiderView)
  assert.deepEqual((await c.action()).quiet, [])
  const accept = (s) => ({ id: s.id, token: two.match.token, yes: true })
  await c.action('accept', accept(one), 409)
  await a.action('accept', accept(one))
  assert.equal((await b.action('accept', accept(two))).quiet[0].match.confirmed, true)
  await restart()
  assert.equal((await a.action()).quiet[0].match.confirmed, true)
  await c.api('send', { text: 'I am unavailable at 15:30.', private: true, nonce: randomUUID() })
  assert.equal((await a.action()).quiet[0].match.confirmed, true)
  assert.equal((await b.action()).quiet[0].match.token, two.match.token)
  await a.api('send', {
    text: 'I am unavailable at 15:30. Keep this private.',
    private: true,
    nonce: randomUUID(),
  })
  await a.api('send', { text: 'Clear my limits', private: true, nonce: randomUUID() })
  const renewed = (await a.action()).quiet[0].match
  assert.equal(renewed.start, two.match.start)
  assert.equal(renewed.confirmed, false)
  assert.notEqual(renewed.token, two.match.token)
  await a.action('accept', accept(one), 409)
  await b.action('forget', { id: two.id })
  assert.equal((await a.action()).quiet[0].match, undefined)
  await a.action('accept', accept(one), 409)
  assert.deepEqual(await c.overview(), outsiderView)
  await a.action('forget', { id: one.id })
  assert.deepEqual((await a.action()).quiet, [])
})
test('Travel rotates toward the burdened friend, uses comparable estimates, and shares neither minutes nor trip logs', async (t) => {
  const { a, b, c, restart } = await group(t)
  await b.action('venue', { name: 'North' })
  const [n, s] = (await a.action('venue', { name: 'South' })).travel.venues.map((v) => v.id)
  await b.action('deleteVenue', { id: n }, 403)
  await a.action('estimates', { times: { [n]: 5, [s]: 35 } })
  await b.action('estimates', { times: { [n]: 24, [s]: null } })
  assert.equal((await a.action()).travel.best, undefined)
  await b.action('estimates', { times: { [n]: 24, [s]: 5 } })
  assert.equal((await c.action()).travel.best, n)
  const trip = (await b.action('trip', { venue: n, minutes: 55 })).travel.trips[0]
  await restart()
  const others = (await c.action()).travel
  assert.equal(others.best, s)
  assert.deepEqual(others.times, {})
  assert.deepEqual(others.trips, [])
  await c.action('removeTrip', { id: trip.id })
  assert.equal((await b.action()).travel.trips.length, 1)
  assert.equal((await b.action('removeTrip', { id: trip.id })).travel.best, n)
  for (const minutes of [35, 52, 10, 5]) await b.action('trip', { venue: n, minutes })
  assert.deepEqual(
    (await b.action()).travel.trips.map((t) => t.minutes),
    [5, 10, 52],
  )
  await b.action('estimates', { times: { [n]: 24, [s]: -10 } }, 400)
  await a.action('deleteVenue', { id: n })
  assert.deepEqual((await b.action()).travel.times, { [s]: 5 })
})
test('Only isolated demo guests can start sample meetups and invalid input cannot change the room', async (t) => {
  const { a, b } = await group(t)
  await a.api('meetupDemo', {}, 403)
  await b.action('create', { ...outing(), date: '2026-02-31' }, 400)
  await b.action('create', { ...outing(), from: '19:50' }, 400)
  await b.action('create', { ...outing(), price: -1 }, 400)
  await b.action('create', { ...outing(), extra: { ...outing().extra, from: '18:20' } }, 400)
  await b.api('meetups', { actor: a.id, op: 'create', ...outing() }, 409)
  assert.deepEqual((await a.action()).events, [])
})

test('private chat blocks and busy ranges also constrain both legs of a flexible meetup', async (t) => {
  const { a, b, c } = await group(t)
  const { id } = (await a.action('create', outing())).events[0]
  for (const member of [a, b, c]) {
    await member.action('reply', { id, from: '18:00', until: '22:00', cap: 25 })
  }
  const old = (await a.action()).events[0]
  await a.action('vote', ballot(old))
  await b.api('send', {
    text: 'I am busy from 18:00 until 18:31. I am unavailable at 18:42 and unavailable at 20:10. Keep this private.',
    nonce: randomUUID(),
    private: true,
  })
  const changed = (await a.action()).events[0]
  assert.equal(changed.start, 18 * 60 + 43)
  assert.equal(changed.canAdd, true)
  assert.equal((await b.action()).events[0].canAdd, false)
  assert.doesNotMatch(JSON.stringify(changed), /18:31|18:42|20:10|busy|unavailable/)
  await a.action('vote', ballot(old), 409)
})
