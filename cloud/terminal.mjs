import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { check, line } from '../service/ledger-core.mjs'
import { privateScope } from '../service/commands.mjs'
import { outbound } from './transport.mjs'

export async function terminalFor(db, env, person, body) {
  check(
    Object.keys(body).every((k) => ['room', 'actor', 'op', 'command'].includes(k)),
    'Unexpected terminal option.',
    400,
  )
  const room = line(body.room, 60)
  check(body.actor === person, 'Please sign in again.', 409)
  const scope = privateScope(db, person, room)
  const { op, command } = body
  check(['run', 'stop', 'status'].includes(op), 'Unknown terminal action.', 400)
  if (op === 'run') line(command, 4096)
  else check(command === undefined, 'Unexpected command.', 400)
  const target = env.COMPUTER.get(env.COMPUTER.idFromName(scope))
  const exit = op === 'run' && /^exit(?:\s+\d+)?;?$/.test(command.trim())
  const result = await target.shell(exit ? { op: 'stop' } : { op, command })
  db.require(person, room)
  check(!result.error, 'The terminal is unavailable. Try again shortly.', 503)
  if (!result.active) return { active: false }
  return { active: true, expires: result.expires, output: result.output, exitCode: result.exitCode }
}

// One server-generated VM reference per private object. Only this object and
// the authenticated broker ever see that reference. Provider TTL is absolute.
export function terminalSession(storage, env, send = outbound) {
  let busy = false
  return async ({ op, command }) => {
    if (busy) return { error: true }
    busy = true
    try {
      let ref = await storage.get('terminal')
      if (ref && ref.expires <= Date.now()) {
        await storage.delete('terminal')
        ref = null
      }
      if (op === 'status' || (op === 'stop' && !ref))
        return ref ? { active: true, expires: ref.expires } : { active: false }
      const at = Date.now()
      const body = JSON.stringify({ name: ref?.name, op, command, at, nonce: randomUUID() })
      const mac = createHmac('sha256', env.RALLY_SHELL_KEY).update(body).digest('hex')
      const response = await send(env.RALLY_FRONTEND_ORIGIN + '/api/private-terminal', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-rally-mac': mac },
        body,
        signal: AbortSignal.timeout(32000),
      })
      if (!response.ok) throw Error()
      const result = await response.json()
      if (op === 'stop') {
        await storage.delete('terminal')
        return { active: false }
      }
      if (
        !result.active ||
        !result.name ||
        !Number.isFinite(result.expires) ||
        typeof result.output !== 'string'
      )
        throw Error()
      if (ref && result.name !== ref.name) throw Error()
      result.expires = Math.min(result.expires, ref?.expires ?? at + 300000)
      if (result.expires <= Date.now()) throw Error()
      await storage.put('terminal', { name: result.name, expires: result.expires })
      return { active: true, expires: result.expires, output: result.output, exitCode: result.exitCode }
    } catch {
      return { error: true }
    } finally {
      busy = false
    }
  }
}

// A second signature, for a different purpose, redeems a command nonce
// exactly once across all function replicas. No command bodies are stored.
export function claimTerminalJob(db, key, headers, now = Date.now()) {
  const nonce = headers.get('x-rally-nonce') || ''
  const at = Number(headers.get('x-rally-time'))
  const tag = headers.get('x-rally-claim') || ''
  if (
    !key ||
    !/^[a-f0-9-]{36}$/.test(nonce) ||
    !Number.isSafeInteger(at) ||
    Math.abs(at - now) > 20000 ||
    !/^[a-f0-9]{64}$/.test(tag)
  )
    return false
  const proof = createHmac('sha256', key)
    .update('claim:' + nonce + ':' + at)
    .digest()
  if (!timingSafeEqual(proof, Buffer.from(tag, 'hex'))) return false
  return db.transaction(() => {
    db.run('CREATE TABLE IF NOT EXISTS redeemed_jobs(nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL)')
    db.run('DELETE FROM redeemed_jobs WHERE expires<?', now)
    return db.run('INSERT OR IGNORE INTO redeemed_jobs VALUES(?,?)', nonce, at + 20000).changes === 1
  })
}
