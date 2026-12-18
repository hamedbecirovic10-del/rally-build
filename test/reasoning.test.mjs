import { brain } from '../service/reasoning.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const env = { OPENAI_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' }
test('all four routes get a turn and failures cool down', async () => {
  const models = []
  const ai = brain(
    env,
    async (url, o) => {
      assert.match(url, /^https:\/\/api\.(openai|anthropic)\.com\//)
      models.push(JSON.parse(o.body).model)
      switch (models.length) {
        case 1:
          return new Promise(() => {})
        case 2:
          return new Response('', { status: 429 })
        case 3:
          return Response.json({ choices: [{ message: { content: '' } }] })
        default:
          return Response.json({ content: [{ type: 'text', text: 'Good' }] })
      }
    },
    35,
  )
  assert.equal((await ai.respond({}, () => 'offline')).value, 'Good')
  assert.equal(new Set(models).size, 4)
  assert.equal((await ai.respond({}, () => 'offline')).value, 'Good')
  assert.equal(models.length, 5)
})
test('unanchored constraints are discarded and no secret fallback is used', async () => {
  const ai = brain(env, async () =>
    Response.json({
      choices: [{ message: { content: '[{"index":0,"kind":"from","quote":"19:30","value":"19:30"}]' } }],
    }),
  )
  assert.deepEqual((await ai.facts([{ text: 'free at 20:00' }])).value, [])
  assert.equal((await ai.respond({}, () => 'offline')).value, 'offline')
})
