import test from 'node:test'
import assert from 'node:assert/strict'
import { createApps } from '../service/apps.mjs'
import { hash } from '../service/ledger.mjs'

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
      return reply instanceof Response ? reply : Response.json(reply)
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
    { slug: 'public', name: 'Public', connectable: false, noAuth: true },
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
  assert.deepEqual(calls[2].body.multi_account, {
    enable: true,
    max_accounts_per_toolkit: 10,
    require_explicit_selection: true,
  })
  assert.equal(calls[2].body.instant, false)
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

test('second authorization creates a fresh multi-account link and cannot replace another connection', async () => {
  let n = 0
  const { manage, calls } = setup(({ path }) => {
    if (path.endsWith('/session')) return { session_id: 'session_' + ++n }
    if (path.endsWith('/toolkits'))
      return { items: [{ slug: 'gmail', connected_account: { id: 'existing' } }] }
    return { redirect_url: 'https://connect.composio.dev/link/auth' + n }
  })
  const connect = () =>
    manage('me', {
      action: 'connect',
      slug: 'gmail',
      accountId: 'existing',
      alias: 'unsafe',
      multi_account: false,
    })
  const first = await connect()
  const second = await connect()
  assert.notEqual(first.redirect, second.redirect)
  assert.deepEqual(calls[0].body, calls[3].body)
  assert.equal(calls[3].body.multi_account.enable, true)
  assert.equal(calls[5].path, '/tool_router/session/session_2/link')
  assert.deepEqual(calls[5].body, { toolkit: 'gmail' })
})

test('personal connection list returns just safe identities and only the selected account disconnects', async () => {
  const { manage, calls } = setup(({ query, method }) => {
    if (method === 'DELETE') return { success: true }
    const user = query.get('user_ids')
    const entry = (id, fields = {}) => ({ ...connected(user, 'gmail', id), ...fields })
    return {
      items: [
        entry('ca_main', {
          alias: 'old',
          state: { val: { displayName: 'me+main@example.test', access_token: 'never-copy' } },
        }),
        entry('ca_other', {
          word_id: 'fallback',
          alias: 'Work',
          state: { val: { displayName: 'https://bad.invalid' } },
        }),
        entry('ca_third', { alias: 'Bearer credential', word_id: 'quiet-castle' }),
        entry('ca_fourth', { alias: 'invalid\ntext', state: { val: { displayName: 'sk-unsafe-example' } } }),
        entry('ca_shared', { account_type: 'SHARED' }),
        entry('instant_account'),
        entry('ca_inactive', { is_disabled: true }),
        entry('ca_wrong', { user_id: 'foreign' }),
        entry('ca_inactive_config', { auth_config: { is_disabled: true } }),
        entry('ca_main'),
      ],
    }
  })
  const { accounts } = await manage('me', { action: 'connections' })
  assert.equal(calls[0].query.get('account_type'), 'PRIVATE')
  assert.deepEqual(
    accounts.map((a) => [a.id, a.label]),
    [
      ['ca_main', 'me+main@example.test'],
      ['ca_other', 'Work'],
      ['ca_third', 'quiet-castle'],
      ['ca_fourth', undefined],
    ],
  )
  assert.doesNotMatch(JSON.stringify(accounts), /unsafe|credential|never-copy|access_token|foreign|invalid/)
  const after = await manage('me', { action: 'disconnect', accountId: 'ca_other' })
  assert.equal(calls.at(-1).path, '/connected_accounts/ca_other')
  assert.deepEqual(
    after.accounts.map((a) => a.id),
    ['ca_main', 'ca_third', 'ca_fourth'],
  )
  await assert.rejects(manage('me', { action: 'disconnect', accountId: 'ca_shared' }))
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 1)
})

test('all connected calendars must match the saved fingerprint and be free for a slot', async () => {
  let ids = ['ca_work', 'ca_home']
  const { free, calls } = setup(({ body, query }) => {
    if (!body) return { items: ids.map((account) => connected(query.get('user_ids'), kit, account)) }
    const blocked = body.connected_account_id === 'ca_work' ? next : one
    return calendar(
      body.body,
      blocked.start >= body.body.timeMin && blocked.end <= body.body.timeMax ? [blocked] : [],
    )
  })
  const fingerprint = hash(JSON.stringify(['ca_home', 'ca_work']))
  const slots = [next, gap, one, one]
  assert.deepEqual(await free('me', 'group', slots, fingerprint), [false, true, false, false])
  assert.deepEqual(
    calls.slice(1).map((c) => c.body.connected_account_id),
    ['ca_home', 'ca_work', 'ca_home', 'ca_work'],
  )
  ids.push('ca_new')
  await assert.rejects(free('me', 'group', slots, fingerprint))
  ids = ['ca_home']
  await assert.rejects(free('me', 'group', slots, fingerprint))
  assert.equal(calls.filter((c) => c.method === 'POST').length, 4)
})

test('a calendar disconnected during a sibling read cancels the entire intersection', async () => {
  const ready = Promise.withResolvers(),
    resume = Promise.withResolvers()
  const { free, manage } = setup(async ({ method, body, query }) => {
    if (method === 'DELETE') return { success: true }
    if (!body) return { items: ['a', 'b'].map((id) => connected(query.get('user_ids'), kit, id)) }
    if (body.connected_account_id === 'b') {
      ready.resolve()
      await resume.promise
    }
    return calendar(body.body)
  })
  const pending = free('me', 'group', [one], hash(JSON.stringify(['a', 'b'])))
  await ready.promise
  await manage('me', { action: 'disconnect', accountId: 'a' })
  resume.resolve()
  await assert.rejects(pending, /Could not verify/)
})

test('read-only counts and list lookups require explicit selection for matching accounts', async () => {
  const { count, lookup, authorized, calls } = setup(({ path, query }) => {
    if (path === '/connected_accounts')
      return {
        items: ['gmail', 'linear'].flatMap((app) =>
          ['a', 'b'].map((id) => connected(query.get('user_ids'), app, app + '_' + id)),
        ),
      }
    if (path.endsWith('/proxy')) return { status: 200, data: { messagesUnread: 12 } }
    if (path === '/tools')
      return {
        items: [
          {
            slug: 'LINEAR_LIST_PROJECTS',
            toolkit: { slug: 'linear' },
            version: '20261218_01',
            tags: ['readOnlyHint'],
            input_parameters: {},
          },
        ],
      }
    return { successful: true, data: { projects: [{ name: 'Private project' }] } }
  })
  const intent = { app: 'linear', resource: 'project' }
  await assert.rejects(count('me', 'group', 'gmail'), { code: 'ACCOUNT_REQUIRED' })
  await assert.rejects(lookup('me', 'group', intent, assert.fail), { code: 'ACCOUNT_REQUIRED' })
  await assert.rejects(authorized('me', 'group', 'github'), { code: 'ACCOUNT_REQUIRED' })
  await assert.rejects(count('me', 'group', 'gmail', 'linear_a'))
  await assert.rejects(lookup('me', 'group', intent, assert.fail, 'other'))
  assert.ok(calls.every((c) => c.path === '/connected_accounts'))
  assert.equal(await count('me', 'group', 'gmail', 'gmail_b'), 12)
  assert.equal(calls.at(-1).body.connected_account_id, 'gmail_b')
  assert.match(await lookup('me', 'group', intent, () => 0, 'linear_a'), /Private project/)
  assert.equal(calls.at(-1).body.connected_account_id, 'linear_a')
})

test('authorized proxy and execution are pinned to an owned active account and reject mismatched tools and hosts', async () => {
  const { authorized, calls, manage } = setup(({ query, path, method }) => {
    if (method === 'DELETE') return { success: true }
    if (path === '/connected_accounts')
      return {
        items: [
          connected(query.get('user_ids'), 'outlook', 'ca_outlook'),
          connected('foreign', 'outlook', 'ca_foreign'),
        ],
      }
    if (path.endsWith('/proxy')) return { status: 202, data: '' }
    return { successful: true, data: { ok: true } }
  })
  await assert.rejects(authorized('me', 'group', 'outlook', 'ca_foreign'))
  const access = await authorized('me', 'group', 'outlook', 'ca_outlook')
  const endpoint = 'https://graph.microsoft.com/v1.0/me/sendMail'
  const args = { example: 'test' }
  for (const unsafe of [
    'http://graph.microsoft.com',
    'https://graph.microsoft.com.bad.invalid',
    'https://name@graph.microsoft.com',
    '//outside.invalid',
    'https://slack.com/api/test',
  ]) {
    await assert.rejects(access.proxy(unsafe, args, 'POST'))
  }
  await assert.rejects(access.execute('GMAIL_SEND_EMAIL', '20261218_01', args))
  await assert.rejects(access.execute('OUTLOOK_SEND_EMAIL', 'latest', args))
  await assert.rejects(access.proxy(endpoint, args, 'UNKNOWN'))
  assert.ok(calls.every((c) => c.method === 'GET'))
  assert.deepEqual(await access.proxy(endpoint, args, 'POST'), {})
  assert.deepEqual(calls.at(-1).body, {
    connected_account_id: 'ca_outlook',
    endpoint,
    method: 'POST',
    body: args,
  })
  assert.deepEqual(await access.execute('OUTLOOK_SEND_EMAIL', '20261218_01', args), { ok: true })
  assert.deepEqual(calls.at(-1).body, {
    connected_account_id: 'ca_outlook',
    user_id: calls[0].query.get('user_ids'),
    version: '20261218_01',
    arguments: args,
  })
  await manage('me', { action: 'disconnect', accountId: 'ca_outlook' })
  assert.throws(access.validate)
  await assert.rejects(access.proxy(endpoint, args, 'POST'))
  assert.equal(calls.at(-1).method, 'DELETE')
})

test('a write is never retried, provider errors are private and ambiguous outcomes are marked uncertain', async () => {
  for (const [result, unclear] of [
    [
      () => {
        throw new Error('confidential transport details')
      },
      true,
    ],
    [() => new Response('confidential', { status: 502 }), true],
    [() => new Response('confidential', { status: 400 }), false],
    [() => new Response('confidential', { status: 200 }), true],
    [() => ({ status: 503, data: {} }), true],
    [() => ({ status: 200, data: { errors: ['confidential'] } }), true],
    [() => ({ status: 403, data: { error: 'confidential' } }), false],
    [() => ({ status: 200, data: { ok: false, error: 'confidential' } }), false],
    [() => ({ status: 200, data: { ok: false } }), false],
  ]) {
    const { authorized, calls } = setup(({ path, query }) =>
      path === '/connected_accounts'
        ? { items: [connected(query.get('user_ids'), 'slack', 'ca_slack')] }
        : result(),
    )
    const { proxy } = await authorized('me', 'group', 'slack', 'ca_slack')
    await assert.rejects(proxy('https://slack.com/api/chat.postMessage', {}, 'POST'), (error) => {
      assert.doesNotMatch(error.message, /confidential/)
      assert.equal(error.code === 'DELIVERY_UNCERTAIN', unclear)
      return true
    })
    assert.equal(calls.length, 2)
  }
})

test('loss of access after dispatch hides the result without retrying an accepted action', async () => {
  let member = true
  const { authorized, calls } = setup(
    ({ path, query }) => {
      if (path === '/connected_accounts')
        return { items: [connected(query.get('user_ids'), 'github', 'ca_a')] }
      member = false
      return { status: 201, data: { id: 'sensitive-result' } }
    },
    () => member,
  )
  const { proxy } = await authorized('me', 'group', 'github', 'ca_a')
  await assert.rejects(proxy('https://api.github.com/repos/example/project/issues', {}, 'POST'), {
    code: 'DELIVERY_UNCERTAIN',
  })
  assert.equal(calls.length, 2)
})

test('accepted 201 and empty 204 return data without exposing the proxy envelope', async () => {
  let n = 0
  const { authorized } = setup(({ path, query }) => {
    if (path === '/connected_accounts')
      return { items: [connected(query.get('user_ids'), 'todoist', 'ca_t')] }
    return ++n === 1
      ? { status: 201, data: { id: 123 }, headers: { 'set-cookie': 'never-return' } }
      : { status: 204, data: null }
  })
  const { proxy } = await authorized('me', 'group', 'todoist', 'ca_t')
  assert.deepEqual(await proxy('https://api.todoist.com/api/v1/tasks', {}, 'POST'), { id: 123 })
  assert.deepEqual(await proxy('https://api.todoist.com/api/v1/tasks/123/close', {}, 'POST'), {})
})

test('the entire public catalog is eligible and project credentials are selected server-side only', async () => {
  const requests = []
  const app = createApps({
    env: { COMPOSIO_API_KEY: 'test-only', COMPOSIO_AUTH_CONFIGS: JSON.stringify({ uncommon: 'ac_demo' }) },
    guard() {},
    transport: async (target, opts) => {
      if (opts.body) requests.push(JSON.parse(opts.body))
      if (target.endsWith('/session')) return Response.json({ session_id: 'session_id' })
      if (target.endsWith('/link'))
        return Response.json({ redirect_url: 'https://connect.composio.dev/link/fixture' })
      return Response.json({
        items: [
          {
            slug: 'uncommon',
            name: 'Uncommon',
            auth_schemes: ['API_KEY'],
            meta: { description: 'Public data', categories: [{ name: 'project management' }] },
            connected_account: { id: 'hidden' },
          },
          { slug: 'open_data', name: 'Open Data', no_auth: true },
        ],
      })
    },
  })
  const { items } = await app.manage('actor', { action: 'catalog' })
  assert.equal(items[0].connectable, true)
  assert.equal(items[1].noAuth, true)
  assert.deepEqual(items[0].categories, ['project management'])
  assert(!JSON.stringify(items).includes('hidden'))
  await app.manage('actor', { action: 'connect', slug: 'uncommon', auth_configs: { uncommon: 'untrusted' } })
  assert.deepEqual(requests[0].auth_configs, { uncommon: 'ac_demo' })
  await assert.rejects(app.manage('actor', { action: 'connect', slug: 'open_data' }))
})
