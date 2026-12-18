import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claimTerminalJob, terminalFor, terminalSession } from '../cloud/terminal.mjs'
import { Ledger } from '../service/ledger.mjs'
import { privateScope } from '../service/commands.mjs'

const fiveMinutes = 300000
const run = { op: 'run', command: 'echo fixture' }
const status = { op: 'status' }
const stop = { op: 'stop' }
const active = { active: true, expires: Date.now() + fiveMinutes, output: 'fixture', exitCode: 0 }
const internal = {
  name: 'INTERNAL_VM_CANARY',
  session: 'SESSION_CANARY',
  metadata: { transport: 'TRANSPORT_CANARY' },
}
const denied = (status) => (e) => e.publicStatus === status

function group(t, reply = async () => ({ ...active, ...internal })) {
  const dir = mkdtempSync(join(tmpdir(), 'rally-terminal-'))
  const db = new Ledger(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const owner = randomUUID(),
    member = randomUUID()
  const room = db.create(owner, 'Project'),
    other = db.create(owner, 'Other')
  db.join(member, db.code(owner, room, 'member'))
  const targets = [],
    calls = []
  const env = {
    COMPUTER: {
      idFromName(scope) {
        targets.push(scope)
        return { scope }
      },
      get({ scope }) {
        return {
          async shell(input) {
            calls.push({ scope, input })
            return reply(input)
          },
        }
      },
    },
  }
  const invoke = (person, body) => terminalFor(db, env, person, { room, actor: person, ...body })
  return { db, room, other, owner, member, targets, calls, invoke }
}

test('terminal routing rejects mismatched actors, foreign rooms, injected targets and malformed jobs before RPC', async (t) => {
  const { invoke, owner, member, other, targets, calls } = group(t)
  await assert.rejects(invoke(member, { ...run, actor: owner }), denied(409))
  await assert.rejects(invoke(member, { ...run, room: other }), denied(403))
  await assert.rejects(invoke(randomUUID(), status), denied(403))
  for (const field of ['name', 'target', 'scope', 'agent', 'person', 'session', 'viewerId', 'url', 'env'])
    await assert.rejects(invoke(owner, { ...run, [field]: 'client-supplied' }), denied(400))
  for (const request of [
    { op: 'connect' },
    { ...status, command: 'test' },
    { ...stop, command: '' },
    ...['', '  ', null, {}, 'a\0b', 'a'.repeat(4097)].map((command) => ({ op: 'run', command })),
  ])
    await assert.rejects(invoke(owner, request), denied(400))
  assert.equal(targets.length, 0)
  assert.equal(calls.length, 0)
})

test('one target per person and room, exact command forwarding, projected results and generic failures', async (t) => {
  const { db, invoke, owner, room, other, member, calls, targets } = group(t, async (input) =>
    input.op === 'stop'
      ? { active: false, ...internal, output: 'STALE_CANARY' }
      : input.op === 'status'
        ? { error: 'PRIVATE_ERROR_CANARY', ...internal }
        : { ...active, ...internal },
  )
  const exact = { op: 'run', command: '  echo fixture\n' }
  const result = await invoke(owner, exact)
  assert.deepEqual(result, active)
  assert.deepEqual(calls[0].input, exact)
  assert.equal(targets[0], privateScope(db, owner, room))
  assert.deepEqual(await invoke(owner, stop), { active: false })
  await invoke(member, run)
  await invoke(owner, { ...run, room: other })
  assert.equal(targets[0], targets[1])
  assert.equal(new Set(targets).size, 3)
  for (const token of [...targets, owner, member, room, other, db.require(owner, room).agent])
    assert.ok(!JSON.stringify(result).includes(token))
  await assert.rejects(invoke(member, status), (error) => {
    assert.equal(error.publicStatus, 503)
    assert.doesNotMatch(error.message, /CANARY/)
    return true
  })
})

test('losing membership while a command runs prevents the result from being returned', async (t) => {
  const pending = Promise.withResolvers()
  const { db, member, room, invoke } = group(t, () => pending.promise)
  const result = invoke(member, run)
  db.run('DELETE FROM roster WHERE room=? AND person=?', room, member)
  pending.resolve({ ...active, ...internal })
  await assert.rejects(result, denied(403))
})

function simulator(t) {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const env = { RALLY_FRONTEND_ORIGIN: 'https://fixture.example.test', RALLY_SHELL_KEY: randomUUID() }
  const records = new Map()
  const storage = {
    async get(key) {
      return structuredClone(records.get(key))
    },
    async put(key, value) {
      records.set(key, structuredClone(value))
    },
    async delete(key) {
      records.delete(key)
    },
  }
  const calls = []
  let respond = (job) =>
    Response.json(
      job.op === 'stop' ? { active: false } : { ...active, ...internal, expires: now + fiveMinutes },
    )
  function session() {
    return terminalSession(storage, env, async (url, options) => {
      calls.push({ url, options, job: JSON.parse(options.body) })
      return respond(calls.at(-1).job)
    })
  }
  function verify() {
    for (const { url, options, job } of calls) {
      assert.equal(url, env.RALLY_FRONTEND_ORIGIN + '/api/private-terminal')
      assert.equal(options.method, 'POST')
      assert.ok(options.signal instanceof AbortSignal)
      const headers = new Headers(options.headers)
      assert.equal(headers.get('content-type'), 'application/json')
      const expected = createHmac('sha256', env.RALLY_SHELL_KEY).update(options.body).digest()
      assert.ok(timingSafeEqual(Buffer.from(headers.get('x-rally-mac'), 'hex'), expected))
      assert.ok(!JSON.stringify({ url, options }).includes(env.RALLY_SHELL_KEY))
      assert.ok(Number.isSafeInteger(job.at))
      assert.match(job.nonce, /^[a-f0-9-]{36}$/)
    }
    assert.equal(new Set(calls.map((c) => c.job.nonce)).size, calls.length)
    assert.ok(!JSON.stringify([...records]).includes(env.RALLY_SHELL_KEY))
  }
  return {
    session,
    calls,
    records,
    verify,
    advance: (ms) => {
      now += ms
    },
    reply: (fn) => {
      respond = fn
    },
  }
}

test('sessions sign only internal requests, project away VM names and forget the reference after five minutes', async (t) => {
  const { session, calls, records, verify, advance } = simulator(t)
  const first = session()
  assert.deepEqual(await first(status), { active: false })
  assert.deepEqual(await first(stop), { active: false })
  assert.equal(calls.length, 0)
  const result = await first(run)
  assert.deepEqual(result, { ...active, expires: Date.now() + fiveMinutes })
  assert.equal(calls[0].job.name, undefined)
  assert.equal(calls[0].job.command, run.command)
  assert.equal(calls[0].job.at, Date.now())
  assert.deepEqual(records.get('terminal'), { name: internal.name, expires: result.expires })
  const restored = session()
  advance(fiveMinutes - 1)
  assert.deepEqual(await restored(status), { active: true, expires: result.expires })
  assert.equal(calls.length, 1)
  advance(1)
  assert.deepEqual(await restored(status), { active: false })
  assert.equal(records.size, 0)
  assert.equal(calls.length, 1)
  await restored(run)
  assert.equal(calls[1].job.name, undefined)
  verify()
})

test('stop uses the stored name, erases it on success and never reuses a stopped target', async (t) => {
  const { session, calls, records, verify } = simulator(t)
  const call = session()
  await call(run)
  await call(run)
  assert.equal(calls[1].job.name, internal.name)
  assert.deepEqual(await call(stop), { active: false })
  assert.equal(calls[2].job.name, internal.name)
  assert.equal(calls[2].job.op, 'stop')
  assert.equal(calls[2].job.command, undefined)
  assert.equal(records.size, 0)
  assert.deepEqual(await call(stop), { active: false })
  assert.equal(calls.length, 3)
  await call(run)
  assert.equal(calls[3].job.name, undefined)
  verify()
})

test('parallel calls fail closed without starting another VM and transport errors release the session', async (t) => {
  const { session, calls, reply, records, verify } = simulator(t)
  const call = session()
  const started = Promise.withResolvers(),
    pending = Promise.withResolvers()
  reply(() => {
    started.resolve()
    return pending.promise
  })
  const task = call(run)
  await started.promise
  assert.deepEqual(await Promise.all([call(run), call(stop), call(status)]), [
    { error: true },
    { error: true },
    { error: true },
  ])
  assert.equal(calls.length, 1)
  pending.reject(Error('TRANSPORT_CANARY'))
  assert.deepEqual(await task, { error: true })
  for (const invalid of [
    () => new Response('ERROR_CANARY', { status: 503 }),
    () => new Response('unreadable'),
    () => Response.json({ ...internal, ...active, output: null }),
    () => Response.json({ ...active, name: '' }),
    () => Response.json({ ...active, ...internal, expires: 'later' }),
  ]) {
    reply(invalid)
    assert.deepEqual(await call(run), { error: true })
    assert.equal(records.size, 0)
  }
  reply(() => Response.json({ ...active, ...internal, expires: Date.now() + fiveMinutes }))
  assert.equal((await call(run)).active, true)
  reply(() => new Response('', { status: 503 }))
  assert.deepEqual(await call(stop), { error: true })
  assert.equal((await call(status)).active, true)
  verify()
})

test('terminal job redemption survives replay across replicas, rejects invalid proof and stale times', (t) => {
  const { db } = group(t, async () => {})
  const key = randomUUID(),
    nonce = randomUUID(),
    at = Date.now()
  const proof = createHmac('sha256', key)
    .update('claim:' + nonce + ':' + at)
    .digest('hex')
  const headers = new Headers({ 'x-rally-claim': proof, 'x-rally-time': String(at), 'x-rally-nonce': nonce })
  assert.equal(claimTerminalJob(db, randomUUID(), headers), false)
  assert.equal(claimTerminalJob(db, key, headers, at + 20001), false)
  assert.equal(claimTerminalJob(db, key, headers, at), true)
  assert.equal(claimTerminalJob(db, key, headers, at + 1), false)
})
test('the broker cannot replace the original session or slide its deadline forward', async (t) => {
  const { session, advance, reply } = simulator(t)
  const call = session(),
    first = await call(run)
  advance(120000)
  assert.equal((await call(run)).expires, first.expires)
  reply(() => Response.json({ ...active, name: 'wrong', expires: Date.now() + fiveMinutes }))
  assert.deepEqual(await call(run), { error: true })
})

test('standalone exit stops only the authenticated member sandbox, embedded exit stays a shell command', async (t) => {
  const { invoke, owner, member, calls } = group(t, async (input) =>
    input.op === 'stop' ? { active: false } : active,
  )
  await invoke(owner, { op: 'run', command: 'exit' })
  await invoke(member, { op: 'run', command: 'echo exit' })
  assert.deepEqual(calls[0].input, { op: 'stop' })
  assert.equal(calls[1].input.op, 'run')
  assert.notEqual(calls[0].scope, calls[1].scope)
})
