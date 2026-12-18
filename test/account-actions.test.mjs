import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../service/http.mjs'

const work = 'ca_fixture_work'
const home = 'ca_fixture_home'
const other = 'ca_fixture_other'
const fields = {
  to: 'participant@example.test, second@example.test',
  cc: 'copy@example.test',
  bcc: 'blind@example.test',
  subject: 'Private review · 18:30',
  body: 'Can we rehearse tomorrow?\n\nThank you! 🌅',
}
const review = ({ id, revision }) => ({ id, revision })
const prepare = (accountId, overrides = {}) => ({
  op: 'prepare',
  kind: 'gmail',
  accountId,
  fields,
  nonce: randomUUID(),
  ...overrides,
})
const approve = (card) => ({ op: 'approve', ...review(card) })
const mailbox = 'https://gmail.googleapis.com/gmail/v1/users/me/'
const owner = (actor) => 'rally_' + createHash('sha256').update(actor).digest('hex')

// All provider requests terminate here. Only the local HTTP server uses a socket.
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-account-actions-'))
  let app, base
  const connections = new Map()
  const calls = []
  const unexpected = []
  const fail = (target) => {
    unexpected.push(String(target))
    throw new Error('Unexpected provider request')
  }
  async function appTransport(target, opts) {
    const url = new URL(target)
    if (url.origin !== 'https://backend.composio.dev' || opts.redirect !== 'error') return fail(target)
    if (url.pathname === '/api/v3.1/connected_accounts' && opts.method === 'GET') {
      // Include a foreign row so the service must independently validate ownership.
      return Response.json({
        items: [...connections.values()].map((account) => ({
          id: account.id,
          toolkit: { slug: account.busy ? 'googlecalendar' : 'gmail' },
          user_id: account.uid,
          status: 'ACTIVE',
          state: { val: { displayName: account.name, access_token: 'never-display' } },
        })),
      })
    }
    if (opts.method === 'DELETE') {
      const id = url.pathname.split('/').at(-1)
      if (!connections.delete(id)) return fail(target)
      return Response.json({ success: true })
    }
    if (url.pathname !== '/api/v3.1/tools/execute/proxy' || opts.method !== 'POST') return fail(target)
    const request = JSON.parse(opts.body)
    const account = connections.get(request.connected_account_id)
    if (!account) return fail(target)
    calls.push(request)
    if (
      account.busy &&
      request.method === 'POST' &&
      request.endpoint === 'https://www.googleapis.com/calendar/v3/freeBusy'
    ) {
      const { timeMin, timeMax } = request.body
      const [start, end] = account.busy.map((offset) =>
        new Date(Date.parse(timeMin) + offset * 60000).toISOString(),
      )
      return Response.json({
        status: 200,
        data: {
          timeMin,
          timeMax,
          calendars: { primary: { busy: [{ start, end }], note: 'calendar-canary' } },
        },
      })
    }
    if (
      account.busy &&
      request.method === 'POST' &&
      request.endpoint === 'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none'
    )
      return Response.json({
        status: 200,
        data: { id: 'ca1endar123', status: 'confirmed', description: 'do-not-return' },
      })
    if (request.method === 'GET' && request.endpoint === mailbox + 'profile?fields=emailAddress') {
      if (account.profileError)
        return Response.json({ status: 403, data: { error: 'private-provider-error' } })
      return Response.json({ status: 200, data: { emailAddress: account.address } })
    }
    if (request.method === 'GET' && request.endpoint === mailbox + 'labels/INBOX?fields=messagesUnread')
      return Response.json({ status: 200, data: { messagesUnread: account.unread } })
    if (request.method === 'POST' && request.endpoint === mailbox + 'messages/send') {
      if (account.deliveryError) throw new Error('ambiguous-provider-failure')
      return Response.json({ status: 200, data: { id: 'fixture_message_1' } })
    }
    return fail(target)
  }
  async function restart() {
    if (app) await app.close()
    app = application({
      directory,
      env: { RALLY_DEMO: '0', COMPOSIO_API_KEY: 'fixture' },
      appTransport,
      provider: fail,
      transport: { fetch: fail },
      logoTransport: null,
    })
    base = await app.listen()
  }
  await restart()
  t.after(async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true })
    assert.deepEqual(unexpected, [])
  })
  async function member(name) {
    let actor, cookie
    async function request(path, body, status = 200) {
      const response = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie: cookie || '', origin: base, 'content-type': 'application/json' },
        body: body ? JSON.stringify({ actor, room, ...body }) : undefined,
      })
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      const data = await response.json()
      if (status !== null) assert.equal(response.status, status, path + ' ' + JSON.stringify(data.error))
      return status === null ? response.status : data
    }
    await request('signup', { name, email: name + '@fixture.test', password: randomUUID() })
    actor = (await request('state')).me.id
    return {
      actor,
      request,
      state: async (id = room) => (await request('state?room=' + id)).room,
      apps: (action, props = {}, status) => request('apps', { action, ...props }, status),
      action: (body, status) => request('action', body, status),
      chat: (text, accountId, priv = true, status) =>
        request('send', { text, accountId, private: priv, nonce: randomUUID() }, status),
    }
  }
  let room
  const first = await member('First')
  const second = await member('Second')
  room = (await first.request('create', { name: 'Crew' })).room
  const alternate = (await first.request('create', { name: 'Separate' })).room
  await second.request('join', await first.request('invite', {}))
  for (const [id, person, name, address, unread] of [
    [work, first, 'Work inbox', 'office@example.test', 4351],
    [home, first, 'Home inbox', 'personal@example.test', 9917],
    [other, second, 'Other inbox', 'someone@example.test', 1082],
  ])
    connections.set(id, { id, uid: owner(person.actor), name, address, unread })
  const writes = () => calls.filter((c) => c.endpoint === mailbox + 'messages/send')
  const profiles = () => calls.filter((c) => c.endpoint === mailbox + 'profile?fields=emailAddress')
  return { first, second, alternate, connections, calls, writes, profiles, restart }
}

test('two Gmail labels, per-member defaults and private count selection persist across rooms and restart', async (t) => {
  const { first, second, alternate, calls, restart } = await fixture(t)
  const { accounts } = await first.apps('connections')
  assert.deepEqual(
    accounts.map((a) => [a.id, a.label, a.isDefault]),
    [
      [work, 'Work inbox', false],
      [home, 'Home inbox', false],
    ],
  )
  assert.doesNotMatch(JSON.stringify(accounts), /never-display|access_token|Other inbox/)
  await second.apps('rename', { accountId: home, label: 'Stolen' }, 409)
  await first.apps('default', { accountId: other }, 409)
  await first.apps('rename', { accountId: work, label: 'Office' })
  await first.apps('rename', { accountId: home, label: '  office  ' }, 409)
  await first.apps('rename', { accountId: home, label: 'Evenings' })
  await first.chat('How many unread Gmail messages?')
  const pick = (await first.state()).private.at(-1).pick
  assert.deepEqual(pick.options, [
    { id: work, label: 'Office' },
    { id: home, label: 'Evenings' },
  ])
  assert.equal(calls.length, 0)
  await first.chat(pick.request, home, false, 400)
  await first.chat(pick.request, other)
  assert.equal(calls.length, 0)
  await first.chat(pick.request, home)
  assert.match((await first.state()).private.at(-1).text, /9917/)
  await first.apps('default', { accountId: work })
  await restart()
  await first.chat(pick.request)
  assert.match((await first.state()).private.at(-1).text, /4351/)
  await first.chat('How many unread Gmail messages from Evenings?')
  assert.match((await first.state()).private.at(-1).text, /9917/)
  await first.chat(pick.request, home)
  assert.deepEqual(
    calls.map((c) => c.connected_account_id),
    [home, work, home, home],
  )
  assert.equal((await first.state(alternate)).private.length, 0)
  assert.equal((await first.apps('connections')).accounts.find((a) => a.isDefault).id, work)
  assert.deepEqual(
    (await second.apps('connections')).accounts.map((a) => a.id),
    [other],
  )
  assert.doesNotMatch(
    JSON.stringify(await second.state()),
    /9917|4351|Office|Evenings|ca_fixture|never-display/,
  )
})

test('duplicate provider names cannot silently select the first mailbox by alias', async (t) => {
  const { first, connections, calls } = await fixture(t)
  connections.get(work).name = connections.get(home).name = 'Shared'
  await first.chat('How many unread Gmail messages from Shared?')
  assert.equal((await first.state()).private.at(-1).pick.options.length, 2)
  await first.chat('Email participant@example.test from Shared saying Check this draft')
  const card = (await first.state()).actions[0]
  assert.equal(card.status, 'draft')
  assert.equal(card.accountId, undefined)
  await first.action(approve(card), 409)
  assert.equal(calls.length, 0)
})

test('an edit keeps the chosen sender across default changes and approval sends exactly the reviewed Gmail content once', async (t) => {
  const { first, second, alternate, writes, profiles, restart } = await fixture(t)
  await first.action(prepare(other), 409)
  await first.action(prepare(undefined), 409)
  await first.apps('rename', { accountId: home, label: 'Personal mailbox' })
  const input = prepare(home)
  const { id } = await first.action(input)
  assert.equal((await first.action(input)).id, id)
  const original = (await first.state()).actions[0]
  assert.equal(original.status, 'pending')
  assert.equal(original.label, 'Personal mailbox')
  assert.equal(original.from, 'personal@example.test')
  assert.equal(original.accountId, home)
  assert.deepEqual(original.fields, fields)
  await second.action(approve(original), 404)
  await first.action({ ...approve(original), room: alternate }, 404)
  await first.action({ ...approve(original), accountId: work }, 400)
  await first.action({ ...approve(original), fields: { ...fields, to: 'substitute@example.test' } }, 400)
  await first.apps('default', { accountId: work })
  const edited = {
    ...fields,
    subject: 'Updated rehearsal · 19:00',
    body: 'Exact wording.\n\nKeep this formatting! 🌊',
  }
  await first.action({ op: 'edit', ...review(original), fields: edited })
  const current = (await first.state()).actions[0]
  assert.equal(current.id, id)
  assert.notEqual(current.revision, original.revision)
  assert.equal(current.accountId, home)
  assert.equal(current.from, 'personal@example.test')
  assert.deepEqual(current.fields, edited)
  await first.action(approve(original), 409)
  await first.action({ op: 'edit', ...review(original), fields }, 409)
  assert.equal(writes().length, 0)
  assert.equal(profiles().length, 2)
  const results = await Promise.all([
    first.action(approve(current), null),
    first.action(approve(current), null),
  ])
  assert.deepEqual(results.sort(), [200, 409])
  assert.ok(profiles().length >= 3)
  assert.ok(profiles().every((c) => c.method === 'GET' && c.connected_account_id === home))
  assert.equal((await first.state()).actions[0].status, 'sent')
  await restart()
  await first.action(approve(current), 409)
  assert.equal((await first.state()).actions[0].status, 'sent')
  assert.equal(writes().length, 1)
  const sent = writes()[0]
  assert.equal(sent.connected_account_id, home)
  assert.equal(sent.endpoint, mailbox + 'messages/send')
  assert.deepEqual(Object.keys(sent.body), ['raw'])
  const [headers, body] = Buffer.from(sent.body.raw, 'base64url')
    .toString('utf8')
    .replace(/\r\n /g, ' ')
    .split('\r\n\r\n')
  for (const field of ['To', 'Cc', 'Bcc'])
    assert.ok(headers.split('\r\n').includes(field + ': ' + edited[field.toLowerCase()]))
  const subject = headers.match(/^Subject: =\?UTF-8\?B\?([^?]+)\?=/m)
  assert.equal(Buffer.from(subject[1], 'base64').toString(), edited.subject)
  assert.equal(Buffer.from(body, 'base64').toString(), edited.body)
  assert.deepEqual((await second.state()).actions, [])
  assert.deepEqual((await first.state(alternate)).actions, [])
  assert.doesNotMatch(
    JSON.stringify(await second.state()),
    /Personal mailbox|Exact wording|personal@|blind@|ca_fixture|Updated rehearsal/,
  )
})

test('failed or changed mailbox identity blocks preparation and approval without sending', async (t) => {
  const { first, connections, writes, profiles } = await fixture(t)
  const mailbox = connections.get(home)
  mailbox.profileError = true
  await first.action(prepare(home), 409)
  assert.deepEqual((await first.state()).actions, [])
  mailbox.profileError = false
  await first.action(prepare(home))
  const card = (await first.state()).actions[0]
  mailbox.profileError = true
  const rejected = await first.action(approve(card), 409)
  assert.doesNotMatch(JSON.stringify(rejected), /private-provider-error/)
  mailbox.profileError = false
  mailbox.address = 'changed@example.test'
  await first.action(approve(card), 409)
  assert.equal(profiles().length, 4)
  assert.equal(writes().length, 0)
})

test('disconnect revokes pending actions for precisely that connection, across groups and restarts', async (t) => {
  const { first, second, alternate, restart, writes } = await fixture(t)
  await first.apps('default', { accountId: home })
  await first.action(prepare(undefined))
  await first.action(prepare(work))
  await first.action(prepare(home, { room: alternate }))
  const pending = (await first.state()).actions.find((card) => card.accountId === home)
  await second.apps('disconnect', { accountId: home }, 502)
  const remaining = await first.apps('disconnect', { accountId: home })
  assert.deepEqual(
    remaining.accounts.map((a) => [a.id, a.isDefault]),
    [[work, false]],
  )
  await restart()
  for (const group of [await first.state(), await first.state(alternate)])
    assert.equal(group.actions.find((card) => card.accountId === home).status, 'revoked')
  assert.equal((await first.state()).actions.find((card) => card.accountId === work).status, 'pending')
  await first.action(approve(pending), 409)
  assert.equal(writes().length, 0)
})

test('an ambiguous write stays uncertain across restart and approval replay cannot send twice', async (t) => {
  const { first, connections, writes, restart } = await fixture(t)
  connections.get(work).deliveryError = true
  await first.action(prepare(work))
  const card = (await first.state()).actions[0]
  await first.action(approve(card))
  await restart()
  assert.equal((await first.state()).actions[0].status, 'uncertain')
  await first.action(approve(card), 409)
  assert.equal(writes().length, 1)
})

test('two calendars must agree on availability and disconnect invalidates a previously approved meeting', async (t) => {
  const { first, second, connections, calls, restart } = await fixture(t)
  for (const [id, busy] of [
    ['ca_calendar_home', [0, 30]],
    ['ca_calendar_work', [30, 60]],
  ]) {
    connections.set(id, { id, uid: owner(first.actor), name: 'Calendar ' + id, busy })
  }
  await first.apps('connections')
  await restart()
  await second.chat('@Rally find 30 minutes tomorrow for a pitch rehearsal', undefined, false)
  const { plan } = await second.state()
  assert.equal(plan.start, '10:00')
  assert.deepEqual(calls.map((c) => c.connected_account_id).sort(), ['ca_calendar_home', 'ca_calendar_work'])
  for (const c of calls) assert.deepEqual(c.body.items, [{ id: 'primary' }])
  for (const person of [first, second]) await person.request('vote', { id: plan.id, yes: true })
  assert.equal((await second.state()).plan.status, 'approved')
  await first.apps('disconnect', { accountId: 'ca_calendar_work' })
  assert.equal((await second.state()).plan.status, 'stale')
  await second.chat('@Rally replan', undefined, false)
  const state = await second.state()
  assert.equal(state.plan.start, '09:30')
  assert.equal(calls.length, 3)
  assert.equal(calls.at(-1).connected_account_id, 'ca_calendar_home')
  assert.doesNotMatch(JSON.stringify(state), /ca_calendar|calendar-canary|fingerprint/)
})

test('calendar hold is private, requires the current approved plan, rechecks availability, and saves once per account', async (t) => {
  const { first, second, calls, connections, restart } = await fixture(t)
  const cal = 'ca_calendar_personal'
  for (const id of [cal, 'ca_other_calendar']) {
    connections.set(id, { id, uid: owner(first.actor), name: id, busy: [40, 45] })
  }
  await first.apps('connections')
  await first.chat('@Rally find 30 minutes tomorrow for a pitch rehearsal', undefined, false)
  const { plan } = await first.state()
  const draft = () => ({
    op: 'prepare',
    kind: 'googlecalendar',
    planId: plan.id,
    accountId: cal,
    nonce: randomUUID(),
  })
  await first.action({ ...draft(), planId: undefined }, 409)
  await first.request('vote', { id: plan.id, yes: true })
  await first.action(draft(), 409)
  await second.request('vote', { id: plan.id, yes: true })
  await first.action({ ...draft(), fields: { title: 'different' } }, 400)
  await first.action(draft())
  await first.action(draft())
  const [a, b] = (await first.state()).actions
  assert.deepEqual(
    a.fields,
    Object.fromEntries(['title', 'date', 'start', 'end', 'zone'].map((k) => [k, plan[k]])),
  )
  assert.equal((await second.state()).actions.length, 0)
  await first.action({ op: 'edit', ...review(a), fields: { ...a.fields, end: '10:00' } }, 400)
  const events = () => calls.filter((c) => c.endpoint.includes('/events?'))
  connections.get(cal).busy = [0, 5]
  await first.action(approve(a), 409)
  assert.equal(events().length, 0)
  connections.get(cal).busy = [40, 45]
  const statuses = await Promise.all([a, b].map((c) => first.action(approve(c), null)))
  assert.deepEqual(statuses.sort(), [200, 409])
  const [event] = events()
  assert.equal(events().length, 1)
  assert.equal(event.connected_account_id, cal)
  assert.equal(event.body.visibility, 'private')
  assert(!('attendees' in event.body))
  await restart()
  const history = (await first.state()).actions
  assert.equal(history.find((c) => c.status === 'sent').receipt, 'ca1endar123')
  assert.doesNotMatch(JSON.stringify(history), /do-not-return/)
  for (const c of history) await first.action(approve(c), 409)
  await first.chat('I can only make it from 15:00.', undefined, false)
  assert((await first.state()).actions.some((c) => c.status === 'stale'))
  assert.equal(events().length, 1)
})
