// Operator setup for the one bot per platform used by this Rally installation.
// No tokens in the CLI arguments, output, or user-facing account settings.
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { parseEnv } from 'node:util'
import { pathToFileURL } from 'node:url'

export async function setup(env, origin, register = false, send = fetch) {
  const values = {}
  async function request(url, options = {}) {
    const response = await send(url, { ...options, signal: AbortSignal.timeout(12000), redirect: 'error' })
    if (!response.ok) throw Error()
    return response.json()
  }
  if (env.DISCORD_BOT_TOKEN) {
    const bot = await request('https://discord.com/api/v10/users/@me', {
      headers: { authorization: 'Bot ' + env.DISCORD_BOT_TOKEN },
    })
    if (!bot.bot || !/^\d{10,22}$/.test(bot.id)) throw Error()
    values.DISCORD_CLIENT_ID = bot.id
  }
  if (env.TELEGRAM_BOT_TOKEN) {
    const telegram = async (method, body = {}) => {
      const data = await request('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!data.ok) throw Error()
      return data.result
    }
    const bot = await telegram('getMe')
    if (!bot.is_bot || !/^[a-zA-Z0-9_]{5,32}$/.test(bot.username)) throw Error()
    values.TELEGRAM_USERNAME = bot.username
    const url = new URL('/hooks/telegram', origin).href
    if (new URL(url).protocol !== 'https:') throw Error()
    const hook = await telegram('getWebhookInfo')
    if (hook.url && hook.url !== url) throw Error('other webhook')
    if (!env.TELEGRAM_WEBHOOK_SECRET) {
      if (register) throw Error('prepare')
      values.TELEGRAM_WEBHOOK_SECRET = randomBytes(32).toString('hex')
    } else if (register) {
      const result = await telegram('setWebhook', {
        url,
        allowed_updates: ['message'],
        max_connections: 1,
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      })
      if (result !== true || (await telegram('getWebhookInfo')).url !== url) throw Error()
    }
  }
  return values
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const path = '.env.hosted'
    const raw = readFileSync(path, 'utf8')
    const env = parseEnv(raw)
    const origin = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')).vars.RALLY_PUBLIC_ORIGIN
    const register = process.argv.includes('--register')
    const values = await setup(env, origin, register)
    if (!Object.keys(values).length) throw Error('no bot')
    const changed = Object.entries(values).filter(([k, v]) => v !== env[k])
    if (changed.length) {
      if (register || raw !== readFileSync(path, 'utf8')) throw Error('prepare')
      let next = raw
      for (const [k, v] of changed) {
        const line = new RegExp('^' + k + '=.*$', 'm')
        next = line.test(next) ? next.replace(line, k + '=' + v) : next.trimEnd() + '\n' + k + '=' + v + '\n'
      }
      writeFileSync(path, next, { mode: 0o600 })
    }
    if (!register)
      console.log(
        'Bot identity verified. Run npm run deploy:api, npm run check:host, then npm run channels -- --register.',
      )
    else {
      const r = await fetch(origin + '/api/state', { redirect: 'error', signal: AbortSignal.timeout(12000) })
      if (!r.ok) throw Error()
      console.log(
        'Configured bot identities verified. Pair each external group from Rally and test a mention.',
      )
    }
  } catch (e) {
    console.error(
      {
        'other webhook': 'Another Telegram webhook is active. Use a dedicated bot.',
        prepare: 'Run npm run channels and deploy the API first.',
        'no bot': 'Add TELEGRAM_BOT_TOKEN or DISCORD_BOT_TOKEN to the ignored .env.hosted file.',
      }[e.message] || 'Channel setup failed. Check bot credentials, webhook and server settings.',
    )
    process.exitCode = 1
  }
}
