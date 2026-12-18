import test from 'node:test'
import assert from 'node:assert/strict'
import { personal, choose, proposal, shared, parseTime, explicit } from '../service/choices.mjs'
test('private intent, ambiguous recipient and time interpretation', () => {
  assert.deepEqual(personal('Tell everyone I can make 7'), { publish: 'I can make 7' })
  assert.deepEqual(personal('Tell them I can make 7 because of work'), { preview: 'I can make 7' })
  assert.deepEqual(personal('My max is €16. Please keep this private.'), { limits: { cost: 16 } })
  assert.equal(personal('Clear my limits').limits, null)
  assert.equal(explicit('I can’t make it at 19:00').block, 1140)
  assert.equal(parseTime('7'), 1140)
  assert.equal(parseTime('10:00'), 600)
  assert.equal(personal('Keep dinner under €18 for me. Please keep that between us.').limits.cost, 17.99)
  assert.ok(Number.isNaN(parseTime('18:99')))
})
test('natural spending limits stay local and ambiguous amounts require clarification', () => {
  assert.deepEqual(personal('I can’t spend more than €18 on dinner. Don’t tell anyone.'), {
    limits: { cost: 18 },
  })
  assert.deepEqual(personal("I can't pay over €15.50."), { limits: { cost: 15.5 } })
  assert.deepEqual(personal('I can only afford 16,75 euros.', { until: 1200 }), {
    limits: { cost: 16.75, until: 1200 },
  })
  for (const text of [
    'I can’t afford €18.',
    'Can I spend €17?',
    'I can only afford $14.',
    'I can only afford 18 USD.',
    'My spending limit is flexible.',
  ]) {
    assert.deepEqual(personal(text, { cost: 20 }), { clarifyBudget: true })
  }
})
test('same data produces revisions and minimal public explanations', async () => {
  const menu = {
    sample: true,
    verified: true,
    offers: [
      { title: 'Dinner', price: 18, slots: ['18:00', '18:30', '19:00'], duration: 60 },
      { title: 'Early', price: 15, slots: ['18:00', '18:30'], duration: 60 },
    ],
  }
  const messages = [{ actor: 'm', text: '€20 max per person; I have to leave by 20:00' }]
  async function plan(cost = 21, previous) {
    const f = shared(messages)
    const result = await choose(menu, f, [{ limits: { cost }, id: 'secret-name' }])
    return proposal(result, menu, f, { text: 'menu' }, previous, 2)
  }
  const first = await plan()
  assert.equal(first.start, '18:00')
  assert.equal(first.price, 18)
  messages.push({ actor: 'h', text: 'I’m unavailable before 18:30' })
  const second = await plan(16, first)
  assert.equal(second.start, '18:30')
  assert.equal(second.price, 15)
  assert.match(second.reason, /18:00.*18:30/)
  assert.doesNotMatch(JSON.stringify(second), /secret-name|16\b(?=,)/)
  assert.equal((await plan(13)).start, undefined)
  messages.push({ actor: 'h', text: 'Free from 19:30' })
  assert.match((await plan()).reason, /No valid slot.*19:30.*20:00/)
})

test('negative availability has one meaning in public and private scheduling', async () => {
  const menu = { verified: true, offers: [{ price: 0, duration: 30, slots: ['11:15', '11:45', '12:30'] }] }
  for (const [text, parsed, start] of [
    ['I am not available after 12:20.', { until: 740 }, '11:15'],
    ['I am not available at 11:15.', { block: 675 }, '11:45'],
    ['I’m not available until 11:15.', { from: 675 }, '11:15'],
    ['I cannot make it before 12:20.', { from: 740 }, '12:30'],
    ['I am unavailable after 11:35.', { until: 695 }, undefined],
    ['I am not free until 11:40 and have to leave by 12:20.', { from: 700, until: 740 }, '11:45'],
  ]) {
    assert.deepEqual(explicit(text), parsed, text)
    const privateVote = personal(text + ' Keep this private.')
    assert.deepEqual(privateVote, { limits: parsed })
    const direct = await choose(menu, shared([]), [privateVote])
    const group = await choose(menu, shared([{ text, actor: 'a' }]), [])
    assert.equal(direct.winner?.slot, start, text)
    assert.equal(group.winner?.slot, start, text)
  }
})

test('currency clarification prevents a guessed euro ceiling, even with model hints', async () => {
  const menu = { verified: true, offers: [{ price: 15, duration: 30, slots: ['11:15'] }] }
  for (const text of [
    'My max is 18 USD.',
    'My max is USD 18.',
    'My budget is 17 CHF',
    'Limit £19',
    'My limit is 18 dollars.',
  ]) {
    assert.deepEqual(personal(text + ' Keep this private.', { cost: 9 }), { clarifyBudget: true }, text)
    const posts = [{ actor: 'a', id: 'm', text }]
    const facts = shared(posts, [{ id: 'm', kind: 'cost', value: '18' }])
    const blocked = await choose(menu, facts, [])
    assert.equal(blocked.winner, undefined)
    assert.match(blocked.issue, /confirm the budget in euros/)
    const fixed = shared([...posts, { actor: 'a', text: 'My max is EUR 18.' }])
    assert.equal((await choose(menu, fixed, [])).winner.slot, '11:15')
  }
  for (const text of ['My max is EUR 18.', 'EUR 18 max per person', '18 euros max']) {
    assert.deepEqual(personal(text), { limits: { cost: 18 } })
  }
})

test('all blocked points and intervals apply, including legacy scalar preferences', async () => {
  const menu = {
    verified: true,
    offers: [{ price: 0, duration: 30, slots: ['09:00', '09:30', '10:00', '10:30'] }],
  }
  for (const [text, start] of [
    ['I am unavailable at 09:00 and unavailable at 10:00.', '09:30'],
    ['I am busy from 09:00 until 10:00.', '10:00'],
    ['I am unavailable between 09:01 and 09:31.', '10:00'],
    ['Busy 09:00–09:30 and busy 09:45–10:15.', '10:30'],
    ['Busy from 09:00 to 10:00 and cannot make it at 10:00.', '10:30'],
    ['Busy 09:30-11:00.', '09:00'],
  ]) {
    const people = [personal(text + ' Keep this private.')]
    const priv = await choose(menu, shared([]), people)
    const pub = await choose(menu, shared([{ actor: 'a', text }]), [])
    assert.equal(priv.winner?.slot, start, text)
    assert.equal(pub.winner?.slot, start, text)
    assert.doesNotMatch(JSON.stringify(priv), /Keep this private|09:01|09:31|09:45|10:15/)
  }
  assert.equal((await choose(menu, shared([]), [{ limits: { block: 540 } }])).winner.slot, '09:30')
  assert.deepEqual(personal('I am busy from 10:00 until 09:00.'), { hold: true })
})

test('both ends of a free window must fit the whole event', async () => {
  const menu = { verified: true, offers: [{ price: 0, duration: 30, slots: ['09:00', '09:30'] }] }
  for (const text of [
    'I am available from 09:00 to 09:15',
    'I am free from 09:00 until 09:15',
    'Available 09:00–09:15',
    'I can join between 09:00 and 09:15',
  ]) {
    assert.deepEqual(explicit(text), { from: 540, until: 555 })
    assert.equal((await choose(menu, shared([{ actor: 'm', text }]), [])).winner, undefined)
    assert.equal(
      (await choose(menu, shared([]), [personal(text + '. Keep this private.')])).winner,
      undefined,
    )
  }
  assert.equal((await choose(menu, shared([]), [personal('Free from 09:30 to 10:00.')])).winner.slot, '09:30')
})

test('additional blocks and busy intervals preserve earlier exclusions and public evidence', async () => {
  const messages = [
    'Busy from 09:00 to 10:00',
    'I am also busy from 11:00 to 12:00',
    'Unavailable at 10:00',
    'I am also unavailable at 12:00',
  ].map((text) => ({ actor: 'a', text }))
  const menu = {
    verified: true,
    offers: [{ price: 0, duration: 30, slots: ['09:00', '10:00', '11:30', '12:00', '12:15'] }],
  }
  const facts = shared(messages)
  assert.deepEqual(facts.sources, messages)
  const limits = messages.reduce((old, { text }) => personal(text, old).limits, {})
  assert.equal((await choose(menu, shared([]), [{ limits }])).winner.slot, '12:15')
  assert.equal((await choose(menu, facts, [])).winner.slot, '12:15')
  assert.deepEqual(personal('Busy from 09:15 until 10:15.', limits).limits.busy, [
    [540, 615],
    [660, 720],
  ])
  const correction = 'Correction, I am unavailable at 10:45 instead.'
  assert.deepEqual(personal(correction, limits).limits.block, 645)
  assert.deepEqual(shared([...messages, { actor: 'a', text: correction }]).blocks, [645])
})
