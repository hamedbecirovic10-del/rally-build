import { createHmac, timingSafeEqual } from 'node:crypto'
import { Sandbox } from '@vercel/sandbox'

// This Vercel function only accepts short-lived, authenticated internal calls.
// A sandbox receives no deployment credentials, ports, network, or repo mount.
export async function execute(job, driver = Sandbox) {
  let vm
  if (job.name) vm = await driver.get({ name: job.name })
  if (vm?.persistent) throw Error()
  if (job.op === 'stop') {
    if (vm?.status === 'running') await vm.stop()
    return { active: false }
  }
  if (job.op !== 'run' || typeof job.command !== 'string' || !job.command.trim() || job.command.length > 4096)
    throw Error()
  if (!vm)
    vm = await driver.create({
      persistent: false,
      timeout: 300000,
      networkPolicy: 'deny-all',
      resources: { vcpus: 1 },
    })
  if (vm.status !== 'running' || vm.persistent) throw Error()
  const cmd = await vm.runCommand(
    'bash',
    [
      '-c',
      'set -o pipefail; /usr/bin/timeout -k 1s 10s /bin/bash --noprofile --norc -c "$1" </dev/null 2>&1 | head -c 32769',
      'rally',
      job.command,
    ],
    { timeoutMs: 14000 },
  )
  const bytes = Buffer.from(await cmd.stdout())
  const output =
    bytes.subarray(0, 32768).toString('utf8') + (bytes.length > 32768 ? '\n[Output truncated]' : '')
  return {
    active: true,
    name: vm.name,
    expires: vm.expiresAt?.getTime() || Date.now() + 295000,
    exitCode: cmd.exitCode,
    output,
  }
}

export default {
  async fetch(request) {
    const reply = (value, status = 200) =>
      Response.json(value, { status, headers: { 'cache-control': 'private, no-store' } })
    const key = process.env.RALLY_SHELL_KEY
    const tag = request.headers.get('x-rally-mac') || ''
    const denied = () => reply({ error: 'Not available.' }, 403)
    if (
      request.method !== 'POST' ||
      !key ||
      !/^[a-f0-9]{64}$/.test(tag) ||
      Number(request.headers.get('content-length')) > 32000
    )
      return denied()
    if (!request.body) return denied()
    let total = 0
    const chunks = []
    for await (const block of request.body) {
      total += block.byteLength
      if (total > 32000) return denied()
      chunks.push(block)
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    if (
      raw.length > 32000 ||
      !timingSafeEqual(createHmac('sha256', key).update(raw).digest(), Buffer.from(tag, 'hex'))
    )
      return denied()
    try {
      const job = JSON.parse(raw)
      if (!Number.isSafeInteger(job.at) || Math.abs(job.at - Date.now()) > 20000) return denied()
      const proof = createHmac('sha256', key)
        .update('claim:' + job.nonce + ':' + job.at)
        .digest('hex')
      const claim = await fetch('https://rally-build.winter-tree-d3ea.workers.dev/redeem-terminal', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
        headers: { 'x-rally-nonce': job.nonce, 'x-rally-time': String(job.at), 'x-rally-claim': proof },
      })
      if (claim.status !== 204) return denied()
      return reply(await execute(job))
    } catch {
      return reply({ error: 'Terminal unavailable.' }, 503)
    }
  },
}
