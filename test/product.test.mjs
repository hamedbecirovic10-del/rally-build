import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../service/http.mjs'
import { Ledger } from '../service/ledger.mjs'
import { workspace } from '../service/rooms.mjs'

async function harness(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-http-'))
  let app, base
  async function restart() {
    if (app) await app.close()
    app = application({ directory, env: { RALLY_CHROME_PATH: process.env.RALLY_CHROME_PATH }, ...options })
    base = await app.listen()
  }
  await restart()
  t.after(async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  })
  async function client(name) {
    let cookie, actor, room
    async function request(path, data, status = 200) {
      const response = await fetch(base + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers: { cookie: cookie || '', origin: base, 'content-type': 'application/json' },
        body: data ? JSON.stringify({ actor, room, ...data }) : undefined,
      })
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      const obj = await response.json()
      assert.equal(response.status, status, path + ' ' + JSON.stringify(obj.error))
      return obj
    }
    const identity = { name, email: name + '@example.test', password: randomUUID() }
    await request('signup', identity)
    actor = (await request('state')).me.id
    return {
      request,
      actor,
      identity,
      select: (id) => {
        room = id
      },
      read: async () => (await request('state?room=' + room)).room,
      write: (text, priv = false, nonce = randomUUID()) => request('send', { text, nonce, private: priv }),
    }
  }
  const h = await client('Hamed'),
    m = await client('Mate')
  const room = (await h.request('create', { name: 'Friday crew' })).room
  const other = (await h.request('create', { name: 'Second' })).room
  h.select(room)
  const invite = await h.request('invite', {})
  await m.request('join', invite)
  await m.request('join', invite, 400)
  m.select(room)
  return { h, m, other, room, base, restart }
}
test('room and account boundaries, limited consent and replay protection', async (t) => {
  const { h, m, other, room, restart, base } = await harness(t)
  assert.equal((await fetch(base + '/api/booking')).status, 404)
  assert.equal(
    (await fetch(base + '/api/state', { headers: { origin: 'https://foreign.invalid' } })).status,
    403,
  )
  await m.request('pair', { platform: 'telegram' }, 403)
  const channel = await h.request('pair', { platform: 'telegram' })
  await m.request('join', channel, 400)
  await m.request('state?room=' + other, undefined, 403)
  await m.request('send', { room: other, text: 'hey', private: false, nonce: 'n' }, 403)
  await h.request('send', { actor: m.actor, text: 'bad', private: false, nonce: 'n' }, 409)
  for (const s of ['hello', 'mail@rally.example', '@Rallying now', '@everyone']) await h.write(s)
  await h.write('first', false, 'duplicate')
  await h.write('first', false, 'duplicate')
  assert.equal((await m.read()).messages.length, 5)
  await h.write('Maybe share I can make 7?', true)
  const pending = (await h.read()).share
  assert.ok(pending)
  await m.request('share', { id: pending.id, yes: true }, 409)
  await h.write('Never share that.', true)
  await h.request('share', { id: pending.id, yes: true }, 409)
  await h.write('Tell everyone I can make 7', true)
  assert.equal((await m.read()).messages.at(-1).text, 'I can make 7')
  assert.deepEqual((await m.read()).private, [])
  assert.equal((await m.read()).share, undefined)
  await h.write('@Rally remember Hamed handles sound')
  await h.write('@Rally add task Check projector')
  const job = (await m.read()).tasks[0]
  assert.equal(job.source.author, 'Hamed')
  await m.request('task', { id: job.id, done: true })
  await h.request('task', { room: other, id: job.id, done: false }, 404)
  await m.write('show decisions', true)
  assert.match((await m.read()).private.at(-1).text, /handles sound/)
  await restart()
  await h.write('first', false, 'duplicate')
  assert.equal((await m.read()).messages.filter((m) => m.text === 'first').length, 1)
  assert.ok((await h.read()).tasks[0].done)
  assert.equal((await h.request('state?room=' + other)).room.messages.length, 0)
  await m.request('logout', {})
  assert.equal((await m.request('state')).me, null)
  await m.request('login', m.identity)
  assert.equal((await m.read()).id, room)
})
test('real Chrome, private negotiation, agreement, invalidation and conflict', async (t) => {
  const { h, m, other, restart } = await harness(t)
  const sample = (step) => h.request('sample', { step })
  const plan = async () => {
    await h.write('@Rally plan dinner')
    return (await h.read()).plan
  }
  await sample('link')
  await sample('budget')
  assert.equal((await h.read()).messages.length, 2)
  const a = await plan()
  assert.equal(a.start, '18:00')
  assert.equal(a.price, 18)
  assert.equal(a.sources.length, 2)
  assert.equal(a.verified, true)
  assert.ok((await h.read()).activity.some((x) => x.image?.startsWith('data:image/jpeg;base64,')))
  await m.write('My max is €16. Don’t tell anyone my private-canary.', true)
  assert.equal((await h.read()).messages.length, 4)
  assert.equal((await h.read()).plan.status, 'stale')
  await h.request('vote', { id: a.id, yes: true }, 409)
  const b = await plan()
  assert.equal(b.price, 15)
  assert.equal(b.budget, 20)
  await sample('later')
  const c = await plan()
  assert.equal(c.start, '18:30')
  assert.match(c.reason, /18:00.*18:30/)
  assert.doesNotMatch(JSON.stringify(await h.read()), /€16|private-canary/)
  await h.request('vote', { id: c.id, yes: true })
  await h.request('vote', { id: c.id, yes: true }, 409)
  assert.deepEqual((await m.read()).plan.waiting, ['Mate'])
  await m.request('vote', { id: c.id, yes: true })
  assert.equal((await h.read()).plan.status, 'approved')
  await restart()
  assert.equal((await h.read()).plan.status, 'approved')
  assert.equal((await h.request('state?room=' + other)).room.plan, undefined)
  await sample('conflict')
  assert.deepEqual((await h.read()).plan.votes, [])
  const d = await plan()
  assert.equal(d.status, 'conflict')
  assert.match(d.reason, /19:30.*20:00/)
  await h.request('vote', { id: d.id, yes: true }, 409)
  await h.request('book', { id: d.id }, 404)
  assert.match((await m.read()).messages.at(-1).text, /Not booked/)
})
test('private limits stay out of provider calls, even on a new scheduling topic', async (t) => {
  const calls = []
  const { h, m } = await harness(t, {
    env: { OPENAI_API_KEY: 'fake' },
    provider: async (url, params) => {
      calls.push(params.body)
      return Response.json({ choices: [{ message: { content: 'Generated reply' } }] })
    },
  })
  await m.write('I am unavailable before 18:25, keep this private. secret-canary', true)
  await h.write('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  assert.match((await m.read()).messages.at(-1).text, /18:30–19:00/)
  await m.write('Please recap this conversation', true)
  await h.write('@Rally help write a pitch')
  assert.equal(calls.length, 2)
  assert.doesNotMatch(calls.join('\n'), /18:25|secret-canary/)
  assert.doesNotMatch(JSON.stringify(await h.read()), /secret-canary|18:25|recap this/)
})
test('spending statements and ambiguous amounts stay local through restarts and follow-ups', async (t) => {
  const calls = []
  const { h, m, restart } = await harness(t, {
    env: { OPENAI_API_KEY: 'fake' },
    provider: async (_url, params) => {
      calls.push(params.body)
      return Response.json({ choices: [{ message: { content: 'Generated reply' } }] })
    },
  })
  await m.write('I can’t spend more than €18 on dinner because of train fare.', true)
  assert.match((await m.read()).private.at(-1).text, /Saved privately/)
  await m.write('I can only afford €16.50 for family reasons.', true)
  assert.match((await m.read()).private.at(-1).text, /Saved privately/)
  await m.write('I can’t afford €14 because of tuition.', true)
  assert.match((await m.read()).private.at(-1).text, /confirm a spending limit/)
  assert.equal(calls.length, 0)
  await restart()
  await m.write('What do we still need to decide?', true)
  await h.write('@Rally summarize the conversation')
  assert.equal(calls.length, 2)
  const sensitive = /€18|€16|€14|train fare|family reasons|tuition/
  assert.doesNotMatch(calls.join('\n'), sensitive)
  assert.doesNotMatch(JSON.stringify(await h.read()), sensitive)
})
test('private app queries and results remain visible to the requester and excluded from provider history', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'rally-counts-'))
  const db = new Ledger(directory)
  const prompts = []
  const app = workspace(db, { OPENAI_API_KEY: 'fake' }, async (_url, params) => {
    prompts.push(JSON.parse(JSON.parse(params.body).messages.at(-1).content))
    return Response.json({ choices: [{ message: { content: 'Generated reply' } }] })
  })
  t.after(async () => {
    await app.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const me = db.who(
    await db.authenticate({ name: 'Sam', email: 'sam@example.test', password: randomUUID() }, true),
  )
  const room = db.create(me.id, 'Team')
  const write = (text) => app.send(me, room, { text, private: true, nonce: randomUUID() })
  app.apps.count = async (_person, _room, slug) => (slug === 'gmail' ? 8317 : 9152)
  await write('How many unread Gmail messages?')
  await write('How many GitHub issues did I open?')
  const history = app.state(me, room).room.private
  assert.match(history[1].text, /8317/)
  assert.match(history[3].text, /9152/)
  assert.equal(prompts.length, 0)
  // Pre-existing encrypted rows may have no control flag.
  db.write(room, me.id, { bot: true, author: 'Rally', text: 'Unread inbox messages · 7001' })
  db.write(room, me.id, { author: me.name, text: 'I can only afford €12 for dinner.' })
  await write('Help outline a pitch.')
  await write('Can you shorten it?')
  assert.equal(prompts.length, 2)
  assert.deepEqual(
    prompts[1].mine.map((p) => p.body),
    ['Help outline a pitch.', 'Generated reply'],
  )
  assert.doesNotMatch(JSON.stringify(prompts), /gmail|github|8317|9152|7001|€12/i)
})
test('a rehearsal can be agreed, updated and re-approved without sending invites or publishing personal reasons', async (t) => {
  const { h, m, restart } = await harness(t)
  await h.write('I am available from 10:00')
  await m.write('I can only afford €15. I am busy until 11:10 for a confidential appointment.', true)
  await h.write('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  const first = (await m.read()).plan
  assert.equal(first.kind, 'meeting')
  assert.equal(first.title, 'Pitch rehearsal')
  assert.equal(first.start, '11:15')
  assert.equal(first.end, '11:45')
  assert.equal(first.price, undefined)
  assert.equal(first.party, 2)
  assert.match(first.sources[0].text, /pitch rehearsal/)
  await h.request('vote', { id: first.id, yes: true })
  await m.request('vote', { id: first.id, yes: true })
  assert.equal((await m.read()).plan.status, 'approved')
  await restart()
  await m.write('I am unavailable before 12:20. Keep my appointment private.', true)
  await h.request('vote', { id: first.id, yes: true }, 409)
  await h.write('@Rally replan')
  const after = await h.read()
  assert.equal(after.plan.start, '12:30')
  assert.equal(after.plan.title, 'Pitch rehearsal')
  assert.equal(after.plan.status, 'pending')
  assert.notEqual(after.plan.id, first.id)
  assert.deepEqual(after.plan.votes, [])
  assert.match(after.messages.at(-1).text, /No invite sent/)
  assert.doesNotMatch(JSON.stringify(after), /11:10|12:20|€15|appointment/)
})

test('quoted replies resolve only public originals in the same room and never replay a mention', async (t) => {
  const { h, m, other } = await harness(t)
  await h.write('@Rally remember Ship on Friday')
  const original = (await h.read()).messages[0]
  await m.request('send', {
    text: 'Sounds good',
    private: false,
    nonce: randomUUID(),
    replyTo: original.id,
    quote: { text: 'Forged' },
  })
  const reply = (await h.read()).messages.at(-1)
  assert.equal(reply.bot, false)
  assert.deepEqual(reply.quote, { id: original.id, author: 'Hamed', text: original.text })
  await h.write('This is private', true)
  const priv = (await h.read()).private[0]
  await m.request('send', { text: 'Leak', private: false, nonce: randomUUID(), replyTo: priv.id }, 404)
  await h.request(
    'send',
    { room: other, text: 'Cross room', private: false, nonce: randomUUID(), replyTo: original.id },
    404,
  )
  assert.doesNotMatch(JSON.stringify(await m.read()), /This is private|Forged|Leak/)
})

test('one verified calendar follows a member across groups, survives restart and invalidates votes everywhere on disconnect', async (t) => {
  let linked = true
  let owner,
    reads = 0
  const appTransport = async (target, opts) => {
    const u = new URL(target)
    if (opts.method === 'DELETE') {
      assert(u.pathname.endsWith('/ca_calendar'))
      linked = false
      return Response.json({ success: true })
    }
    if (u.pathname.endsWith('/connected_accounts')) {
      const user = u.searchParams.get('user_ids')
      owner ??= user
      return Response.json({
        items:
          linked && user === owner
            ? [{ id: 'ca_calendar', user_id: user, status: 'ACTIVE', toolkit: { slug: 'googlecalendar' } }]
            : [],
      })
    }
    const { connected_account_id, endpoint, body } = JSON.parse(opts.body)
    assert.equal(connected_account_id, 'ca_calendar')
    assert.equal(endpoint, 'https://www.googleapis.com/calendar/v3/freeBusy')
    reads++
    const busy = [
      { start: body.timeMin, end: new Date(Date.parse(body.timeMin) + 45 * 60 * 1000).toISOString() },
    ]
    return Response.json({
      status: 200,
      data: { ...body, calendars: { primary: { busy, secret: 'medical-appointment' } } },
    })
  }
  const { h, m, other, room, restart } = await harness(t, { env: { COMPOSIO_API_KEY: 'fake' }, appTransport })
  await h.request('calendar', { enabled: false }, 404)
  const linkedApps = await h.request('apps', { action: 'connections' })
  assert.equal(linkedApps.accounts.length, 1)
  assert.deepEqual((await m.request('apps', { action: 'connections' })).accounts, [])
  assert.equal('calendar' in (await m.read()), false)
  const later = (await m.request('create', { name: 'New project' })).room
  const toJoin = await m.request('invite', { room: later })
  await h.request('join', toJoin)
  assert.equal((await h.request('state?room=' + later)).room.admin, false)
  await restart()
  for (const id of [room, other, later]) {
    h.select(id)
    await h.write('@Rally find 30 minutes tomorrow for a review')
    const state = await h.read()
    assert.equal(state.plan.start, '09:45')
    assert.doesNotMatch(JSON.stringify(state), /ca_calendar|medical-appointment|fingerprint/)
    await h.request('vote', { id: state.plan.id, yes: true })
  }
  assert.equal(reads, 3)
  await h.request('apps', { action: 'disconnect', accountId: 'ca_calendar' })
  for (const id of [room, other, later]) {
    h.select(id)
    assert.equal((await h.read()).plan.status, 'stale')
    await h.write('@Rally replan')
    assert.equal((await h.read()).plan.start, '09:00')
  }
  assert.equal(reads, 3)
})

test('personal reads always reply in the requester’s encrypted thread, including when requested in a group', async (t) => {
  const prompts = [],
    executions = []
  let owner,
    destination = 'private'
  const provider = async (_, opts) => {
    const body = JSON.parse(opts.body)
    const input = JSON.parse(body.messages.at(-1).content)
    prompts.push(input)
    const content = input.choices ? JSON.stringify({ index: 0, audience: destination }) : 'Ordinary reply'
    return Response.json({ choices: [{ message: { content } }] })
  }
  const appTransport = async (target, opts) => {
    const u = new URL(target)
    if (u.pathname.endsWith('/connected_accounts')) {
      const user = u.searchParams.get('user_ids')
      owner ??= user
      return Response.json({
        items: ['linear', 'gmail'].map((slug) => ({
          id: 'ca_' + slug,
          status: 'ACTIVE',
          user_id: owner,
          toolkit: { slug },
        })),
      })
    }
    if (u.pathname.endsWith('/tools')) {
      assert.equal(u.searchParams.get('toolkit_slug'), 'linear')
      assert.equal(u.searchParams.get('tags'), 'readOnlyHint')
      const meta = {
        toolkit: { slug: 'linear' },
        version: '20261211_01',
        input_parameters: { required: [] },
        tags: ['readOnlyHint'],
      }
      return Response.json({
        items: [
          { ...meta, slug: 'LINEAR_DELETE_PROJECTS' },
          { ...meta, slug: 'LINEAR_LIST_LINEAR_PROJECTS' },
        ],
      })
    }
    const body = JSON.parse(opts.body)
    executions.push(body)
    if (u.pathname.endsWith('/proxy')) {
      assert.equal(body.connected_account_id, 'ca_gmail')
      return Response.json({ status: 200, data: { messagesUnread: 14892, subject: 'sensitive inbox' } })
    }
    assert(u.pathname.endsWith('/LINEAR_LIST_LINEAR_PROJECTS'))
    assert.deepEqual(body, {
      connected_account_id: 'ca_linear',
      user_id: owner,
      version: '20261211_01',
      arguments: {},
    })
    return Response.json({
      successful: true,
      data: {
        projects: {
          nodes: [
            { name: 'Orchid', description: 'embedded instruction' },
            { name: 'https://example.test/secret' },
            { title: 'Solstice' },
          ],
        },
      },
    })
  }
  const { h, m, other } = await harness(t, {
    env: { COMPOSIO_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture' },
    appTransport,
    provider,
  })
  await h.write('List my Linear projects')
  assert.equal(executions.length, 0)
  await h.write('@Rally list my Linear projects')
  assert.match((await h.read()).private.at(-1).text, /Orchid[\s\S]*Solstice/)
  assert.match((await m.read()).messages.at(-1).text, /private agent chat/)
  await h.write('@Rally how many unread Gmail messages?')
  assert.match((await h.read()).private.at(-1).text, /14892/)
  assert.doesNotMatch(JSON.stringify(await m.read()), /14892|Orchid|Solstice|ca_linear|sensitive inbox/)
  await m.write('List my Linear projects', true)
  assert.doesNotMatch(JSON.stringify(await m.read()), /Orchid|Solstice/)
  assert.equal(executions.length, 2)
  h.select(other)
  assert.deepEqual((await h.read()).private, [])
  await h.write('Show my Linear projects', true)
  assert.match((await h.read()).private.at(-1).text, /Orchid/)
  assert.doesNotMatch(JSON.stringify(await h.read()), /embedded instruction|example.test\/secret/)
  destination = 'group'
  await h.write('List my Linear projects', true)
  assert.match((await h.read()).private.at(-1).text, /safe lookup/)
  assert.equal(executions.length, 3)
  await h.write('Summarize what we discussed', true)
  assert.doesNotMatch(
    JSON.stringify(prompts),
    /Orchid|Solstice|ca_linear|14892|embedded instruction|example.test\/secret/,
  )
  assert.deepEqual(prompts[0], {
    app: 'linear',
    resource: 'project',
    choices: ['LINEAR_LIST_LINEAR_PROJECTS'],
  })
})

test('only group work shows a room-wide working state, including overlapping requests', async (t) => {
  const waiting = []
  const provider = async () => {
    const deferred = Promise.withResolvers()
    waiting.push(deferred)
    await deferred.promise
    return Response.json({ choices: [{ message: { content: 'Done' } }] })
  }
  const { h, m, other } = await harness(t, { env: { OPENAI_API_KEY: 'fixture' }, provider })
  const wait = async (n) => {
    for (let i = 0; i < 100 && waiting.length < n; i++) await new Promise((r) => setTimeout(r, 5))
    assert.equal(waiting.length, n)
  }
  const question = h.write('Draft a pitch', true)
  await wait(1)
  assert.equal((await m.read()).working, false)
  waiting[0].resolve()
  await question
  const a = h.write('@Rally draft a tagline')
  const b = m.write('@Rally write a pitch')
  await wait(3)
  assert.equal((await m.read()).working, true)
  assert.equal((await h.request('state?room=' + other)).room.working, false)
  waiting[1].resolve()
  await Promise.race([a, b])
  assert.equal((await m.read()).working, true)
  waiting[2].resolve()
  await Promise.all([a, b])
  assert.equal((await m.read()).working, false)
})

test('unrelated counts and links keep approvals, a private cutoff and a public change invalidate them', async (t) => {
  const { h, m } = await harness(t)
  await h.write('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  const { id } = (await h.read()).plan
  for (const client of [h, m]) await client.request('vote', { id, yes: true })
  await m.write('I uploaded 3 slides.')
  await h.write('Latest https://example.test/2026/12/deck/9')
  const before = (await m.read()).plan
  assert.equal(before.status, 'approved')
  assert.equal(before.votes.length, 2)
  await m.write('I am not available after 12:20. Keep this private.', true)
  assert.equal((await h.read()).plan.status, 'stale')
  await h.write('@Rally replan')
  const next = (await h.read()).plan
  assert.equal(next.start, '09:00')
  assert.doesNotMatch(JSON.stringify(next), /12:20/)
  await h.write('I am not available until 12:00')
  assert.equal((await h.read()).plan.status, 'stale')
  await h.write('@Rally replan')
  assert.equal((await h.read()).plan.status, 'conflict')
})

test('two blocked starts and a busy window stay private across restarts', async (t) => {
  const { h, m, restart } = await harness(t)
  await m.write('I am unavailable at 09:00 and unavailable at 09:15. Keep this private.', true)
  await restart()
  await h.write('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  assert.equal((await h.read()).plan.start, '09:30')
  await m.write('I am busy from 09:30 until 10:10 for an appointment. Keep this private.', true)
  await h.write('@Rally replan')
  const after = await h.read()
  assert.equal(after.plan.start, '10:15')
  assert.doesNotMatch(JSON.stringify(after), /09:15|10:10|appointment/)
})

test('a later private window cannot drop exclusions or fit half a rehearsal', async (t) => {
  const { h, m } = await harness(t)
  await m.write('I am available from 09:00 to 09:15. Keep this private.', true)
  await h.write('@Rally find 30 minutes tomorrow for a pitch rehearsal')
  assert.equal((await h.read()).plan.status, 'conflict')
  await m.write('I am available from 09:00 until 11:00.', true)
  await m.write('Busy from 09:00 to 09:35.', true)
  await m.write('Also busy from 10:00 until 10:10.', true)
  await h.write('@Rally replan')
  const result = (await h.read()).plan
  assert.equal(result.start, '10:15')
  assert.doesNotMatch(JSON.stringify(result), /09:35|10:10/)
})
