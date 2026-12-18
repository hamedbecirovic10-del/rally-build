import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url)))
const { RALLY_PUBLIC_ORIGIN: backend, RALLY_FRONTEND_ORIGIN: site } = config.vars
for (const origin of [site, backend]) {
  const { hostname } = new URL(origin)
  const handshake = execFileSync(
    process.env.OPENSSL || 'openssl',
    [
      's_client',
      '-connect',
      hostname + ':443',
      '-servername',
      hostname,
      '-verify_hostname',
      hostname,
      '-groups',
      'X25519MLKEM768',
      '-tls1_3',
      '-verify_return_error',
    ],
    { input: '', encoding: 'utf8', timeout: 12000, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  assert.match(handshake, /TLSv1\.3/)
  assert.match(handshake, /Verify return code: 0 \(ok\)/)
  const response = await fetch(origin + '/api/state', { redirect: 'error' })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const state = await response.json()
  assert.equal(state.me, null)
  assert.deepEqual(state.groups, [])
  assert.equal(state.inviteOnly, false)
  assert.equal(state.room, undefined)
  assert.equal(state.demo, true)
  console.log(hostname, 'accepted TLS 1.3 with X25519MLKEM768. Anonymous state is empty.')
}
for (const [action, status] of [
  ['voice', 401],
  ['call', 401],
  ['profile', 401],
  ['history', 401],
  ['consensus', 401],
  ['meetups', 401],
  ['computer', 401],
  ['terminal', 401],
  ['private-terminal', 403],
]) {
  const response = await fetch(site + '/api/' + action, {
    method: 'POST',
    headers: { origin: site, 'content-type': 'application/json' },
    body: '{}',
    redirect: 'error',
  })
  assert.equal(response.status, status)
  console.log(action, 'denied anonymous access')
}
