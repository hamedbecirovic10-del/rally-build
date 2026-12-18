import test from 'node:test'
import assert from 'node:assert/strict'
import { createApps } from '../service/apps.mjs'

const kit = 'googlecalendar'
const connected = (user, app = kit, id = 'ca_my') => ({
  id,
  toolkit: { slug: app },
  status: 'ACTIVE',
  user_id: user,
})
const slot = (a, b) => ({ start: '2027-01-03T' + a + ':00.000Z', end: '2027-01-03T' + b + ':00.000Z' })
const one = slot('18:00', '19:00')
const next = slot('19:00', '20:00')
const gap = slot('21:00', '22:00')
const calendar = (body, busy = []) => ({
  status: 200,
  data: {
    timeMin: body.timeMin,
    timeMax: body.timeMax,
    calendars: { primary: { busy } },
  },
})

function setup(handler, allowed = () => true) {
  const calls = []
  const apps = createApps({
    guard: (person, room) => {
      if (!allowed(person, room) || person !== 'me' || room !== 'group')
        throw new Error('Membership required')
    },
    env: { COMPOSIO_API_KEY: 'test-only' },
    transport: async (target, options) => {
      const url = new URL(target)
      const call = {
        host: url.host,
        path: url.pathname.replace('/api/v3.1', ''),
        query: url.searchParams,
        method: options.method,
        body: options.body && JSON.parse(options.body),
        redirect: options.redirect,
      }
      calls.push(call)
      const reply = await handler(call)
      return Response.json(reply)
    },
  })
  return { ...apps, calls }
}

test('disabled configuration never makes requests', async () => {
  const app = createApps({ env: {}, transport: assert.fail, guard: () => {} })
  assert.deepEqual(await app.manage('me', { action: 'catalog' }), { configured: false, items: [] })
  assert.deepEqual(await app.manage('me', { action: 'connections' }), { configured: false, accounts: [] })
  await assert.rejects(app.manage('me', { action: 'connect', slug: 'gmail' }), /disabled/)
  await assert.rejects(app.free('me', 'group', [one]), /disabled/)
})

test('catalog follows cursors, strips connection metadata and binds OAuth to the signed-in user', async () => {
  const { manage, calls } = setup(({ path, query }) => {
    if (path === '/tool_router/session') return { session_id: 'trs_A' }
    if (path.endsWith('/link'))
      return { redirect_url: 'https://connect.composio.dev/link/test', link_token: 'redacted' }
    if (query.has('cursor')) return { items: [{ slug: 'public', name: 'Public', is_no_auth: true }] }
    return {
      items: [{ slug: kit, name: 'Calendar', connected_account: { id: 'sensitive' } }],
      next_cursor: 'page+=1',
    }
  })
  assert.deepEqual((await manage('me', { action: 'catalog' })).items, [
    { slug: kit, name: 'Google Calendar', connectable: true },
    { slug: 'public', name: 'Public', connectable: false },
  ])
  assert.equal(calls[1].query.get('cursor'), 'page+=1')
  await manage('me', { action: 'catalog' })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].path, '/toolkits')
  assert.equal(calls[0].query.get('limit'), '1000')
  const result = await manage('me', {
    action: 'connect',
    slug: kit,
    user_id: 'someone',
    callback_url: 'https://evil.org',
  })
  assert.deepEqual(result, { configured: true, redirect: 'https://connect.composio.dev/link/test' })
  assert.match(calls[2].body.user_id, /^rally_[a-f0-9]{64}$/)
  assert.deepEqual(calls.at(-1).body, { toolkit: kit })
  assert.ok(calls.every((call) => call.host === 'backend.composio.dev' && call.redirect === 'error'))
  await assert.rejects(manage('me', { action: 'connect', slug: '../../users' }))
  await assert.rejects(manage('me', { action: 'connect', slug: 'unexpected' }))
})

test('auth link redirects and provider failures stay private', async () => {
  const { manage } = setup(({ path }) => {
    if (path.endsWith('/session')) return { session_id: 'trs_A' }
    if (path.endsWith('/toolkits')) return { items: [{ slug: 'github' }] }
    if (path.endsWith('/link')) return { redirect_url: 'https://app.composio.dev.bad.org/link/test' }
    throw new Error('sensitive provider response')
  })
  await assert.rejects(manage('me', { action: 'connect', slug: 'github' }), /Could not verify/)
  await assert.rejects(manage('me', { action: 'connections' }), /Could not verify/)
})

test('cross-member, shared and disabled accounts are neither exposed nor detachable', async () => {
  const { manage, calls } = setup(({ query, method }) =>
    method === 'DELETE'
      ? { success: true }
      : {
          items: [
            connected(query.get('user_ids')),
            connected('other', kit, 'ca_other'),
            { ...connected(query.get('user_ids'), kit, 'ca_s'), experimental: { account_type: 'SHARED' } },
            { ...connected(query.get('user_ids'), kit, 'ca_d'), status: 'EXPIRED' },
          ],
        },
  )
  const result = await manage('me', { action: 'connections', userId: 'other' })
  assert.deepEqual(result.accounts, [{ id: 'ca_my', name: 'Google Calendar', slug: kit }])
  await assert.rejects(manage('me', { action: 'disconnect', accountId: 'ca_other' }))
  assert.ok(calls.every((c) => c.method === 'GET'))
  assert.deepEqual((await manage('me', { action: 'disconnect', accountId: 'ca_my' })).accounts, [])
  assert.equal(calls.at(-1).path, '/connected_accounts/ca_my')
  assert.equal(calls.at(-1).method, 'DELETE')
})

test('calendar checks only proposed windows and returns booleans in proposal order', async () => {
  const { free, calls } = setup(({ query, body }) => {
    if (!body) return { items: [connected(query.get('user_ids'))] }
    return calendar(body.body, body.body.timeMin === one.start ? [one] : [])
  })
  assert.deepEqual(await free('me', 'group', [gap, next, one, one]), [true, true, false, false])
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[1].body, {
    connected_account_id: 'ca_my',
    endpoint: 'https://www.googleapis.com/calendar/v3/freeBusy',
    method: 'POST',
    body: { items: [{ id: 'primary' }], timeMin: one.start, timeMax: next.end },
  })
  assert.equal(calls[2].body.body.timeMin, gap.start)
  assert.equal((await free('me', 'group', Array(48).fill(one))).length, 48)
  await assert.rejects(free('me', 'group', Array(49).fill(one)))
  await assert.rejects(free('me', 'group', [{ start: next.start, end: one.start }]))
})

test('membership is enforced before access and rechecked while results are in flight', async () => {
  let allowed = false
  const { free, calls } = setup(
    ({ query, body }) => {
      if (!body) return { items: [connected(query.get('user_ids'))] }
      allowed = false
      return calendar(body.body)
    },
    (person, room) => person === 'me' && room === 'group' && allowed,
  )
  await assert.rejects(free('me', 'group', [one]), /Membership/)
  await assert.rejects(free('me', 'other', [one]), /Membership/)
  assert.equal(calls.length, 0)
  allowed = true
  await assert.rejects(free('me', 'group', [one]), /Membership/)
  assert.equal(calls.length, 2)
})

test('unknown, ambiguous and malformed responses cannot silently become available', async () => {
  for (const data of [
    {},
    { calendars: { primary: { errors: [{ reason: 'forbidden' }], busy: [] } } },
    { calendars: { primary: { busy: [{}] } } },
    { calendars: { primary: { busy: [] }, other: { busy: [] } } },
  ]) {
    const { free } = setup(({ query, body }) =>
      !body
        ? { items: [connected(query.get('user_ids'))] }
        : { status: 200, data: { ...body.body, ...data } },
    )
    await assert.rejects(free('me', 'group', [one]))
  }
  const { free, calls } = setup(({ query }) => ({
    items: [connected(query.get('user_ids')), connected(query.get('user_ids'), kit, 'ca_two')],
  }))
  await assert.rejects(free('me', 'group', [one]))
  assert.equal(calls.length, 1)
})

test('private counts accept only fixed read queries and return integers', async () => {
  const { count, calls } = setup(({ query, body }) => {
    const user = query.get('user_ids')
    if (!body)
      return { items: [connected(user, 'gmail', 'ca_gmail'), connected(user, 'github', 'ca_github')] }
    return {
      status: 200,
      data: { messagesUnread: 7, data: { search: { issueCount: 4 } }, subject: 'private' },
    }
  })
  await assert.rejects(count('me', 'group', 'drive'))
  await assert.rejects(count('someone', 'group', 'gmail'))
  assert.equal(calls.length, 0)
  assert.equal(await count('me', 'group', 'github'), 4)
  assert.equal(await count('me', 'group', 'gmail'), 7)
  assert.equal(calls[1].body.connected_account_id, 'ca_github')
  assert.match(calls[1].body.body.query, /issueCount/)
  assert.equal(calls[3].body.connected_account_id, 'ca_gmail')
  assert.match(calls[3].body.endpoint, /labels\/INBOX\?fields=messagesUnread$/)
})

test('disconnect prevents an in-flight calendar result from reaching the planner', async () => {
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const { free, manage } = setup(async ({ query, body, method }) => {
    if (method === 'DELETE') return { success: true }
    if (!body) return { items: [connected(query.get('user_ids'))] }
    started.resolve()
    await resume.promise
    return calendar(body.body)
  })
  const pending = free('me', 'group', [one])
  await started.promise
  await manage('me', { action: 'disconnect', accountId: 'ca_my' })
  resume.resolve()
  await assert.rejects(pending, /Could not verify/)
  await assert.rejects(free('me', 'group', [one]), /Could not verify/)
})
