import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Ledger } from '../service/ledger.mjs'
import { createWorkspace } from '../service/workspace.mjs'
import { agentContext, contextBytes } from '../service/context.mjs'

async function fixture(t, offline = false) {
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
    offline ? {} : { OPENAI_API_KEY: 'fixture' },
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
