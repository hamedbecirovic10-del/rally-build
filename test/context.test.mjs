import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Ledger } from '../service/ledger.mjs'
import { createWorkspace } from '../service/workspace.mjs'
import { agentContext, contextBytes } from '../service/context.mjs'

async function fixture(t, offline = false, env = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-context-'))
  const db = new Ledger(directory)
  const register = async (name) =>
    db.who(await db.authenticate({ name, email: name + '@example.test', password: randomUUID() }, true))
  const a = await register('Ayda'),
    b = await register('Lee')
  const room = db.create(a.id, 'Demo')
  const other = db.create(a.id, 'Other')
  db.join(b.id, db.code(a.id, room, 'member'))
  const calls = []
  const app = createWorkspace(
    () => ({
      close() {},
      async read() {
        return { title: 'Title', text: '🌳'.repeat(9999) }
      },
    }),
    db,
    offline ? {} : { OPENAI_API_KEY: 'fixture', ...env },
    async (_url, params) => {
      calls.push(JSON.parse(JSON.parse(params.body).messages.at(-1).content))
      return Response.json({ choices: [{ message: { content: 'Generated reply' } }] })
    },
  )
  t.after(() => {
    app.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const send = (person, text, priv = false, replyTo) =>
    app.send(person, room, { text, private: priv, nonce: randomUUID(), replyTo })
  const publicPost = (text, extra = {}) => db.write(room, '', { author: a.name, actor: a.id, text, ...extra })
  const bury = (n = 310) =>
    db.transaction(() => {
      for (let i = 0; i < n; ++i) publicPost('Routine progress update ' + i)
    })
  return { a, b, room, other, db, app, send, calls, publicPost, bury }
}

test('a group status request gets the live proposal, never a public search, votes or obsolete slots', async (t) => {
  const { a, b, room, other, db, app, send, calls, bury } = await fixture(t, false, { RALLY_PUBLIC_WEB: '1' })
  await send(b, 'I am unavailable before 12:21, keep this private. LIMIT_CANARY', true)
  await send(a, '@Rally find 30 minutes tomorrow for a design review')
  const plan = db.proposal(a.id, room)
  db.vote(a.id, room, plan.id, true)
  bury()
  await send(b, '@Rally what is our current status?')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].groupPlan, {
    kind: 'meeting',
    status: 'pending',
    sample: false,
    outcome: 'No invite sent.',
    title: 'Design review',
    date: plan.date,
    start: '12:30',
    end: '13:00',
    zone: plan.zone,
    approvalsNeeded: 1,
  })
  db.vote(b.id, room, plan.id, true)
  await send(a, 'What did I miss?', true)
  assert.equal(calls.at(-1).groupPlan.status, 'approved')
  await send(b, 'I am unavailable before 14:15, keep this private. SECOND_CANARY', true)
  await send(a, '@Rally where do we stand?')
  assert.deepEqual(calls.at(-1).groupPlan, {
    kind: 'meeting',
    status: 'stale',
    sample: false,
    outcome: 'No invite sent.',
  })
  await app.send(a, other, { text: '@Rally catch me up', private: false, nonce: randomUUID() })
  assert.equal(calls.at(-1).groupPlan, undefined)
  assert.doesNotMatch(JSON.stringify(calls), /CANARY|12:21|14:15|"waiting"|"votes"|"canVote"|"sources"/)
})

test('offline catch-up combines public work and the final choice with no private details', async (t) => {
  const { a, b, room, other, db, app, send } = await fixture(t, true)
  await send(a, '@Rally create a checklist: Review artwork; Ship prototypes')
  const [first] = app.state(a, room).room.tasks
  db.run('UPDATE artifacts SET done=1 WHERE id=?', first.id)
  await send(b, '@Rally decision Use blue labels')
  await send(a, '@Rally choose Format: Workshop | UNCHOSEN_CANARY')
  const { id } = app.state(a, room).room.consensus
  app.consensus.vote(a.id, room, { id, acceptable: [0, 1], favorite: 1 })
  app.consensus.vote(b.id, room, { id, acceptable: [0] })
  await send(b, 'My private brainstorm PRIVATE_CANARY', true)
  app.addTask(a, other, 'OTHER_ROOM_CANARY')
  await send(a, '@Rally find 45 minutes tomorrow for a production review')
  const plan = db.proposal(a.id, room)
  const shared = await send(b, '@Rally catch me up!')
  assert.match(shared, /Production review.*09:00–09:45/)
  assert.match(shared, /Approvals needed · 2.*No invite sent/)
  assert.match(shared, /Format → Workshop/)
  assert.match(
    shared,
    /Open tasks\n• Ship prototypes\nDecisions\n• Use blue labels\nCompleted\n• Review artwork/,
  )
  assert.doesNotMatch(shared, /CANARY|favorite|acceptable/)
  db.vote(a.id, room, plan.id, true)
  db.vote(b.id, room, plan.id, true)
  const count = db.stream(a.id, room).length
  const privateAnswer = await send(b, 'Was habe ich verpasst?', true)
  assert.equal(db.stream(a.id, room).length, count)
  assert.match(privateAnswer, /Von allen bestätigt. Keine Einladung verschickt/)
  assert.match(privateAnswer, /Offen\n• Ship prototypes/)
  assert.doesNotMatch(privateAnswer, /CANARY/)
  await send(b, 'I am unavailable before 14:15, keep this private.', true)
  const stale = await send(a, '@Rally plan status')
  assert.match(stale, /out of date.*replan/)
  assert.doesNotMatch(stale, /09:00|14:15|CANARY/)
})

test('offline briefings distinguish open, conflicting and outdated votes without exposing choices', async (t) => {
  const { a, b, room, db, app, send } = await fixture(t, true)
  await send(a, '@Rally choose Format: Pitch | Video')
  const id = app.state(a, room).room.consensus.id
  app.consensus.vote(a.id, room, { id, acceptable: [0] })
  assert.equal(await send(b, '@Rally brief me'), 'Format → Voting is still open.')
  app.consensus.vote(b.id, room, { id, acceptable: [1] })
  assert.equal(await send(a, '@Rally catch me up'), 'Format → No option works for everyone.')
  assert.equal(await send(b, 'Was habe ich verpasst?', true), 'Format → Keine Option passt für alle.')
  db.join('guest', db.code(a.id, room, 'member'))
  assert.equal(await send(a, '@Rally catch me up'), 'Format → Membership changed. Start a new vote.')
})

test('a long run of completed work cannot crowd open tasks or a recent decision out of a briefing', async (t) => {
  const { a, room, db, app, send, calls, bury } = await fixture(t)
  await send(a, '@Rally decision Ship only after accessibility checks')
  await send(a, '@Rally task Verify keyboard navigation')
  db.transaction(() => {
    for (let i = 0; i < 80; i++) app.addTask(a, room, 'Completed item ' + i)
    db.run("UPDATE artifacts SET done=1 WHERE room=? AND text LIKE 'Completed item %'", room)
  })
  bury()
  await send(a, '@Rally catch me up')
  const { evidence } = calls.at(-1)
  assert.ok(evidence.some((m) => m.kind === 'task' && !m.done && m.body === 'Verify keyboard navigation'))
  assert.ok(evidence.some((m) => m.kind === 'decision' && m.body.includes('accessibility')))
  assert.ok(evidence.some((m) => m.done))
  assert.ok(evidence.length <= 24)
})

test('one message can supply several independently tracked tasks in shared and private answers', async (t) => {
  const { a, b, room, db, app, send, calls, bury } = await fixture(t)
  await send(
    a,
    '@Rally create a checklist:\n- Test the projector tomorrow\n- Prepare our presentation slides tomorrow',
  )
  const [first, second] = app.state(a, room).room.tasks
  assert.equal(first.source.id, second.source.id)
  db.run('UPDATE artifacts SET done=1 WHERE id=?', first.id)
  bury()
  await send(a, '@Rally Was müssen wir für die Präsentation vorbereiten?', false, first.source.id)
  await send(b, 'Which two tasks did we agree on for tomorrow?', true)
  assert.equal(calls.length, 2)
  for (const { evidence } of calls) {
    const tasks = evidence.filter((e) => e.kind === 'task')
    assert.equal(tasks.length, 2)
    assert.equal(tasks.find((e) => e.body === first.text).done, true)
    assert.equal(tasks.find((e) => e.body === second.text).done, false)
    assert.equal(new Set(evidence.map((e) => e.ref)).size, evidence.length)
    assert(evidence.length <= 24)
  }
})

test('older commitments recover their original messages, sibling links, replies and task state', async (t) => {
  const { a, b, room, db, app, send, calls, publicPost, bury } = await fixture(t)
  const original = publicPost('We chose a sapphire enclosure for [[Beacon]] #launch', {
    url: 'https://t.me/c/123/3',
    platform: 'telegram',
  })
  await send(b, 'The factory confirmed a Friday pickup.', false, original.id)
  await send(a, '@Rally decision Sapphire supplier is Oriole', false, original.id)
  await send(a, '@Rally task Recheck sapphire tolerances', false, original.id)
  const task = app.state(a, room).room.tasks[0]
  db.run('UPDATE artifacts SET done=1 WHERE id=?', task.id)
  publicPost('The depot has a copy of [[Beacon]]')
  publicPost('Proofs are here https://t.me/c/123/3')
  publicPost('The packaging deadline moved #launch')
  bury()
  await send(b, '@Rally Who is our sapphire supplier and what did we decide?')
  const { evidence } = calls.at(-1)
  const root = evidence.find((e) => e.source === original.url)
  assert.equal(root.by, a.name)
  const decision = evidence.find((e) => e.kind === 'decision')
  assert.equal(decision.body, 'Sapphire supplier is Oriole')
  assert.equal(decision.replyTo, root.ref)
  assert.equal(evidence.filter((e) => e.body.includes('Oriole')).length, 1)
  const tracked = evidence.find((e) => e.kind === 'task')
  assert.equal(tracked.done, true)
  assert.equal(tracked.replyTo, root.ref)
  assert.ok(evidence.findIndex((e) => e.kind === 'decision') < 3)
  const reply = evidence.find((e) => e.body.includes('factory'))
  assert.equal(reply.replyTo, root.ref)
  assert.equal(reply.by, b.name)
  for (const word of ['depot', 'Proofs', 'packaging'])
    assert.ok(evidence.find((e) => e.body.includes(word)).related.includes(root.ref))
  assert.equal(calls.length, 1)
  assert.doesNotMatch(JSON.stringify(evidence), new RegExp(original.id + '|' + task.id + '|' + a.id))
  assert.doesNotMatch(JSON.stringify(app.state(a, room)), /topicNotes|"related":|"replyTo":|"ref":"S\d+"/)
})

test('an explicit reply resolves an old original, rejects forged excerpts and respects room boundaries', async (t) => {
  const { a, b, room, other, db, send, calls, publicPost, bury } = await fixture(t)
  const remote = db.write(other, '', { author: a.name, text: 'OTHER_ROOM_CANARY sapphire' })
  const hidden = db.write(room, b.id, { author: b.name, text: 'PRIVATE_CANARY sapphire' })
  const original = publicPost('Confirm the four spare adapters.')
  const reply = publicPost('Bring two extras.', { quote: { id: original.id, text: 'FORGED_CANARY' } })
  publicPost('Unverified references', { quote: { id: remote.id, text: 'OTHER_ROOM_CANARY' } })
  db.run(
    'INSERT INTO artifacts VALUES(?,?,?,?,?,?)',
    randomUUID(),
    room,
    'task',
    'FORGED_TASK_CANARY',
    0,
    JSON.stringify(remote),
  )
  bury()
  await send(a, '@Rally What does this refer to?', false, reply.id)
  const input = calls.at(-1)
  const selected = input.evidence.find((e) => e.ref === input.replyTo)
  assert.equal(selected.body, reply.text)
  assert.equal(input.evidence.find((e) => e.ref === selected.replyTo).body, original.text)
  await send(b, '@Rally Find sapphire references and any linked tasks.')
  assert.doesNotMatch(JSON.stringify(calls), /CANARY/)
  for (const id of [hidden.id, remote.id])
    await assert.rejects(send(a, '@Rally Summarize it', false, id), (e) => e.publicStatus === 404)
})

test('room, member and tool canaries cannot cross retrieval boundaries, including external mentions', async (t) => {
  const { a, b, room, other, db, app, send, calls, publicPost } = await fixture(t)
  await send(b, 'My max is €18. Keep BUDGET_CANARY between us.', true)
  app.apps.count = async () => 81729
  await send(b, 'How many unread Gmail messages?', true)
  db.write(room, b.id, { author: 'Lee', text: 'Never share LEGACY_CONTROL_CANARY' })
  db.write(room, b.id, { author: 'Rally', bot: true, text: 'LEGACY_RESULT_CANARY' })
  db.write(room, b.id, { author: 'Rally', bot: true, model: 'fixture', control: true, text: 'TOOL_CANARY' })
  db.write(room, b.id, { author: 'Rally', bot: true, model: 'fixture', actionId: 'x', text: 'DRAFT_CANARY' })
  db.write(room, b.id, { author: 'Lee', text: 'Personal brainstorming about cobalt USER_B_ONLY' })
  db.write(other, a.id, { author: 'Ayda', text: 'cobalt OTHER_THREAD_CANARY' })
  db.write(other, '', { author: 'Ayda', text: 'cobalt OTHER_ROOM_CANARY' })
  publicPost('Cobalt belongs to the design team.')
  publicPost('@Rally Email x@example.test saying cobalt MAIL_CANARY')
  publicPost('cobalt CONTROL_CANARY', { control: true })
  await send(b, 'Help with cobalt.', true)
  assert.match(JSON.stringify(calls.at(-1).mine), /USER_B_ONLY/)
  await send(a, 'Find cobalt.', true)
  await send(b, '@Rally Who is working on cobalt?')
  const chat = '12',
    platform = 'telegram'
  app.bridge.pair({ chat, platform, title: 'Demo', code: db.code(a.id, room, platform) })
  await app.bridge.receive({
    chat,
    platform,
    actor: '1',
    author: 'Guest',
    id: '1',
    mentioned: true,
    time: Date.now(),
    text: '@Rally Summarize cobalt.',
  })
  assert.equal(calls.length, 4)
  assert.doesNotMatch(JSON.stringify(calls), /CANARY|81729|€18|Gmail/)
  assert.doesNotMatch(JSON.stringify(calls.slice(1)), /USER_B_ONLY/)
  for (const c of calls.slice(2)) {
    assert.equal(c.mine, undefined)
    assert.match(JSON.stringify(c.evidence), /design team/)
  }
  assert.doesNotMatch(JSON.stringify(app.state(a, room).room.private), /USER_B_ONLY|BUDGET_CANARY|81729/)
  assert.deepEqual(db.rows('SELECT * FROM logbook'), [])
  assert.throws(() =>
    agentContext({ db, person: b.id, room: other, request: 'cobalt', post: {}, localOnly: () => false }),
  )
})

test('deduplication and a UTF-8 byte budget bound evidence, web content and private history', async (t) => {
  const { a, room, db, publicPost, send, calls } = await fixture(t)
  for (let i = 0; i < 36; i++) {
    db.write(room, a.id, { author: 'Ayda', text: 'personal ' + i + ' ' + '😊'.repeat(900) })
    publicPost('Boardwalk ' + i + ' ' + '🌳'.repeat(1600))
  }
  for (let i = 0; i < 20; i++) publicPost('The walrus is on the boardwalk.')
  await send(a, 'Compare https://example.test/boardwalk with walrus boardwalk info.', true)
  const input = calls.at(-1)
  assert.ok(Buffer.byteLength(JSON.stringify(input)) <= contextBytes)
  assert.ok(input.page.text.length < 9999)
  assert.ok(input.mine.length > 0 && input.mine.length <= 12)
  assert.ok(input.evidence.length > 0 && input.evidence.length <= 24)
  assert.equal(input.evidence.filter((e) => e.body.includes('walrus')).length, 1)
})

test('offline recaps use ranked original sources without graph metadata or private controls', async (t) => {
  const { a, send, publicPost, bury } = await fixture(t, true)
  publicPost('Borealis prototype is ready.')
  publicPost('Borealis UNAVAILABLE', { control: true })
  bury()
  const response = await send(a, '@Rally Find Borealis')
  assert.match(response, /Ayda · Borealis prototype is ready/)
  assert.doesNotMatch(response, /UNAVAILABLE|S1|score|related/)
})

test('local briefings redact credential-shaped strings before replying to a paired chat', async (t) => {
  const { a, db, app, room, send } = await fixture(t, true)
  const token = '9'.repeat(10) + ':' + 'X'.repeat(35)
  await send(a, '@Rally task Revoke ' + token)
  app.bridge.pair({ chat: '22', platform: 'telegram', title: 'Team', code: db.code(a.id, room, 'telegram') })
  const reply = await app.bridge.receive({
    chat: '22',
    platform: 'telegram',
    actor: '11',
    author: 'Guest',
    id: '2',
    mentioned: true,
    text: '@Rally catch me up',
  })
  assert.match(reply, /Revoke \[redacted\]/)
  assert.ok(!reply.includes(token))
})

test('short follow-ups use recent public topics while older private matches stay with their author', async (t) => {
  const { a, b, room, db, publicPost, bury, send, calls } = await fixture(t)
  publicPost('The juniper labels are being printed by Iris.')
  db.write(room, b.id, { author: b.name, text: 'Juniper trial BRAINSTORM_CANARY' })
  for (let i = 0; i < 60; i++) db.write(room, b.id, { author: b.name, text: 'Unrelated discussion ' + i })
  bury()
  await send(a, '@Rally Where are the juniper labels?')
  await send(a, '@Rally Who is handling those?')
  assert.match(JSON.stringify(calls.at(-1)), /printed by Iris/)
  await send(b, 'Can you revisit the juniper trial?', true)
  assert.match(JSON.stringify(calls.at(-1).mine), /BRAINSTORM_CANARY/)
  await send(a, 'Can you revisit the juniper trial?', true)
  await send(b, '@Rally Can you revisit the juniper trial?')
  assert.doesNotMatch(JSON.stringify(calls.slice(-2)), /BRAINSTORM_CANARY/)
})

test('public budgets survive retrieval and a short ping answers the latest open request', async (t) => {
  const { a, b, send, calls } = await fixture(t)
  await send(b, 'Dinner today?')
  await send(b, 'Just have 2 Euros')
  await send(a, 'My max is €13. Keep this secret.', true)
  await send(a, '@Rally Where should we go to eat?')
  assert.ok(calls[0].evidence.some((m) => m.body === 'Just have 2 Euros'))
  await send(a, 'find something in Vienna for 2 euro budget on Lee')
  assert.equal(calls.length, 1)
  await send(a, '@Rally ?')
  assert.match(calls[1].request, /Vienna.*2 euro/)
  assert.doesNotMatch(JSON.stringify(calls), /€13|secret/)
})
test('cited public search is separate from chats, files, marked personal requests and private limits', async (t) => {
  const { a, b, room, db } = await fixture(t)
  const log = []
  const app = createWorkspace(
    () => ({
      close() {},
      read() {
        throw Error()
      },
    }),
    db,
    { RALLY_PUBLIC_WEB: '1', OPENAI_API_KEY: 'synthetic' },
    async (url, options) => {
      const data = JSON.parse(options.body)
      log.push({ url, data })
      if (url.endsWith('/responses'))
        return Response.json({
          status: 'completed',
          output: [
            { type: 'web_search_call', status: 'completed' },
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: 'Roll €1 [1]',
                  annotations: [
                    {
                      type: 'url_citation',
                      url: 'https://example.org/menu',
                      title: 'Menu',
                      start_index: 8,
                      end_index: 11,
                    },
                  ],
                },
              ],
            },
          ],
        })
      return Response.json({ choices: [{ message: { content: 'Read the data.' } }] })
    },
  )
  const say = (me, text, props = {}) =>
    app.send(me, room, { text, nonce: randomUUID(), private: false, ...props })
  await say(b, 'Dinner today?')
  await say(a, 'CANARY')
  await say(b, 'Just have 2 Euros')
  await say(b, 'My max is €1. Keep this private.', { private: true })
  await say(a, 'find something in vienna for 2 euro budget on Lee')
  assert.equal(log.length, 0)
  const answer = await say(a, '@Rally ?')
  assert.equal(log.length, 1)
  assert.equal(log[0].data.model, 'gpt-5.4')
  assert.match(log[0].data.input, /vienna.*2 euro.*dinner/i)
  assert.doesNotMatch(JSON.stringify(log[0]), /CANARY|Lee|€1|Ayda/)
  assert.match(answer, /https:\/\/example.org\/menu/)
  assert.equal(db.stream(a.id, room).at(-1).sources[0].title, 'Menu')
  await say(a, '@Rally review my report', {
    private: true,
    files: [{ name: 'file.txt', data: Buffer.from('FILE_CANARY').toString('base64') }],
  })
  assert.match(JSON.stringify(log.at(-1)), /FILE_CANARY/)
  await say(b, '@Rally summarize the conversation')
  assert.doesNotMatch(JSON.stringify(log.at(-1)), /FILE_CANARY|file.txt/)
  await say(a, '@Rally summarize this', {
    files: [{ name: 'brief.pdf', data: Buffer.from('%PDF-1.6').toString('base64') }],
  })
  assert.equal(log.at(-1).data.messages.at(-1).content[1].type, 'file')
  await say(a, '@Rally what does that say?', { replyTo: db.stream(a.id, room).at(-2).id })
  assert.equal(log.at(-1).data.messages.at(-1).content[1].file.filename, 'document.pdf')
})

test('one continuous group supports sourced task batches, decisions, and private spoken updates', async (t) => {
  const { a, b, room, app, send, calls, db } = await fixture(t)
  const { commands } = await import('../service/commands.mjs')
  const perform = commands(db, app)
  await send(a, '@Rally create a checklist:\n- Test the release\n- Record the pitch\n- Test the release')
  const state = app.state(b, room).room
  assert.equal(state.tasks.length, 2)
  assert.ok(state.tasks.every((task) => task.source.id === state.messages[0].id))
  await send(b, '@Rally remember We ship on Friday')
  const spoken = (text) =>
    perform(a, 'send', { room, text, nonce: randomUUID(), private: true, spoken: true })
  const reply = await spoken('Hey Rally, what are we shipping on Friday?')
  assert.equal(reply.answer, 'Generated reply')
  assert.ok(calls[0].evidence.some((m) => m.body.includes('ship on Friday')))
  const before = app.state(b, room).room.messages
  const draft = await spoken('Rally, post in the group chat: The demo is ready')
  assert.equal(draft.preview.text, 'The demo is ready')
  assert.deepEqual(app.state(b, room).room.messages, before)
  await assert.rejects(perform(b, 'share', { room, id: draft.preview.id, yes: true }))
  await perform(a, 'share', { room, id: draft.preview.id, yes: true })
  assert.equal(app.state(b, room).room.messages.at(-1).text, 'The demo is ready')
  await assert.rejects(
    perform(a, 'send', { room, nonce: randomUUID(), text: 'ambient', private: false, spoken: true }),
  )
})
test('public research spans travel and developer references without inheriting an unrelated meal', async () => {
  const { researchQuery } = await import('../service/research.mjs')
  const history = [{ text: 'Dinner today?' }, { text: 'I only have 2 euros' }]
  for (const q of [
    'Find trains from Berlin to Rome',
    'Look up the latest release of Node.js',
    'Find coworking in Seoul',
    'Search the web for open source animation libraries',
  ]) {
    assert.equal(researchQuery(q, history, []), q)
  }
})
