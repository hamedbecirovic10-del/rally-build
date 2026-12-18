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
