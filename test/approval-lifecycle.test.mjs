import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Ledger } from '../service/ledger.mjs'
import { workspace } from '../service/rooms.mjs'

const review = ({ id, revision }, op = 'approve') => ({ op, id, revision })
const example = () => ({ op: 'example', nonce: randomUUID() })
const denied = (status) => (error) => error.publicStatus === status

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-approval-lifecycle-'))
  let db, app
  let calls = 0
  async function noNetwork() {
    calls++
    throw Error('This fixture allows no provider calls')
  }
  async function restart(demo = true) {
    if (app) {
      await app.close()
      db.close()
    }
    db = new Ledger(directory)
    app = workspace(db, { RALLY_DEMO: demo ? '1' : '0' }, noNetwork, noNetwork)
  }
  await restart()
  t.after(async () => {
    await app.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
    assert.equal(calls, 0)
  })
  async function register(name) {
    return db.who(
      await db.authenticate({ name, email: name + '@fixture.test', password: randomUUID() }, true),
    )
  }
  const author = await register('Author'),
    teammate = await register('Teammate')
  const room = db.create(author.id, 'Project crew')
  db.join(teammate.id, db.code(author.id, room, 'member'))
  const state = (person = author) => app.state(person, room).room
  const act = (body, person = author) => app.actions.handle(person.id, room, body)
  const chat = (text, priv = false, person = author) =>
    app.send(person, room, { text, private: priv, nonce: randomUUID() })
  return {
    get db() {
      return db
    },
    get app() {
      return app
    },
    author,
    teammate,
    room,
    state,
    act,
    chat,
    restart,
  }
}

test('demo example is private, encrypted and idempotent through restart and simulated approval', async (t) => {
  const f = await fixture(t)
  const input = example()
  const [{ id }, duplicate] = await Promise.all([f.act(input), f.act(input)])
  assert.equal(duplicate.id, id)
  const { actions, messages, private: mine } = f.state()
  assert.equal(actions.length, 1)
  const [card] = actions
  assert.equal(card.demo, true)
  assert.equal(card.status, 'pending')
  assert.equal(card.fields.to, 'mate@example.test')
  assert.equal(card.kind, 'gmail')
  assert.deepEqual(messages, [])
  assert.deepEqual(
    mine.map((m) => m.actionId),
    [id],
  )
  assert.equal(f.state(f.teammate).actions.length, 0)
  assert.equal(f.state(f.teammate).private.length, 0)
  assert.doesNotMatch(
    JSON.stringify(f.state(f.teammate)),
    /mate@example.test|pitch rehearsal|demo@example.test/i,
  )
  await assert.rejects(f.act(review(card), f.teammate), denied(404))
  const row = f.db.one('SELECT * FROM app_actions WHERE id=?', id)
  const post = f.db.one('SELECT body FROM posts WHERE recipient=?', f.author.id)
  assert.doesNotMatch(
    JSON.stringify(row),
    /mate@example.test|Final pitch|rally-demo-preview|bring the laptop/,
  )
  assert.equal(post.body.includes(id), false)
  // Authentication must bind the encrypted draft to the original revision.
  f.db.run('UPDATE app_actions SET revision=? WHERE id=?', randomUUID(), id)
  assert.throws(() => f.app.actions.history(f.author.id, f.room))
  f.db.run('UPDATE app_actions SET revision=? WHERE id=?', card.revision, id)
  await f.restart()
  assert.deepEqual(f.state().actions[0], card)
  assert.equal((await f.act(input)).id, id)
  assert.equal(f.state().private.length, 1)
  await f.act(review(card))
  assert.equal(f.state().actions[0].status, 'simulated')
  await assert.rejects(f.act(review(card)), denied(409))
  await f.restart()
  assert.equal(f.state().actions[0].status, 'simulated')
  assert.equal((await f.act(input)).id, id)
  assert.equal(f.state().actions.length, 1)
  assert.notEqual((await f.act(input, f.teammate)).id, id)
})

test('declined cards remain closed and expiry is enforced even with an exact revision', async (t) => {
  const f = await fixture(t)
  await f.act(example())
  const [first] = f.state().actions
  await f.act(review(first, 'decline'))
  await f.restart()
  assert.equal(f.state().actions[0].status, 'declined')
  await assert.rejects(f.act(review(first)), denied(409))
  await assert.rejects(f.act({ ...review(first, 'edit'), fields: first.fields }), denied(409))
  await f.act(example())
  const [second] = f.state().actions
  assert.equal(second.expires - second.created, 30 * 60 * 1000)
  const clock = t.mock.method(Date, 'now', () => second.expires - 1)
  assert.equal(f.state().actions[0].status, 'pending')
  clock.mock.mockImplementation(() => second.expires)
  assert.equal(f.state().actions[0].status, 'expired')
  for (const op of ['approve', 'decline', 'edit'])
    await assert.rejects(f.act(review(second, op)), denied(409))
  assert.equal(f.state().actions[0].status, 'expired')
})

test('demo pending and incomplete cards are stale in live mode and no demo account can send', async (t) => {
  const f = await fixture(t)
  await f.act(example())
  await f.chat('Draft an email', true)
  const cards = f.state().actions
  assert.deepEqual(
    cards.map((c) => c.status),
    ['draft', 'pending'],
  )
  await f.restart(false)
  assert.deepEqual(
    f.state().actions.map((c) => c.status),
    ['stale', 'stale'],
  )
  for (const card of cards) {
    await assert.rejects(f.act(review(card)), denied(409))
    await assert.rejects(f.act({ ...review(card, 'edit'), fields: cards[1].fields }), denied(409))
  }
  await assert.rejects(f.act(example()), denied(409))
  await assert.rejects(
    f.act({
      op: 'prepare',
      kind: 'gmail',
      accountId: cards[1].accountId,
      fields: cards[1].fields,
      nonce: randomUUID(),
    }),
    denied(409),
  )
  assert.equal(f.state().actions.length, 2)
})

test('only mentions trigger a private group draft, and paired senders cannot act for the room owner', async (t) => {
  const f = await fixture(t)
  const text = 'Email guest@example.test saying Please join the rehearsal.'
  await f.chat(text)
  assert.equal(f.state().messages.length, 1)
  assert.equal(f.state().actions.length, 0)
  await f.chat('@Rally ' + text, false, f.teammate)
  const requester = f.state(f.teammate)
  assert.equal(requester.actions.length, 1)
  assert.equal(requester.actions[0].status, 'pending')
  assert.equal(requester.actions[0].fields.to, 'guest@example.test')
  assert.equal(requester.private.at(-1).actionId, requester.actions[0].id)
  assert.deepEqual(f.state().private, [])
  assert.deepEqual(f.state().actions, [])
  const response = f.state().messages.at(-1)
  assert.ok(response.bot)
  assert.match(response.text, /private/i)
  assert.doesNotMatch(JSON.stringify(response), /guest@example|actionId|rally-demo-preview/)
  const pair = { platform: 'telegram', chat: '-502', code: f.db.code(f.author.id, f.room, 'telegram') }
  assert.equal(f.app.bridge.pair(pair), f.room)
  const remote = {
    platform: pair.platform,
    chat: pair.chat,
    actor: 'sender',
    author: 'Guest',
    id: 'remote1',
    text: '@Rally ' + text,
    mentioned: true,
  }
  assert.match(await f.app.bridge.receive(remote), /private/i)
  assert.equal(await f.app.bridge.receive(remote), null)
  assert.equal(await f.app.bridge.receive({ ...remote, id: 'remote2', history: true }), null)
  assert.deepEqual(f.state().actions, [])
  assert.deepEqual(f.state().private, [])
  assert.equal(f.state(f.teammate).actions.length, 1)
})

test('an approved group plan can seed a private draft but changes invalidate the completed preview', async (t) => {
  const f = await fixture(t)
  await f.chat('@Rally find 30 minutes tomorrow for a demo rehearsal')
  const plan = f.state().plan
  assert.equal(plan.status, 'pending')
  const draft = { op: 'prepare', kind: 'gmail', planId: plan.id, nonce: randomUUID() }
  f.db.vote(f.author.id, f.room, plan.id, true)
  await assert.rejects(f.act(draft), denied(409))
  f.db.vote(f.teammate.id, f.room, plan.id, true)
  assert.equal(f.state().plan.status, 'approved')
  await f.act(draft)
  const [initial] = f.state().actions
  assert.equal(initial.status, 'draft')
  assert.equal(initial.fields.subject, plan.title)
  assert.equal(initial.fields.to, '')
  assert.equal(initial.planId, plan.id)
  assert.ok(initial.fields.body.includes(plan.start + '–' + plan.end))
  await assert.rejects(f.act(review(initial)), denied(409))
  await f.act({
    ...review(initial, 'edit'),
    fields: { ...initial.fields, to: 'private-recipient@fixture.test' },
  })
  const [pending] = f.state().actions
  assert.equal(pending.status, 'pending')
  assert.equal(pending.planId, plan.id)
  assert.doesNotMatch(JSON.stringify(f.state(f.teammate)), /private-recipient|rally-demo-preview/)
  await f.chat('I can only arrive at 11:00.', false, f.teammate)
  assert.equal(f.state().plan.status, 'stale')
  assert.equal(f.state().actions[0].status, 'stale')
  await assert.rejects(f.act(review(pending)), denied(409))
  await f.chat('@Rally replan')
  const updated = f.state().plan
  assert.notEqual(updated.id, plan.id)
  for (const person of [f.author, f.teammate]) f.db.vote(person.id, f.room, updated.id, true)
  assert.equal(f.state().plan.status, 'approved')
  await f.restart()
  assert.equal(f.state().actions[0].status, 'stale')
  await assert.rejects(f.act(review(pending)), denied(409))
})

test('email instructions pin address fields and leave words in the message alone', async (t) => {
  const f = await fixture(t)
  await f.chat(
    'Send gmail to a@one.test cc b@two.test bcc c@three.test subject Schedule saying We will hear from Work',
    true,
  )
  const [card] = f.state().actions
  assert.deepEqual(card.fields, {
    to: 'a@one.test',
    cc: 'b@two.test',
    bcc: 'c@three.test',
    subject: 'Schedule',
    body: 'We will hear from Work',
  })
  assert.equal(card.status, 'pending')
  await f.chat('Email a@one.test saying Let @Rally know tomorrow', true)
  assert.equal(f.state().actions[0].fields.body, 'Let @Rally know tomorrow')
  await f.chat('Email a@one.test.INVALID42 saying unconfirmed', true)
  assert.equal(f.state().actions[0].status, 'draft')
  await f.chat('Yes, approve', true)
  assert.equal(f.state().actions.at(-1).status, 'pending')
})
