import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../scripts/channels.mjs'

test('hosted bot setup verifies identities and refuses to replace a different webhook', async () => {
  const env = { TELEGRAM_BOT_TOKEN: 'test', DISCORD_BOT_TOKEN: 'fixture' }
  const origin = 'https://example.test'
  let url = '',
    writes = 0
  const send = async (path, options) => {
    assert.equal(options.redirect, 'error')
    if (path.endsWith('@me')) return Response.json({ bot: true, id: '1234567890123456789' })
    const result = (data) => Response.json({ ok: true, result: data })
    if (path.endsWith('/getMe')) return result({ is_bot: true, username: 'RallyDemoBot' })
    if (path.endsWith('/getWebhookInfo')) return result({ url })
    const body = JSON.parse(options.body)
    assert.equal(body.secret_token, env.TELEGRAM_WEBHOOK_SECRET)
    assert.equal(body.url, origin + '/hooks/telegram')
    writes++
    url = body.url
    return result(true)
  }
  const prepared = await setup(env, origin, false, send)
  assert.equal(prepared.TELEGRAM_USERNAME, 'RallyDemoBot')
  assert.equal(prepared.DISCORD_CLIENT_ID, '1234567890123456789')
  assert.equal(writes, 0)
  Object.assign(env, prepared)
  await setup(env, origin, true, send)
  assert.equal(writes, 1)
  url = 'https://other.example/hook'
  await assert.rejects(setup(env, origin, true, send), /other webhook/)
  assert.equal(writes, 1)
})
