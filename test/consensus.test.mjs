import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { Ledger } from '../service/ledger.mjs'
import { createConsensus } from '../service/consensus.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rally-consensus-'))
  let db = new Ledger(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    db,
    ...createConsensus(db),
    restart() {
      db.close()
      db = new Ledger(dir)
      return { db, ...createConsensus(db) }
    },
  }
}
function begin(
  { db, start, view },
  room,
  text = '@Rally choose Weekend activity: Day trip | Workshop | Movie',
) {
  const post = db.write(room, '', { author: 'Alex', actor: 'a', text })
  assert.match(start('a', room, post, text.slice(7)), /Vote privately/)
  return view('a', room)
}

test('encrypted preferences stay out of chat and activity, survive restart, and disclose only a unanimous favorite', (t) => {
  const env = fixture(t)
  const { db, vote, view } = env
  const room = db.create('a', 'Crew')
  db.join('b', db.code('a', room, 'member'))
  db.join('c', db.code('a', room, 'member'))
  const card = begin(env, room)
  const { id } = card
  assert.deepEqual(card.options, ['Day trip', 'Workshop', 'Movie'])
  assert.equal(card.question, 'Weekend activity')
  assert.equal(card.source.id, db.stream('a', room)[0].id)
  const initial = JSON.stringify(db.stream('a', room))
  const ballot = { id, acceptable: [1, 2], favorite: 2 }
  vote('a', room, { id, acceptable: [] })
  vote('a', room, ballot)
  vote('a', room, ballot)
  assert.deepEqual(view('b', room), { ...card, count: 1 })
  vote('b', room, { id, acceptable: [0, 1, 2], favorite: 1 })
  assert.deepEqual(view('c', room), { ...card, count: 2 })
  assert.equal(db.one('SELECT count(*) AS n FROM consensus_preferences').n, 2)
  const saved = db.rows('SELECT data FROM consensus_preferences')
  assert.notEqual(saved[0].data, saved[1].data)
  assert.equal(saved[0].data.length, saved[1].data.length)
  assert.doesNotMatch(JSON.stringify(saved), /acceptable|favorite|Workshop/)
  const after = env.restart()
  assert.deepEqual(after.view('a', room).mine, { acceptable: [1, 2], favorite: 2 })
  assert.deepEqual(after.vote('c', room, ballot), {
    ...card,
    count: 3,
    status: 'matched',
    winner: 2,
    mine: { acceptable: [1, 2], favorite: 2 },
  })
  assert.equal(after.view('b', room).mine.favorite, 1)
  assert.throws(() => after.vote('a', room, { id, acceptable: [] }), { publicStatus: 409 })
  assert.equal(JSON.stringify(after.db.stream('a', room)), initial)
  assert.deepEqual(after.db.stream('a', room, true), [])
  for (const name of ['logbook', 'ballots', 'artifacts'])
    assert.deepEqual(after.db.rows('SELECT * FROM ' + name), [])
})

test('changing members or replacing a question invalidates ballots. Only the owner can close', (t) => {
  const env = fixture(t)
  const { db, vote, view } = env
  const room = db.create('a', 'Crew')
  const other = db.create('b', 'Other')
  db.join('b', db.code('a', room, 'member'))
  const first = begin(env, room)
  vote('b', room, { id: first.id, acceptable: [1] })
  assert.throws(() => view('c', room), { publicStatus: 403 })
  assert.throws(() => vote('c', room, { id: first.id, acceptable: [2] }), { publicStatus: 403 })
  assert.throws(() => vote('b', other, { id: first.id, acceptable: [2] }), { publicStatus: 409 })
  db.join('c', db.code('a', room, 'member'))
  assert.deepEqual(view('c', room), { ...first, status: 'stale', total: 3 })
  assert.throws(() => vote('a', room, { id: first.id, acceptable: [0] }), { publicStatus: 409 })
  const next = begin(env, room)
  assert.notEqual(next.id, first.id)
  assert.equal(view('b', room).mine, null)
  assert.throws(() => vote('a', room, { id: first.id, acceptable: [0] }), { publicStatus: 409 })
  vote('a', room, { id: next.id, acceptable: [0, 1, 2] })
  vote('b', room, { id: next.id, acceptable: [] })
  assert.deepEqual(view('c', room), { ...next, count: 2 })
  vote('c', room, { id: next.id, acceptable: [0, 1, 2] })
  assert.equal(view('a', room).winner, null)
  assert.equal(view('a', room).status, 'conflict')
  assert.throws(() => vote('b', room, { id: next.id, close: true }), { publicStatus: 403 })
  assert.equal(vote('a', room, { id: next.id, close: true }), null)
  assert.equal(view('a', room), null)
  assert.deepEqual(db.rows('SELECT * FROM consensus_preferences'), [])
})

test('only explicit public commands start rounds. Invalid ballots and swapped ciphertext fail closed', (t) => {
  const env = fixture(t)
  const { db, vote, view, start } = env
  const room = db.create('a', 'Crew')
  const text = '@Rally choose: Art | Music'
  const post = db.write(room, '', { actor: 'a', text })
  assert.equal(start('a', room, post, 'choose a place to eat'), undefined)
  assert.match(start('a', room, post, text), /Invite/)
  db.join('b', db.code('a', room, 'member'))
  const priv = db.write(room, 'a', { actor: 'a', text })
  assert.throws(() => start('a', room, priv, text), { publicStatus: 403 })
  const external = db.write(room, '', { actor: 'external', text })
  assert.match(start('a', room, external, text), /signed-in/)
  for (const bad of ['A', '| B', 'A | a', 'A || B', 'A | Ａ']) {
    const input = '@Rally choose: ' + bad
    assert.match(start('a', room, db.write(room, '', { actor: 'a', text: input }), input), /Try/)
    assert.equal(view('a', room), null)
  }
  const { id } = begin(env, room, text)
  for (const body of [
    { acceptable: ['1'] },
    { acceptable: [-1] },
    { acceptable: [0, 0] },
    { acceptable: [2] },
    { acceptable: [0], favorite: 1 },
    { acceptable: [], favorite: 0 },
  ]) {
    assert.throws(() => vote('a', room, { id, ...body }), { publicStatus: 400 })
  }
  assert.equal(view('b', room).count, 0)
  vote('a', room, { id, acceptable: [1] })
  db.run("UPDATE consensus_preferences SET person='b' WHERE person='a'")
  assert.throws(() => view('b', room))
  assert.throws(() => vote('a', room, { id, acceptable: [1] }))
  assert.equal(view('a', room).count, 1)
})

test('hosted SQLite persists private consensus and resolves ties in option order', async (t) => {
  const script = `
    import { DurableObject } from 'cloudflare:workers'
    import { CloudLedger } from './cloud/ledger.mjs'
    import { createConsensus } from './service/consensus.mjs'
    export class Fixture extends DurableObject {
      async fetch() {
        const db = new CloudLedger(this.ctx.storage,'aa'.repeat(32))
        const room = db.create('a','Team')
        db.join('b',db.code('a',room,'member'))
        const {start,view,vote} = createConsensus(db)
        const text='@Rally choose: Fix bugs | Ship docs'
        const source=db.write(room,'',{actor:'a',text})
        start('a',room,source,text)
        const {id}=view('a',room)
        vote('a',room,{id,acceptable:[0,1],favorite:0})
        vote('b',room,{id,acceptable:[0,1],favorite:1})
        return Response.json(createConsensus(db).view('a',room))
      }
    }
    export default {fetch(request,env){return env.DB.getByName('fixture').fetch(request)}}
  `
  const modules = [
    { type: 'ESModule', path: 'stub.mjs', contents: script },
    ...[
      'cloud/ledger.mjs',
      'service/ledger-core.mjs',
      'service/consensus.mjs',
      'service/common-choice.mjs',
    ].map((path) => ({
      type: 'ESModule',
      path,
      contents: readFileSync(new URL('../' + path, import.meta.url), 'utf8'),
    })),
  ]
  const runtime = new Miniflare(
    await convertV4MiniflareOptions({
      workers: [
        {
          name: 'fixture',
          modules,
          compatibilityFlags: ['nodejs_compat'],
          compatibilityDate: '2026-06-01',
          durableObjects: { DB: { className: 'Fixture', useSQLite: true } },
        },
      ],
    }),
  )
  t.after(() => runtime.dispose())
  const response = await runtime.dispatchFetch('http://rally.test/')
  const result = await response.json()
  assert.equal(result.status, 'matched')
  assert.equal(result.winner, 0)
  assert.deepEqual(result.mine, { acceptable: [0, 1], favorite: 0 })
})

test('workspace keeps ballots out of model context and shares just the finished choice', async (t) => {
  const { createWorkspace } = await import('../service/workspace.mjs')
  const { db } = fixture(t)
  const prompts = []
  const app = createWorkspace(
    () => ({ close() {} }),
    db,
    { OPENAI_API_KEY: 'fixture' },
    async (_url, params) => {
      prompts.push(JSON.parse(JSON.parse(params.body).messages.at(-1).content))
      return Response.json({ choices: [{ message: { content: 'Generated reply' } }] })
    },
  )
  t.after(() => app.close())
  const room = db.create('a', 'Crew')
  db.join('b', db.code('a', room, 'member'))
  const me = { id: 'a', name: 'Alex' }
  const send = (text) => app.send(me, room, { text, private: false, nonce: text })
  await send('@Rally choose Demo: Pitch | Video | Both')
  assert.equal(prompts.length, 0)
  const { id } = app.state(me, room).room.consensus
  app.consensus.vote('a', room, { id, acceptable: [1, 2], favorite: 2 })
  assert.equal(app.state({ id: 'b', name: 'Sam' }, room).room.consensus.mine, null)
  await send('@Rally outline the current project')
  assert.deepEqual(prompts[0].groupChoice, { question: 'Demo', status: 'open' })
  app.consensus.vote('b', room, { id, acceptable: [0, 1] })
  await send('@Rally outline the project again')
  assert.deepEqual(prompts[1].groupChoice, { question: 'Demo', status: 'matched', result: 'Video' })
  db.join('c', db.code('a', room, 'member'))
  await send('@Rally catch me up')
  assert.deepEqual(prompts.at(-1).groupChoice, { question: 'Demo', status: 'stale' })
  await send('@Rally choose Format: Pitch | Video')
  const next = app.state(me, room).room.consensus
  for (const [member, option] of [
    ['a', 0],
    ['b', 1],
    ['c', 1],
  ]) {
    app.consensus.vote(member, room, { id: next.id, acceptable: [option] })
  }
  await send('@Rally brief me')
  assert.deepEqual(prompts.at(-1).groupChoice, { question: 'Format', status: 'conflict' })
  assert.doesNotMatch(JSON.stringify(prompts), /"(?:acceptable|favorite|roster|winner|ballots)":/)
})
