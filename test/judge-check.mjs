// One continuous conversation through Rally's HTTP API. The only inputs are
// synthetic messages and member choices. No model keys, fixtures or live sends.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../service/http.mjs'
import { nextDay } from '../service/choices.mjs'

async function signUp(origin, name) {
  let actor, cookie
  async function request(path, data, status = 200) {
    const res = await fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin, cookie: cookie ?? '', 'content-type': 'application/json' },
      body: data && JSON.stringify({ ...data, actor }),
      redirect: 'error',
    })
    assert.equal(res.status, status, `${name} /api/${path} returned ${res.status}, expected ${status}`)
    if (path === 'signup') cookie = res.headers.get('set-cookie').split(';')[0]
    return res.json()
  }
  await request('signup', { name, email: name + '@example.test', password: randomUUID() })
  actor = (await request('state')).me.id
  return {
    actor,
    request,
    read: async (room) => (await request('state?room=' + room)).room,
    send: (room, text, priv = false, nonce = randomUUID()) =>
      request('send', { room, text, private: priv, nonce }),
  }
}

async function check(origin) {
  const [alex, bao, cleo] = await Promise.all(['Alex', 'Bao', 'Cleo'].map((name) => signUp(origin, name)))
  const { room } = await alex.request('create', { name: 'Launch team' })
  const { room: other } = await alex.request('create', { name: 'Other project' })
  const { code } = await alex.request('invite', { room, reusable: true })
  for (const member of [bao, cleo]) await member.request('join', { code })
  assert.equal((await cleo.read(room)).members.length, 3)
  await alex.send(other, 'I will update the ORCHID prototype')
  await bao.request('state?room=' + other, undefined, 403)
  await bao.request('send', { room: other, text: 'Hello', private: false, nonce: randomUUID() }, 403)
  await bao.request('pair', { room, platform: 'telegram' }, 403)
  console.log(
    '✓ Three members joined one team. A teammate could neither pair a channel nor access a second group.',
  )

  const meet = async (member, options = { op: 'read' }) =>
    (await member.request('meetups', { room, ...options })).view.quiet
  const interest = { op: 'signal', activity: 'Coffee', date: nextDay(), from: '15:00', until: '16:00' }
  const [first] = await meet(alex, { ...interest, friend: bao.actor })
  assert.equal(first.match, undefined)
  assert.deepEqual(await meet(bao), [])
  assert.deepEqual(await meet(cleo), [])
  const [second] = await meet(bao, { ...interest, friend: alex.actor, from: '15:20' })
  assert.equal(second.match.start, 15 * 60 + 20)
  const accept = { op: 'accept', yes: true, token: second.match.token }
  assert.equal((await meet(alex, { ...accept, id: first.id }))[0].match.confirmed, false)
  assert.equal((await meet(bao, { ...accept, id: second.id }))[0].match.confirmed, true)
  assert.deepEqual(await meet(cleo), [])
  assert.doesNotMatch(JSON.stringify(await cleo.read(room)), /Coffee|15:20/)
  console.log(
    '✓ A coffee invitation appeared only after mutual interest. Two accepted. The third member saw neither invitation.',
  )

  const nonce = randomUUID()
  for (let attempt = 0; attempt < 2; attempt++) await alex.send(room, 'I’ll test the projector', false, nonce)
  await bao.send(room, 'I will write the release notes')
  await cleo.send(room, 'I’ll review the INDIGO contract', true)
  const original = (await bao.read(room)).messages
  assert.deepEqual(
    original.map((m) => m.author),
    ['Alex', 'Bao'],
  )
  await alex.send(room, '@Rally extract action items')
  const { review, tasks } = await alex.read(room)
  const selected = original.map((m) => m.id)
  assert.deepEqual(
    review.items.map((item) => item.id),
    selected,
  )
  assert.deepEqual(tasks, [])
  assert.equal((await bao.read(room)).review, null)
  await bao.request('task', { room, reviewId: review.id, selected }, 409)
  await alex.request('task', { room, reviewId: review.id, selected })
  const shared = (await bao.read(room)).tasks
  assert.deepEqual(shared.map((t) => t.source.id).sort(), [...selected].sort())
  console.log(
    `✓ No untagged replies. A retry produced no duplicate. Private review added ${shared.length} source-linked tasks.`,
  )

  await alex.send(room, '@Rally choose Pitch format: Slides | Live build | Video')
  const { consensus: card, messages } = await cleo.read(room)
  assert.equal(card.source.id, messages.find((m) => m.text.startsWith('@Rally choose')).id)
  const vote = { room, id: card.id, acceptable: [0, 1], favorite: 0 }
  await alex.request('consensus', vote)
  await bao.request('consensus', vote)
  const waiting = await cleo.read(room)
  assert.deepEqual(waiting.consensus, { ...card, count: 2 })
  assert.doesNotMatch(JSON.stringify(waiting), /"acceptable"|"favorite"/)
  await cleo.request('consensus', { room, id: card.id, acceptable: [1, 2], favorite: 2 })
  const { consensus } = await bao.read(room)
  assert.equal(consensus.status, 'matched')
  const choice = consensus.options[consensus.winner]
  assert.equal(choice, 'Live build')
  console.log(
    `✓ Two members favored Slides. Private ballots found the only format all three accepted — ${choice}.`,
  )

  await bao.send(room, 'Maybe share I can make 10:00 after the COBALT meeting?', true)
  const { share } = await bao.read(room)
  assert.equal(share.text, 'I can make 10:00')
  await alex.request('share', { room, id: share.id, yes: true }, 409)
  const before = await cleo.read(room)
  assert.doesNotMatch(JSON.stringify(before), /10:00|COBALT/)
  await bao.request('share', { room, id: share.id, yes: true })
  await bao.request('share', { room, id: share.id, yes: true }, 409)
  const after = await cleo.read(room)
  assert.equal(after.messages.length, before.messages.length + 1)
  assert.equal(after.messages.at(-1).text, share.text)
  assert.doesNotMatch(JSON.stringify(after), /COBALT/)
  console.log(
    `✓ Only the author could confirm “${share.text}”. The reason stayed private and replay was rejected.`,
  )

  await cleo.send(room, 'I am busy until 11:10 for an AMBER appointment. Keep this private.', true)
  await alex.send(room, '@Rally find 30 minutes tomorrow for a pitch rehearsal')
  const { plan } = await bao.read(room)
  assert.equal(plan.start, '11:15')
  const approve = { room, id: plan.id, yes: true }
  for (const member of [alex, bao]) await member.request('vote', approve)
  assert.equal((await cleo.read(room)).plan.status, 'pending')
  await cleo.request('vote', approve)
  assert.equal((await alex.read(room)).plan.status, 'approved')
  await cleo.send(room, 'I am unavailable before 12:20. Keep this private.', true)
  assert.equal((await alex.read(room)).plan.status, 'stale')
  await alex.request('vote', approve, 409)
  await alex.send(room, '@Rally replan')
  const revised = await alex.read(room)
  assert.notEqual(revised.plan.id, plan.id)
  assert.equal(revised.plan.start, '12:30')
  assert.equal(revised.plan.status, 'pending')
  assert.deepEqual(revised.plan.votes, [])
  await alex.request('vote', approve, 409)
  assert.match(revised.messages.at(-1).text, /No invite sent/)
  console.log(
    `✓ A private change moved rehearsal from ${plan.start} to ${revised.plan.start}. All three approvals expired. No invite sent.`,
  )

  await alex.send(room, '@Rally catch me up')
  const briefing = (await bao.read(room)).messages.at(-1)
  assert(briefing.bot)
  for (const fact of [
    'Live build',
    'projector',
    'release notes',
    '12:30',
    'Approvals needed · 3',
    'No invite sent',
  ]) {
    assert(briefing.text.includes(fact), 'Missing briefing fact ' + fact)
  }
  assert.doesNotMatch(briefing.text, /11:15|Slides|Video|AMBER|COBALT|INDIGO|ORCHID/)
  console.log(
    '✓ A catch-up pulled the shared choice, two tasks and current proposal without the ballots or stale slot.',
  )

  await bao.send(room, 'I have to leave by 12:45 for a JADE appointment. Keep this private.', true)
  await alex.send(room, '@Rally replan')
  const conflict = await alex.read(room)
  assert.equal(conflict.plan.status, 'conflict')
  assert.equal(conflict.plan.start, undefined)
  await alex.request('vote', { room, id: conflict.plan.id, yes: true }, 409)
  assert.doesNotMatch(JSON.stringify(conflict), /11:10|12:20|12:45|AMBER|COBALT|INDIGO|JADE|ORCHID/)
  assert.deepEqual(
    (await alex.read(other)).messages.map((m) => m.text),
    ['I will update the ORCHID prototype'],
  )
  console.log(
    '✓ Incompatible limits blocked approval. No private times, reasons or other-group messages surfaced.',
  )
}

const directory = mkdtempSync(join(tmpdir(), 'rally-check-'))
let app
try {
  console.log('Rally · Offline rehearsal with synthetic accounts, local scheduling and a temporary database')
  app = application({ directory, env: { RALLY_DEMO: '1' } })
  await check(await app.listen())
} finally {
  try {
    await app?.close()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
