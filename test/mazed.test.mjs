import test from 'node:test'
import assert from 'node:assert/strict'
import { provision } from '../scripts/mazed.mjs'

test('Mazed setup verifies an existing deployed agent without any side effects', async () => {
  const env = { MAZED_API_KEY: 'synthetic', MAZED_AGENT_ID: 'prj_abcd12345678' }
  const response = await provision(env, false, async (url, o) => {
    assert.equal(o.method, 'GET')
    assert.equal(url, 'https://api.mazed.ai/v1/agents/' + env.MAZED_AGENT_ID)
    return Response.json({ id: env.MAZED_AGENT_ID, status: 'active', active_deployment: {} })
  })
  assert.equal(response, env.MAZED_AGENT_ID)
  await assert.rejects(
    provision(env, false, async () => new Response('provider details', { status: 401 })),
    /HTTP 401/,
  )
})
test('new Mazed setup creates only a dedicated web channel and agent and never places a call', async () => {
  const agent = 'prj_abcd12345678',
    channel = 'ch_abcd12345678'
  const log = []
  const result = await provision({ MAZED_API_KEY: 'fixture' }, true, async (url, o) => {
    const path = new URL(url).pathname.slice(3)
    assert.equal(o.redirect, 'error')
    log.push(o.method + ' ' + path)
    if (o.method === 'GET') {
      return path.endsWith(agent)
        ? Response.json({ id: agent, status: 'active', active_deployment: {} })
        : Response.json({ data: [] })
    }
    const body = JSON.parse(o.body)
    if (path === '/channels') {
      assert.equal(body.camera, false)
      assert.equal(body.screen_share, false)
      return Response.json({ type: 'video', id: channel, status: 'active' })
    }
    if (path === '/agents') {
      assert.equal(body.spec.blocks.start.channelId, channel)
      return Response.json({ id: agent })
    }
    return Response.json({})
  })
  assert.equal(result, agent)
  assert.deepEqual(log, [
    'GET /agents',
    'GET /channels',
    'POST /channels',
    'POST /agents',
    'POST /agents/' + agent + '/deploy',
    'GET /agents/' + agent,
  ])
})
