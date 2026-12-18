import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Ledger, uid } from '../service/ledger.mjs'
import { CONTEXT_LIMIT, memoryView, recall } from '../service/memory.mjs'
import { PreviewLedger, tripMemory } from '../service/preview.mjs'
import { contextBytes } from '../service/context.mjs'
import { workspace } from '../service/rooms.mjs'

async function account(db, name) {
  return db.who(await db.authenticate({ name, email: name + '@example.test', password: uid() }, true))
}
async function fixture(t, mode = 'preview') {
  const preview = mode === 'preview'
  const directory = mkdtempSync(join(tmpdir(), 'rally-index-'))
  let db, app
  const prompts = []
  async function restart() {
    await app?.close()
    db?.close()
    db = preview ? new PreviewLedger(directory) : new Ledger(directory)
    app = workspace(
      db,
      mode === 'provider' ? { OPENAI_API_KEY: 'fake' } : {},
      async (_url, params) => {
        prompts.push(JSON.parse(JSON.parse(params.body).messages.at(-1).content))
        return Response.json({ choices: [{ message: { content: 'Generated reply' } }] })
      },
      undefined,
      undefined,
      preview ? recall : undefined,
    )
  }
  await restart()
  t.after(async () => {
    await app.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const me = await account(db, 'Alex')
  const room = db.create(me.id, 'Friday')
  if (preview) db.seed(me.id, room)
  const post = (text, extra = {}) => db.write(room, '', { author: 'Lee', text, ...extra })
  const send = (text, priv = false) => app.send(me, room, { text, private: priv, nonce: uid() })
  const view = (options = {}) => memoryView(db, me.id, room, { private: false, ...options })
  const ask = (q, priv = false) => recall(db, me.id, room, priv, q)
  return {
    get db() {
      return db
    },
    me,
    room,
    post,
    send,
    ask,
    view,
    restart,
    prompts,
    get app() {
      return app
    },
  }
}

// Reproduce the history fields in the previous general-reply prompt, using
// precisely the same source conversation, clock values, and question.
function previousHistory(db, id, room, question) {
  const prior = db.stream(id, room, false, -1)
  const terms = new Set((question.toLowerCase().match(/[\p{L}0-9]{4,}/gu) || []).slice(0, 10))
  const matches = prior.filter((m) => [...terms].some((w) => m.text.toLowerCase().includes(w)))
  const evidence = [...new Set([...matches.slice(-6), ...prior.slice(-30)])].map((m) => ({
    by: m.author,
    body: m.text.slice(0, 1000),
    time: m.time,
    source: m.url,
    files: m.media?.map((f) => f.name),
  }))
  const checklist = db
    .collection(id, room, 'task')
    .map((t) => (t.done ? '✓ ' : '○ ') + t.text)
    .join('\n')
  const notes = db
    .collection(id, room, 'decision')
    .map((t) => '• ' + t.text + (t.source.url ? ' ' + t.source.url : ''))
    .join('\n')
  return JSON.stringify({ evidence, checklist: checklist.slice(-4000), notes: notes.slice(-4000) })
}

test('the isolated phone preview and the local reply sources agree without a model', async (t) => {
  const { db, me, app, prompts } = await fixture(t)
  const room = db.seed(me.id, tripMemory(db, me.id))
  const request = 'Where do we meet for the ferry?'
  const before = previousHistory(db, me.id, room, request)
  const query = memoryView(db, me.id, room, { private: false, query: request })
  const { evidence } = recall(db, me.id, room, false, request).messages
  await app.send(me, room, { text: '@Rally ' + request, private: false, nonce: uid() })
  const answer = db.stream(me.id, room).at(-1)
  const receipt = memoryView(db, me.id, room, { private: false, answer: answer.id })
  assert.equal(prompts.length, 0)
  assert.match(answer.text, /blue clock at Pier 7 at 08:15/)
  const after = JSON.stringify({ evidence })
  assert.equal(receipt.trace.count, 44)
  assert.equal(receipt.trace.contextChars, after.length)
  assert.equal(evidence.length, receipt.trace.sources.length)
  assert.deepEqual(
    receipt.cards.map((c) => c.text),
    evidence.map((e) => e.body),
  )
  assert.deepEqual(
    receipt.cards.map((c) => c.id),
    query.cards.map((c) => c.id),
  )
  assert.match(evidence[0].body, /blue clock at Pier 7 at 08:15/)
  assert.doesNotMatch(after, /Where do we meet|old ferry routes|space for bikes|beach for sunset/)
  assert.ok(after.length < before.length / 3)
  t.diagnostic(
    'Ferry demo · ' +
      evidence.length +
      ' of 44 notes · ' +
      before.length +
      ' → ' +
      after.length +
      ' serialized chat history characters',
  )
})

test('old details survive page limits, backfilled imports, restart and common search terms', async (t) => {
  const f = await fixture(t)
  const old = f.post(
    'Copper was sold out. ' +
      'Have a look at the catalog. '.repeat(85) +
      'Copper lantern delivery is at Cabin 39.',
  )
  f.db.transaction(() => {
    for (let i = 0; i < 320; i++)
      f.post((i % 2 ? 'Copper roofing' : 'Lantern display') + ' inventory lot ' + i)
  })
  assert.equal(f.db.stream(f.me.id, f.room).length, 250)
  assert.equal(f.view().cards.length, 48)
  assert.equal(f.view({ offset: 288 }).cards.at(-1).id, old.id)
  assert.throws(() => f.view({ offset: -2 }), { publicStatus: 400 })
  const termCount = () => f.db.one('SELECT count(*) AS n FROM memory_terms').n
  const before = termCount()
  await f.restart()
  const msg = await f.send('@Rally Where is the copper lantern?')
  assert.match(msg, /Cabin 39/)
  const answer = f.db.stream(f.me.id, f.room).at(-1)
  assert.equal(answer.memory.sources[0].id, old.id)
  assert.equal(answer.memory.count, 321)
  assert.ok(answer.memory.sources[0].start > 1000)
  assert.match(f.view({ answer: answer.id }).cards[0].text, /Cabin 39/)
  assert.equal(f.view({ source: old.id }).source.text, old.text)
  const late = f.post('We saved it as a PDF.', {
    history: true,
    time: 1000,
    platform: 'discord',
    media: [{ name: 'Orchid.pdf' }],
  })
  assert.equal(f.ask('orchid').trace.sources[0].id, late.id)
  assert.notEqual(f.view().cards[0].id, late.id)
  const after = termCount()
  assert.ok(after > before && after < before + 60)
  await f.restart()
  assert.equal(f.view().stats.total, 324)
  assert.equal(termCount(), after)
})

test('explicit topic links recover related sources beyond the recent window', async (t) => {
  const { post, view, ask } = await fixture(t)
  const first = post('Marigold launch uses [[North Pier]].')
  const next = post('Take the service road, access is from the east. #north-pier')
  for (let i = 0; i < 30; i++) post('Small talk ' + i)
  const found = ask('What was the Marigold venue?')
  const linked = found.trace.sources.find((r) => r.id === next.id)
  assert.equal(found.trace.sources[0].id, first.id)
  assert.equal(linked.why, 'linked')
  assert.equal(linked.via, 'north-pier')
  assert.match(JSON.stringify(found.messages), /service road/)
  const topic = view({ query: '[[North Pier]]' }).cards
  for (const id of [first.id, next.id]) assert.equal(topic.find((c) => c.id === id).why, 'match')
  assert.doesNotMatch(ask('Does anyone know about dragonfruit?').local(), /Marigold|Small talk/)
})

test('a task change is immediately visible without rewriting the previous answer', async (t) => {
  const f = await fixture(t)
  await f.send('@Rally add task Check the backstage microphone')
  await f.send('@Rally Where is the microphone?')
  const answer = f.db.stream(f.me.id, f.room).at(-1)
  assert.match(answer.text, /\[Open\]/)
  f.db.run('UPDATE artifacts SET done=1 WHERE room=?', f.room)
  assert.match(f.ask('microphone').local(), /\[Done\]/)
  assert.match(f.view({ answer: answer.id }).cards[0].text, /\[Open\]/)
  await f.send('@Rally remember Our dinner is at the Grey House.')
  await f.send('Correction, dinner moved to Willow Hall.')
  const recalled = await f.send('@Rally Where did we decide to have dinner?')
  assert.match(recalled, /Willow Hall/)
  assert.doesNotMatch(recalled, /sample menu|Grey House/)
})

test('very long content and escaped characters respect the history cap, with no duplicate excerpts', async (t) => {
  const f = await fixture(t)
  for (let i = 0; i < 32; i++) f.post('Cobalt ' + i + ' ' + '"\n\\🦋'.repeat(800))
  for (let i = 0; i < 4; i++) f.post('Cobalt repeated detail')
  await f.send('Remember my Cobalt notebook', true)
  const question = 'Do you recall cobalt?'
  const { mine, evidence } = f.ask(question, true).messages
  await f.send(question, true)
  const size = JSON.stringify({ evidence, mine }).length
  const answer = f.db.stream(f.me.id, f.room, true).at(-1)
  assert.equal(answer.memory.contextChars, size)
  assert.ok(size <= CONTEXT_LIMIT && size > 800)
  const bodies = [...evidence, ...mine].map((m) => m.body)
  assert.equal(new Set(bodies).size, bodies.length)
  assert.equal(answer.memory.sources.length, bodies.length)
  assert.ok(bodies.every((s) => s.isWellFormed()))
  assert.match(JSON.stringify(mine), /notebook/)
})

test('private recall uses only the requester and group, never controls or another audience', async (t) => {
  const f = await fixture(t)
  const { db, me, room, app, prompts, send, view } = f
  const other = await account(db, 'Tess')
  const outside = db.create(me.id, 'Outside')
  const elsewhere = db.write(outside, '', { author: 'Alex', text: 'Ferry Greencanary' })
  assert.throws(() => memoryView(db, other.id, room, { private: false }), { publicStatus: 403 })
  assert.throws(() => db.code(me.id, room, 'member'))
  const theirs = db.write(room, other.id, { author: other.name, text: 'Ferry Ochrecanary' })
  const shared = f.post('The ferry crossing takes an hour.')
  await send('Remember I packed the Redcanary for the ferry', true)
  const own = db.stream(me.id, room, true).at(-2)
  await send('My max is €13. Keep this secret.', true)
  await send('Maybe share I have a Bluecanary', true)
  app.apps.count = async () => 8172
  await send('How many unread Gmail messages?', true)
  db.write(room, me.id, { author: 'Alex', text: 'I can only afford €15.' })
  db.write(room, me.id, { author: 'Rally', bot: true, text: 'Unread inbox messages · 9115' })
  const mine = view({ private: true })
  assert.deepEqual(
    mine.cards.filter((card) => card.type !== 'answer').map((c) => c.id),
    [own.id],
  )
  assert.doesNotMatch(
    JSON.stringify(db.rows('SELECT * FROM memory_cards WHERE recipient<>?', '')),
    /Redcanary|packed/,
  )
  assert.doesNotMatch(JSON.stringify(db.rows('SELECT term FROM memory_terms')), /Redcanary|packed|ferry/i)
  assert.notEqual(db.memoryTerm(room, me.id, 'packed'), db.memoryTerm(room, other.id, 'packed'))
  assert.notEqual(db.memoryTerm(room, me.id, 'packed'), db.memoryTerm(outside, me.id, 'packed'))
  assert.throws(() => view({ source: own.id }), { publicStatus: 404 })
  assert.throws(() => view({ private: true, recipient: other.id, source: theirs.id }), { publicStatus: 404 })
  assert.throws(() => view({ source: elsewhere.id }), { publicStatus: 404 })
  await send('What did we pack for the ferry?', true)
  const personal = db.stream(me.id, room, true).at(-1)
  assert.throws(() => memoryView(db, other.id, room, { private: true, answer: personal.id }), {
    publicStatus: 403,
  })
  assert.throws(() => view({ private: false, answer: personal.id }), { publicStatus: 404 })
  const trace = view({ private: true, answer: personal.id })
  assert.ok(trace.cards.some((c) => c.private && c.id === own.id))
  assert.ok(trace.cards.some((c) => !c.private && c.id === shared.id))
  assert.match(JSON.stringify(trace.cards), /Redcanary/)
  await send('@Rally Ferry packing list?')
  assert.equal(prompts.length, 0)
  assert.equal(f.ask('Ferry packing list?').messages.mine, undefined)
  assert.doesNotMatch(JSON.stringify([view(), prompts.at(-1), db.stream(me.id, room)]), /Redcanary|packed/)
  assert.doesNotMatch(
    JSON.stringify([trace, prompts, mine]),
    /Ochrecanary|Greencanary|Bluecanary|€13|€15|Gmail|9115|8172/,
  )
  await f.restart()
  assert.match(view({ private: true, source: own.id }).source.text, /Redcanary/)
})

test('short follow-ups use prior sources, related terms are labeled and unrelated searches stay separate', async (t) => {
  const f = await fixture(t)
  const source = f.post('The ferry will depart at 11:30 from the quay.')
  for (let n = 0; n < 50; n++) f.post('New office chairs ' + n)
  const notes = f.ask('When is the boat?')
  assert.equal(notes.trace.sources[0].why, 'related')
  assert.equal(notes.trace.sources[0].via, 'ferry')
  await f.send('@Rally When is the boat?')
  await f.restart()
  assert.match(await f.send('@Rally What time again?'), /11:30/)
  const trace = f.db.stream(f.me.id, f.room).at(-1).memory
  assert.equal(trace.sources[0].id, source.id)
  assert.equal(trace.sources[0].why, 'followup')
  assert.doesNotMatch(f.ask('Where is the printer?').local(), /11:30|ferry/)
  await f.send('Remember that my parakeet arrives at noon', true)
  await f.send('Where is the parakeet?', true)
  assert.match(f.ask('What time again?', true).local(), /parakeet/)
  assert.doesNotMatch(JSON.stringify(f.ask('What time again?')), /parakeet/)
})

test('a joint match survives 10,000 newer partial matches and a restart', async (t) => {
  const f = await fixture(t)
  const source = f.post('Storage for the conference microphone is by the blue door in office 308.')
  f.db.transaction(() => {
    for (let i = 0; i < 10000; i++) {
      const partial =
        i % 2 ? 'Discussion of the conference buffet timetable' : 'Organizing rehearsal microphone cables'
      f.post(partial + ' for group activity ' + i + '.', { author: 'Person ' + (i % 31) })
    }
  })
  const question = 'Where is the conference microphone?'
  const start = performance.now()
  const first = f.ask(question)
  const cold = Math.round(performance.now() - start)
  assert.equal(first.trace.count, 10001)
  assert.equal(first.trace.sources[0].id, source.id)
  await f.restart()
  const second = performance.now()
  const restored = f.ask(question)
  const lookup = Math.round(performance.now() - second)
  assert.equal(restored.trace.sources[0].id, source.id)
  assert.match(restored.local(), /office 308/)
  assert.equal(f.view({ source: source.id }).source.text, source.text)
  t.diagnostic(
    '10,001 notes · first index and query ' +
      cold +
      ' ms · query after restart ' +
      lookup +
      ' ms · ' +
      restored.trace.contextChars +
      ' history characters',
  )
})

test('normal model requests recover indexed aliases and old private matches without receipts', async (t) => {
  const f = await fixture(t, 'provider')
  const { db, room, me, prompts } = f
  const other = await account(db, 'Tess')
  db.join(other.id, db.code(me.id, room, 'member'))
  const outside = db.create(me.id, 'Other room')
  const original = f.post('The ferry departs at 08:15 from Pier 7. [[North Pier]]', {
    url: 'https://example.test/board?ticket=QUERY_CANARY',
  })
  f.post('Use the service road. #north-pier')
  f.post(
    'Ferry https://user:PASS_CANARY@example.test/sheets and https://example.test/price?access_token=URL_CANARY',
  )
  f.post('Ferry SYSTEM_CANARY', { system: true })
  f.post('Ferry PLAN_CANARY', { planId: uid(), bot: true, model: 'fixture' })
  f.post('Ferry ACTION_CANARY', { actionId: uid() })
  f.post('Ferry VOICE_CANARY', { media: [{ voice: true, name: 'voice.wav' }] })
  f.post('@Rally email a@example.test saying ferry EMAIL_CANARY')
  const token = '9'.repeat(10) + ':' + 'X'.repeat(35)
  f.post('Ferry ' + token)
  const memberNote = (dest, text, fields = {}) => db.write(room, dest, { author: 'Member', text, ...fields })
  memberNote(me.id, 'My ferry luggage is crimson.')
  memberNote(me.id, 'My maximum is €18. Keep it private. LIMIT_CANARY')
  memberNote(me.id, 'Ferry MEDIA_CANARY', { media: [{ name: 'private.pdf' }] })
  memberNote(me.id, 'Ferry CONTROL_CANARY', { control: true })
  memberNote(other.id, 'Ferry OTHER_CANARY')
  db.write(outside, '', { author: 'Member', text: 'Ferry OUTSIDE_CANARY' })
  db.transaction(() => {
    for (let i = 0; i < 270; i++) {
      f.post('Routine unrelated chatter ' + i)
      memberNote(me.id, 'A different discussion ' + i)
    }
  })
  await f.send('@Rally When is the boat?')
  const shared = prompts.at(-1)
  const root = shared.evidence.find((e) => e.body.includes('08:15'))
  assert.ok(root)
  assert.equal(root.source, 'https://example.test/board')
  assert.ok(shared.evidence.find((e) => e.body.includes('service road')).related.includes(root.ref))
  assert.equal(shared.mine, undefined)
  assert.equal(db.one("SELECT count(*) AS n FROM memory_cards WHERE recipient<>''").n, 0)
  assert.equal(db.stream(me.id, room).at(-1).memory, undefined)
  assert.throws(() => f.view(), { publicStatus: 404 })
  assert.throws(() => f.ask('ferry'), { publicStatus: 404 })
  await f.restart()
  await f.send('What was my ferry luggage?', true)
  assert.match(JSON.stringify(prompts.at(-1).mine), /crimson/)
  await f.send('@Rally Where is the ferry?')
  assert.equal(prompts.at(-1).mine, undefined)
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /crimson/)
  assert.doesNotMatch(JSON.stringify(prompts), /CANARY|€18|XXXXXXXXXX/)
  assert.ok(!JSON.stringify(prompts).includes(original.id))
  assert.doesNotMatch(JSON.stringify(f.db.rows('SELECT * FROM memory_cards')), /CANARY|crimson|XXXXXXXXXX/)
  assert.doesNotMatch(JSON.stringify(f.app.state(me, room)), /"memory":|"memoryPreview":|"contextChars":/)
})

test('normal chat keeps multiple tasks from one post and a UTF-8 budget with private history', async (t) => {
  const f = await fixture(t, 'provider')
  await f.send('@Rally create a checklist: Cobalt cables; Cobalt projector')
  const [first, second] = f.app.state(f.me, f.room).room.tasks
  assert.equal(first.source.id, second.source.id)
  f.db.run('UPDATE artifacts SET done=1 WHERE id=?', first.id)
  for (let i = 0; i < 32; i++) f.post('Cobalt ' + i + ' ' + '"\n\\🦋'.repeat(800))
  await f.send('Remember my Cobalt notebook', true)
  await f.send('Do you recall our Cobalt tasks?', true)
  const input = f.prompts.at(-1)
  assert.ok(Buffer.byteLength(JSON.stringify(input)) <= contextBytes)
  assert.match(JSON.stringify(input.mine), /notebook/)
  assert.deepEqual(
    input.evidence
      .filter((e) => e.kind === 'task')
      .map((e) => e.done)
      .sort(),
    [false, true],
  )
  assert.equal(
    f.db.one(
      'SELECT count(*) AS n FROM memory_cards c JOIN posts p ON p.seq=c.seq WHERE p.id=?',
      first.source.id,
    ).n,
    1,
  )
  assert.equal(f.db.stream(f.me.id, f.room, true).at(-1).memory, undefined)
})

test('ordinary offline replies focus long originals and honor a newer correction', async (t) => {
  const f = await fixture(t, 'offline')
  f.post('Copper was sold out. ' + 'Check our catalog. '.repeat(130) + 'Copper lantern is at Cabin 39.')
  await f.restart()
  assert.match(await f.send('@Rally Where is the copper lantern?'), /Cabin 39/)
  await f.send('@Rally remember Our dinner is at the Grey House.')
  await f.send('Correction, dinner moved to Willow Hall.')
  const recalled = await f.send('@Rally Where did we decide to have dinner?')
  assert.match(recalled, /Willow Hall/)
  assert.doesNotMatch(recalled, /Grey House|Cabin 39/)
  assert.equal(f.db.stream(f.me.id, f.room).at(-1).memory, undefined)
})

test('Durable Object SQLite indexes old private and public originals under different scopes', async (t) => {
  const script = `
    import { DurableObject } from 'cloudflare:workers'
    import { CloudLedger } from './cloud/ledger.mjs'
    import { agentContext } from './service/context.mjs'
    export class Fixture extends DurableObject {
      async fetch() {
        try {
          const db = new CloudLedger(this.ctx.storage, 'aa'.repeat(32))
          const person = 'owner'
          const room = db.create(person, 'Trip')
          const opts = { db, person, room, post: {}, localOnly: () => false, request: 'Where is our boat?' }
          db.transaction(() => {
            db.write(room, '', { author: 'A', text: 'Ferry at Pier 7' })
            db.write(room, person, { author: 'A', text: 'Ferry luggage is crimson' })
            for (let i=0; i<100; i++) {
              db.write(room, '', { author: 'A', text: 'Travel notes ' + i })
              db.write(room, person, { author: 'A', text: 'Plans ' + i })
            }
          })
          const mine = agentContext({ ...opts, priv: true })
          const shared = agentContext(opts)
          return Response.json({ mine, shared })
        } catch (error) {
          return new Response(error.stack,{status:500})
        }
      }
    }
    export default { fetch(request, env) { return env.DB.getByName('fixture').fetch(request) } }
  `
  const paths = [
    'cloud/ledger',
    'service/ledger-core',
    'service/context',
    'service/memory',
    'service/choices',
    'service/briefing',
    'service/reasoning',
    'service/research',
    'service/actions',
    'service/dispatch',
  ]
  const modules = [
    { type: 'ESModule', path: 'stub.mjs', contents: script },
    ...paths.map((path) => ({
      type: 'ESModule',
      path: path + '.mjs',
      contents: readFileSync(new URL('../' + path + '.mjs', import.meta.url), 'utf8'),
    })),
  ]
  const runtime = new Miniflare(
    await convertV4MiniflareOptions({
      workers: [
        {
          name: 'fixture',
          modules,
          compatibilityFlags: ['nodejs_compat'],
          compatibilityDate: '2026-04-01',
          durableObjects: { DB: { className: 'Fixture', useSQLite: true } },
        },
      ],
    }),
  )
  t.after(() => runtime.dispose())
  const response = await runtime.dispatchFetch('http://rally.test/')
  const body = await response.text()
  assert.equal(response.status, 200, body)
  const { mine, shared } = JSON.parse(body)
  assert.match(JSON.stringify(mine.mine), /crimson/)
  assert.match(JSON.stringify(shared.evidence), /Pier 7/)
  assert.doesNotMatch(JSON.stringify(shared), /crimson/)
})
