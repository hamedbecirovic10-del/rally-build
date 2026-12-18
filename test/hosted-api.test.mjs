import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import jpeg from 'jpeg-js'
import { hostedApi } from '../cloud/http.mjs'
import { Ledger } from '../service/ledger.mjs'
import { createWorkspace } from '../service/workspace.mjs'
import { nextDay } from '../service/choices.mjs'

const origin = 'https://rally.example.test'
const foreign = 'https://unrelated.example.test'
const identity = (name) => ({ name, email: name + '@example.test', password: randomUUID() })
const frame = {
  active: true,
  title: 'Example page',
  url: 'https://public.example.test/',
  provider: 'Fixture browser',
  image: 'FRAME_CANARY',
  expires: Date.now() + 10000,
  text: 'EXTRACTED_CANARY',
  sessionId: 'INTERNAL_CANARY',
  wsEndpoint: 'ENDPOINT_CANARY',
  viewerId: 'VIEWER_CANARY',
}

function fixture(t, computer = async () => frame) {
  const dir = mkdtempSync(join(tmpdir(), 'rally-http-'))
  const db = new Ledger(dir)
  const env = { RALLY_PUBLIC_ORIGIN: origin, RALLY_FRONTEND_ORIGIN: origin }
  const offline = async () => assert.fail('Unexpected outbound request')
  const rooms = createWorkspace(() => ({ close() {} }), db, env, offline, offline)
  const calls = []
  const api = hostedApi({
    db,
    rooms,
    env,
    computer: async (scope, input) => {
      calls.push({ scope, input })
      return computer(scope, input)
    },
  })
  t.after(() => {
    rooms.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  async function request(
    path,
    { host = origin, source = origin, cookie = '', body, content = 'application/json', headers = {} } = {},
  ) {
    const reqHeaders = new Headers(headers)
    if (source) reqHeaders.set('origin', source)
    if (cookie) reqHeaders.set('cookie', cookie)
    if (body !== undefined) reqHeaders.set('content-type', content)
    const result = await api(
      new Request(host + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: reqHeaders,
        body: body === undefined ? undefined : body instanceof ReadableStream ? body : JSON.stringify(body),
        ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
      }),
    )
    assert.match(result.headers.get('cache-control'), /no-store/)
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(result.headers.get('referrer-policy'), 'no-referrer')
    return result
  }

  async function json(path, options, status = 200) {
    const response = await request('/api/' + path, options)
    assert.equal(response.status, status, path)
    return response.json()
  }
  async function signup(name, access) {
    const login = identity(name)
    const response = await request('/api/signup', { body: { ...login, access } })
    assert.equal(response.status, 200)
    const set = response.headers.get('set-cookie')
    assert.match(set, /^__Host-rally=[\w-]+;/)
    for (const attr of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) assert.ok(set.includes(attr))
    const cookie = set.split(';')[0]
    const joined = await response.json()
    const { me } = await json('state', { cookie })
    assert.equal(me.name, name)
    const state = (room, status) => json('state' + (room ? '?room=' + room : ''), { cookie }, status)
    const post = (path, body = {}, status) => json(path, { cookie, body: { actor: me.id, ...body } }, status)
    return { cookie, me, login, joined, state, post }
  }
  async function group() {
    const owner = await signup('Robin')
    const { room } = await owner.post('create', { name: 'Project' })
    const { code } = await owner.post('invite', { room })
    const member = await signup('Morgan', code)
    return { owner, member, room }
  }
  return { db, request, json, signup, group, calls, env }
}

test('the public frontend forwards Meetups without forwarding local diagnostics', () => {
  const routes = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url))).rewrites
  const api = routes.find((r) => r.destination.endsWith('/api/:path'))
  const allowed = new RegExp('^' + api.source.replace(':path', '') + '$')
  for (const route of ['state', 'task', 'meetups', 'consensus', 'send', 'vote'])
    assert.ok(allowed.test('/api/' + route), route)
  for (const route of ['preview', 'memory', 'meetupDemo', 'memoryDemo'])
    assert.ok(!allowed.test('/api/' + route), route)
})

test('hosted overview and meetups revalidate membership, skip preview routes and reset on signup', async (t) => {
  const { group, request, signup, env } = fixture(t)
  // A stray deployment variable cannot enable the local preview on a Worker.
  env.RALLY_MOBILE_PREVIEW = '1'
  const { owner, member, room } = await group()
  const open = { room, op: 'read' }
  for (const route of ['memory', 'preview', 'memoryDemo', 'meetupDemo']) {
    await member.post(route, open, 404)
  }
  assert.equal((await request('/api/preview', { body: {} })).status, 401)
  const outsider = await signup('Outsider')
  await outsider.post('meetups', open, 403)
  await member.post('meetups', { ...open, actor: owner.me.id }, 409)
  await owner.post('task', { room, text: 'Plan the route' })
  await owner.post('send', {
    room,
    text: 'My limit is €18 private-canary',
    private: true,
    nonce: randomUUID(),
  })
  const created = await owner.post('meetups', {
    room,
    op: 'create',
    kind: 'turnout',
    min: 2,
    title: 'After work',
    place: 'Fountain',
    date: nextDay(),
    from: '18:30',
    duration: 30,
    price: 5,
  })
  const { id, token } = created.view.events[0]
  const ballot = { room, op: 'vote', id, token, yes: true, extra: false }
  await owner.post('meetups', ballot)
  const event = (await member.post('meetups', ballot)).view.events[0]
  assert.equal(event.status, 'confirmed')
  const overview = (cookie, etag) =>
    request('/api/state?overview=1', {
      cookie,
      headers: etag ? { 'if-none-match': etag } : {},
    })
  const response = await overview(member.cookie)
  const tag = response.headers.get('etag')
  assert.ok(tag)
  const state = await response.json()
  assert.equal(state.room, undefined)
  assert.equal(state.preview, undefined)
  assert.equal(state.groups[0].meetups.active, 1)
  assert.equal(state.groups[0].tasks[0].text, 'Plan the route')
  assert.doesNotMatch(JSON.stringify(state), /private-canary|€18|memoryPreview|sources|activity/)
  assert.equal((await overview(member.cookie, tag)).status, 304)
  const { code } = await owner.post('invite', { room })
  await signup('NewMember', code)
  await member.post('meetups', ballot, 409)
  assert.equal((await member.post('meetups', open)).view.events[0].count, 0)
  const changed = await overview(member.cookie, tag)
  assert.equal(changed.status, 200)
  await member.post('logout')
  const signedOut = await overview(member.cookie, changed.headers.get('etag'))
  assert.equal(signedOut.status, 200)
  assert.deepEqual((await signedOut.json()).groups, [])
})

test('hosted requests validate origin, destination, input type and the signed-in actor', async (t) => {
  const { request, json, signup } = fixture(t)
  const anonymous = await json('state?room=guess', { source: null })
  assert.equal(anonymous.me, null)
  assert.deepEqual(anonymous.groups, [])
  assert.equal(anonymous.room, undefined)
  assert.equal(anonymous.inviteOnly, false)
  const body = identity('Casey')
  await json('signup', { body, source: foreign }, 403)
  await json('signup', { body, source: null }, 403)
  await json('signup', { body, host: foreign }, 403)
  await json('signup', { body, content: 'text/plain' }, 415)
  await json('signup', { body: [] }, 400)
  await json('signup', { body: { ...body, extra: 'a'.repeat(41000) } }, 413)
  await json('signup', { body: { ...body, access: randomUUID() } }, 403)
  await json('create', { body: { name: 'Not allowed' } }, 401)
  const owner = await signup('Casey')
  await json('state', { source: foreign, cookie: owner.cookie }, 403)
  await owner.post('create', { name: 'Wrong actor', actor: randomUUID() }, 409)
  assert.deepEqual((await owner.state()).groups, [])
  await json('login', { body: { ...owner.login, password: randomUUID() } }, 401)
  const next = await request('/api/login', { body: owner.login, cookie: owner.cookie })
  assert.equal(next.status, 200)
  assert.equal((await owner.state()).me, null)
  const cookie = next.headers.get('set-cookie').split(';')[0]
  assert.equal((await json('state', { cookie })).me.id, owner.me.id)
  const logout = await request('/api/logout', { cookie, body: { actor: owner.me.id } })
  assert.equal(logout.status, 200)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await json('state', { cookie })).me, null)
})

test('member signup consumes one room pass once, preserving other invites and private history', async (t) => {
  const { signup, json, db } = fixture(t)
  const owner = await signup('Owner')
  const { room } = await owner.post('create', { name: 'Research' })
  const { room: other } = await owner.post('create', { name: 'OTHER_ROOM_CANARY' })
  await owner.post('send', {
    room,
    private: true,
    text: 'My maximum is €18, keep PRIVATE_CANARY between us.',
    nonce: randomUUID(),
  })
  await owner.post('send', { room, private: false, text: 'Public presentation', nonce: randomUUID() })
  const { code } = await owner.post('invite', { room })
  const second = await owner.post('invite', { room })
  assert.notEqual(code, second.code)
  const purpose = await owner.post('pair', { room, platform: 'telegram' })
  await json('signup', { body: { ...identity('NoPair'), access: purpose.code } }, 403)
  await json('signup', { body: { ...owner.login, access: code } }, 409)
  const member = await signup('Member', code)
  assert.equal(member.joined.joined, true)
  await json('signup', { body: { ...identity('NoReplay'), access: code } }, 403)
  await member.post('join', { code }, 400)
  await member.post('pair', { room, platform: 'telegram' }, 403)
  await member.state(other, 403)
  await member.post('invite', { room: other }, 403)
  const visible = await member.state(room)
  assert.deepEqual(
    visible.groups.map((g) => g.id),
    [room],
  )
  assert.equal(visible.room.messages[0].text, 'Public presentation')
  assert.deepEqual(visible.room.private, [])
  assert.equal(visible.room.admin, false)
  assert.doesNotMatch(
    JSON.stringify(visible),
    /PRIVATE_CANARY|OTHER_ROOM_CANARY|€18|Owner@example.test|verifier|salt/i,
  )
  for (const value of [code, second.code, purpose.code, owner.cookie.split('=')[1]])
    assert.ok(!JSON.stringify(visible).includes(value))
  const otherMember = await signup('Teammate', second.code)
  assert.equal((await otherMember.state()).room.members.length, 3)
  assert.equal(db.rows('SELECT id FROM people').length, 3)
})

test('a concurrent invite claim cannot leave a second account or issue another session', async (t) => {
  const { signup, request, db } = fixture(t)
  const owner = await signup('Owner')
  const { room } = await owner.post('create', { name: 'Race' })
  const { code } = await owner.post('invite', { room })
  const responses = await Promise.all(
    ['One', 'Two'].map((name) => request('/api/signup', { body: { ...identity(name), access: code } })),
  )
  assert.equal(responses.filter((r) => r.status === 200).length, 1)
  const denied = responses.find((r) => r.status !== 200)
  assert.ok([400, 403].includes(denied.status))
  assert.equal(denied.headers.get('set-cookie'), null)
  assert.equal(db.members(room).length, 2)
  assert.equal(db.rows('SELECT id FROM people').length, 2)
  assert.equal(db.rows('SELECT person FROM tickets').length, 2)
})

test('computer scopes are derived server-side, separated by member and room, and absent from state', async (t) => {
  const { group, calls, request } = fixture(t, async (scope, input) => {
    if (input.op === 'stop') return { ...frame, active: false }
    if (input.op === 'refresh') throw Error('INTERNAL_CANARY')
    return { ...frame, scope }
  })
  const { owner, member, room } = await group()
  const { room: other } = await owner.post('create', { name: 'Other' })
  const task = { room, op: 'status' }
  await member.post('computer', { ...task, room: other }, 403)
  await member.post('computer', { ...task, actor: owner.me.id }, 409)
  for (const key of ['scope', 'target', 'sessionId', 'viewerId', 'accountId'])
    await owner.post('computer', { ...task, [key]: 'forged' }, 400)
  assert.equal(calls.length, 0)
  const result = await owner.post('computer', task)
  assert.deepEqual(Object.keys(result).sort(), ['active', 'expires', 'image', 'provider', 'title', 'url'])
  assert.equal(result.image, frame.image)
  await owner.post('computer', task)
  await owner.post('computer', { ...task, room: other })
  await member.post('computer', task)
  assert.equal(calls[0].scope, calls[1].scope)
  assert.equal(new Set(calls.map((c) => c.scope)).size, 3)
  assert.deepEqual(calls[0].input, { op: 'status' })
  const state = JSON.stringify(await owner.state(room))
  for (const call of calls) {
    assert.ok(!state.includes(call.scope))
    assert.ok(!JSON.stringify(result).includes(call.scope))
  }
  assert.doesNotMatch(state, /CANARY/)
  assert.deepEqual(await member.post('computer', { ...task, op: 'stop' }), { active: false })
  const failure = await request('/api/computer', {
    cookie: owner.cookie,
    body: { actor: owner.me.id, room, op: 'refresh' },
  })
  assert.equal(failure.status, 500)
  assert.doesNotMatch(await failure.text(), /CANARY|stack|\.mjs/)
})

test('signout during an active computer request discards its reply, and lost membership revokes the frame', async (t) => {
  let started = Promise.withResolvers(),
    release = Promise.withResolvers()
  const { db, group } = fixture(t, async () => {
    started.resolve()
    await release.promise
    return frame
  })
  const { owner, member, room } = await group()
  const pending = owner.post('computer', { room, op: 'status' }, 401)
  await started.promise
  await owner.post('logout')
  release.resolve()
  assert.doesNotMatch(JSON.stringify(await pending), /CANARY/)
  await owner.post('computer', { room, op: 'status' }, 401)
  started = Promise.withResolvers()
  release = Promise.withResolvers()
  const revoked = member.post('computer', { room, op: 'status' }, 403)
  await started.promise
  db.run('DELETE FROM roster WHERE room=? AND person=?', room, member.me.id)
  release.resolve()
  assert.doesNotMatch(JSON.stringify(await revoked), /CANARY/)
})

test('group photos and attachments require membership, and obsolete photo links stop working', async (t) => {
  const { db, request, group, signup } = fixture(t)
  const { owner, member, room } = await group()
  const stranger = await signup('Outside')
  const jpegBytes = jpeg.encode({ data: Buffer.alloc(16 * 16 * 4, 170), width: 16, height: 16 }, 85).data
  const body = { scope: 'group', room, image: 'data:image/jpeg;base64,' + jpegBytes.toString('base64') }
  await member.post('photo', body, 403)
  const { photo } = await owner.post('photo', body)
  assert.equal((await request(photo)).status, 401)
  assert.equal((await request(photo, { cookie: stranger.cookie })).status, 403)
  const image = await request(photo, { cookie: member.cookie, source: null })
  assert.equal(image.headers.get('content-type'), 'image/jpeg')
  assert.equal(jpeg.decode(Buffer.from(await image.arrayBuffer())).width, 16)
  await owner.post('photo', { ...body, image: null })
  assert.equal((await request(photo, { cookie: member.cookie })).status, 404)
  const file = randomUUID()
  db.saveUpload(room, file, Buffer.from('FILE_CANARY'))
  const media = '/api/media?room=' + room + '&id=' + file
  assert.equal((await request(media, { cookie: stranger.cookie })).status, 403)
  const download = await request(media, { cookie: member.cookie })
  assert.equal(download.headers.get('content-type'), 'application/octet-stream')
  assert.match(download.headers.get('content-disposition'), /^attachment;/)
  assert.equal(await download.text(), 'FILE_CANARY')
})

test('signout during request parsing prevents work from starting under the old cookie', async (t) => {
  const { request, signup, calls } = fixture(t)
  const owner = await signup('Rae')
  const { room } = await owner.post('create', { name: 'Project' })
  const read = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const data = JSON.stringify({ actor: owner.me.id, room, op: 'status' })
  const body = new ReadableStream(
    {
      async pull(controller) {
        controller.enqueue(Buffer.from(data.slice(0, 5)))
        read.resolve()
        await finish.promise
        controller.enqueue(Buffer.from(data.slice(5)))
        controller.close()
      },
    },
    { highWaterMark: 0 },
  )
  const pending = request('/api/computer', { cookie: owner.cookie, body })
  await read.promise
  await owner.post('logout')
  finish.resolve()
  const result = await pending
  assert.equal(result.status, 401)
  assert.doesNotMatch(await result.text(), /CANARY/)
  assert.equal(calls.length, 0)
})

test('public registration starts isolated, ignores forged privileges and accepts a later invitation', async (t) => {
  const { db, signup, request, json } = fixture(t)
  const owner = await signup('ProjectOwner')
  assert.deepEqual(owner.joined, { joined: false })
  const { room } = await owner.post('create', { name: 'ROOM_CANARY' })
  const { code } = await owner.post('invite', { room })
  await owner.post('send', { room, private: false, nonce: randomUUID(), text: 'PUBLIC_CANARY' })
  await owner.post('send', { room, private: true, nonce: randomUUID(), text: 'Do not share PRIVATE_CANARY' })
  const newcomer = identity('Newcomer')
  const response = await request('/api/signup', {
    body: {
      ...newcomer,
      actor: owner.me.id,
      id: owner.me.id,
      room,
      code,
      join: code,
      admin: true,
      me: owner.me,
      verified: true,
      inviteOnly: true,
      groups: [{ id: room }],
      role: 'owner',
    },
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { joined: false })
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const state = await json('state', { cookie })
  assert.notEqual(state.me.id, owner.me.id)
  assert.equal(state.me.email, newcomer.email.toLowerCase())
  assert.equal(state.me.verified, undefined)
  assert.deepEqual(state.groups, [])
  assert.equal(state.room, undefined)
  assert.doesNotMatch(JSON.stringify(state), /CANARY/)
  assert.equal(db.members(room).length, 1)
  await json('state?room=' + room, { cookie }, 403)
  await json('invite', { cookie, body: { actor: state.me.id, room } }, 403)
  const joined = await json('join', { cookie, body: { actor: state.me.id, code } })
  assert.equal(joined.room, room)
  const visible = await json('state', { cookie })
  assert.equal(visible.room.admin, false)
  assert.deepEqual(visible.room.private, [])
  assert.match(JSON.stringify(visible.room.messages), /PUBLIC_CANARY/)
  assert.doesNotMatch(JSON.stringify(visible), /PRIVATE_CANARY/)
  const blank = await signup('NoCode', '')
  assert.equal(blank.joined.joined, false)
  assert.deepEqual((await blank.state()).groups, [])
})

test('expired, malformed and non-member codes cannot register an account or redirect a valid invite', async (t) => {
  const { db, signup, json, request } = fixture(t)
  const owner = await signup('Host')
  const { room } = await owner.post('create', { name: 'Invited room' })
  const other = await owner.post('create', { name: 'Restricted room' })
  const expired = await owner.post('invite', { room })
  db.run('UPDATE passes SET expiry=? WHERE room=?', Date.now() - 1, room)
  const otherPurpose = await owner.post('pair', { room, platform: 'linq' })
  const user = identity('Invited')
  for (const access of [expired.code, otherPurpose.code, randomUUID()]) {
    const rejected = await request('/api/signup', { body: { ...user, access } })
    assert.equal(rejected.status, 403)
    assert.equal(rejected.headers.get('set-cookie'), null)
  }
  await json('signup', { body: { ...user, access: { room } } }, 400)
  assert.equal(db.rows('SELECT id FROM people').length, 1)
  const { code } = await owner.post('invite', { room })
  const registered = await request('/api/signup', {
    body: { ...user, access: code.toLowerCase(), room: other.room, actor: owner.me.id },
  })
  assert.equal(registered.status, 200)
  assert.deepEqual(await registered.json(), { joined: true })
  const cookie = registered.headers.get('set-cookie').split(';')[0]
  assert.deepEqual(
    (await json('state', { cookie })).groups.map((g) => g.id),
    [room],
  )
  await json('state?room=' + other.room, { cookie }, 403)
})

test('authentication budgets separate proxy visitors, cap forged forwarding and reserve login capacity', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { request, signup } = fixture(t)
  const owner = await signup('Host')
  const headers = {
    'cf-connecting-ip': '192.0.2.1',
    'x-vercel-forwarded-for': '198.51.100.10',
  }
  const attempt = async (i, forwarded) =>
    (
      await request('/api/signup', {
        headers: { ...headers, 'x-vercel-forwarded-for': forwarded },
        body: { ...identity('Example' + i), access: 'not-an-invite' },
      })
    ).status
  for (let i = 0; i < 30; i++) assert.equal(await attempt(i, '198.51.100.10'), 403)
  assert.equal(await attempt(30, '198.51.100.10'), 429)
  const other = await request('/api/signup', {
    headers: { ...headers, 'x-vercel-forwarded-for': '198.51.100.11' },
    body: identity('SecondUser'),
  })
  assert.equal(other.status, 200)
  for (let i = 32; i < 120; i++) assert.equal(await attempt(i, '203.0.113.' + i), 403)
  assert.equal(await attempt(120, '203.0.113.120'), 429)
  assert.equal((await request('/api/login', { headers, body: owner.login })).status, 200)
  now += 60000
  assert.equal((await request('/api/signup', { headers, body: identity('ThirdUser') })).status, 200)
})

test('email attempt limits normalize addresses across clients without blocking a different member', async (t) => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { json, signup } = fixture(t)
  const user = identity('Participant')
  for (let i = 0; i < 13; i++)
    await json(
      'signup',
      {
        headers: { 'cf-connecting-ip': '192.0.2.' + i },
        body: {
          ...user,
          email: i % 2 ? user.email : ' ' + user.email.toUpperCase() + ' ',
          access: 'invalid',
        },
      },
      i === 12 ? 429 : 403,
    )
  assert.equal((await signup('Different')).joined.joined, false)
})

test('shared browser and terminal limits cap bursts across users but keep status, stop and onboarding available', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { env, group, signup, calls } = fixture(t)
  const jobs = []
  env.COMPUTER = {
    idFromName: (scope) => scope,
    get: () => ({
      shell: async (input) => {
        jobs.push(input)
        return { active: false }
      },
    }),
  }
  const { owner, member, room } = await group()
  const people = [owner, member]
  for (let i = 0; i < 4; i++) {
    const { code } = await owner.post('invite', { room })
    people.push(await signup('Guest' + i, code))
  }
  const browser = { room, op: 'refresh' }
  for (let i = 0; i < 180; i++) {
    if (i === 40) await owner.post('computer', { room, op: 'scroll', dy: 100 }, 429)
    await people[Math.floor(i / 40)].post('computer', browser)
  }
  assert.equal(calls.length, 180)
  await people[5].post('computer', browser, 429)
  await people[5].post('send', { room, text: 'hello', nonce: randomUUID(), private: false }, 429)
  assert.equal(calls.length, 180)
  const run = { room, op: 'run', command: 'echo fixture' }
  for (let i = 0; i < 60; i++) {
    if (i === 20) await owner.post('terminal', run, 429)
    await people[Math.floor(i / 20)].post('terminal', run)
  }
  await people[5].post('terminal', run, 429)
  assert.equal(jobs.length, 60)
  for (const op of ['status', 'stop']) {
    await people[5].post('terminal', { room, op })
    await people[5].post('computer', { room, op })
  }
  assert.equal((await signup('Other')).joined.joined, false)
  now += 60000
  await owner.post('computer', browser)
  await owner.post('terminal', run)
  assert.equal(calls.length, 183)
  assert.equal(jobs.length, 63)
})

test('uploaded files are scoped, encrypted, replay safe and downloaded with their original safe filename', async (t) => {
  const { db, request, group, signup } = fixture(t)
  const { owner, member, room } = await group()
  const out = await signup('Different')
  const files = [{ name: 'pitch notes.md', data: Buffer.from('PRIVATE_FILE_CANARY').toString('base64') }]
  const send = { room, nonce: randomUUID(), text: 'Summarize this', private: true, files }
  await member.post('send', send)
  await member.post('send', send)
  const { room: r } = await member.state(room)
  assert.equal(r.private.filter((m) => m.media?.length).length, 1)
  const u = r.private.find((m) => m.media)?.media[0].url
  const get = (url, p) => request(url, { cookie: p.cookie })
  assert.equal((await request(u)).status, 401)
  assert.equal((await get(u, owner)).status, 404)
  assert.equal((await get(u, out)).status, 403)
  const downloaded = await get(u, member)
  assert.match(downloaded.headers.get('content-disposition'), /pitch%20notes.md/)
  assert.equal(await downloaded.text(), 'PRIVATE_FILE_CANARY')
  assert.doesNotMatch(JSON.stringify(await owner.state(room)), /pitch notes|PRIVATE_FILE_CANARY/)
  for (const row of db.rows('SELECT bytes FROM uploads'))
    assert(!Buffer.from(row.bytes).includes('PRIVATE_FILE_CANARY'))
  const groupFile = {
    ...send,
    nonce: randomUUID(),
    text: '',
    private: false,
    files: [{ name: 'team.csv', data: Buffer.from('team,goals').toString('base64') }],
  }
  await member.post('send', groupFile)
  const posts = (await owner.state(room)).room.messages
  assert.equal(posts.length, 1)
  const shared = posts[0].media[0].url
  assert.equal(await (await get(shared, owner)).text(), 'team,goals')
  assert.equal((await get(shared, out)).status, 403)
  for (const file of [
    { name: 'pretend.pdf', data: files[0].data },
    { name: 'bad.png', data: 'AA==' },
    { name: 'a.txt', data: 'notb64' },
    { name: '../index.html', data: 'aw==' },
  ])
    await member.post('send', { ...send, nonce: randomUUID(), files: [file] }, 400)
  await member.post('send', { ...send, nonce: randomUUID(), files: Array(5).fill(files[0]) }, 400)
  await member.post(
    'send',
    { ...send, nonce: randomUUID(), files: [{ name: 'file.txt', data: 'A'.repeat(4300000) }] },
    413,
  )
})
test('voice options and call controls require a current member, matching actor and configured provider', async (t) => {
  const { group, signup, json } = fixture(t)
  const { owner, member, room } = await group()
  const out = await signup('Guest')
  const body = { op: 'options', room }
  await json('voice', { body }, 401)
  await out.post('voice', body, 403)
  await member.post('voice', { ...body, actor: owner.me.id }, 409)
  assert.deepEqual(await member.post('voice', body), { mazed: false, openai: false })
  await member.post('voice', { ...body, op: 'mazed' }, 503)
})
