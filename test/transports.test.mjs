import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { Ledger } from '../service/ledger.mjs'
import { workspace } from '../service/rooms.mjs'
import { createChannels } from '../service/channels.mjs'
import { MENU_URL } from '../service/browser.mjs'

const chrome = [
  process.env.RALLY_CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path))

async function eventually(predicate) {
  const end = Date.now() + 20000
  while (!predicate()) {
    assert.ok(Date.now() < end, 'Timed out waiting for the Discord dispatch queue')
    await sleep(10)
  }
}

// Only replace remote transports. Account creation, pairing, privacy, storage,
// history import, planning and replies use the same path as the service.
async function roomFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-transports-'))
  const telegramReplies = [],
    discordReplies = [],
    prompts = [],
    errors = []
  const env = {
    TELEGRAM_BOT_TOKEN: 'synthetic',
    TELEGRAM_WEBHOOK_SECRET: 'test-secret',
    DISCORD_BOT_TOKEN: 'synthetic',
    RALLY_CHROME_PATH: chrome,
    RALLY_DEMO: '1',
    OPENAI_API_KEY: 'synthetic',
  }
  const epoch = Math.floor(Date.now() / 1000) - 3600
  let db, app, channels, gateway
  const post = (id, content) => ({
    channel_id: '44',
    guild_id: '33',
    author: { id: '7', username: 'River' },
    timestamp: new Date((epoch + id) * 1000).toISOString(),
    id: String(id),
    content,
    mentions: content.includes('<@52>') ? [{ id: '52' }] : [],
  })
  class Gateway {
    constructor() {
      gateway = this
    }
    close() {}
    dispatch(t, d) {
      this.onmessage({ data: JSON.stringify({ op: 0, t, d }) })
    }
  }
  async function remote(url, options) {
    const body = options.body && JSON.parse(options.body)
    if (url.endsWith('/getMe'))
      return Response.json({ ok: true, result: { id: 12, username: 'TestRallyBot' } })
    if (url.endsWith('/getChatMember'))
      return Response.json({ ok: true, result: { status: 'creator', user: { id: 8 } } })
    if (url.endsWith('/sendMessage')) {
      telegramReplies.push(body)
      return Response.json({ ok: true, result: {} })
    }
    if (url.endsWith('/guilds/33')) return Response.json({ owner_id: '7', name: 'Team' })
    if (url.includes('/channels/44/messages?before=10&'))
      return Response.json([
        post(9, '<@52> decision: this old command must stay silent'),
        post(8, '€20 max per person. I have to leave by 20:00.'),
      ])
    if (url.endsWith('/channels/44/messages')) {
      discordReplies.push(body)
      return Response.json({})
    }
    errors.push('Unexpected request')
    throw new Error('No external network in integration tests')
  }
  function open() {
    db = new Ledger(directory)
    app = workspace(db, env, async (_url, req) => {
      prompts.push(JSON.parse(req.body).messages.at(-1).content)
      return Response.json({ choices: [{ message: { content: '[]' } }] })
    })
    channels = createChannels(app.bridge, env, {
      fetch: remote,
      WebSocket: Gateway,
      warn: (msg) => errors.push(msg),
    })
    channels.start()
    gateway.dispatch('READY', { user: { id: '52' } })
  }
  async function close() {
    channels.stop()
    await app.close()
    db.close()
  }
  t.after(async () => {
    await close()
    rmSync(directory, { recursive: true, force: true })
    assert.deepEqual(errors, [])
  })
  open()
  const register = async (name) =>
    db.who(
      await db.authenticate(
        {
          name,
          email: name + '@example.test',
          password: 'synthetic-only',
        },
        true,
      ),
    )
  const owner = await register('Nico'),
    guest = await register('Sora')
  const room = db.create(owner.id, 'Studio')
  db.join(guest.id, db.code(owner.id, room, 'member'))
  const view = (person = owner) => app.state(person, room).room
  const discord = (id, text) => gateway.dispatch('MESSAGE_CREATE', post(id, text))
  async function telegram(id, text, entities = []) {
    const message = {
      text,
      entities,
      message_id: id,
      date: epoch + id,
      chat: { id: -100888, title: 'Weekend', type: 'supergroup' },
      from: { id: 8, first_name: 'Jules' },
    }
    const req = Readable.from([Buffer.from(JSON.stringify({ message }))])
    req.headers = { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET }
    req.method = 'POST'
    let status
    await channels.hook('telegram', req, {
      writeHead(code) {
        status = code
      },
      end() {},
    })
    assert.equal(status, 200)
  }
  const tagged = (id, text) =>
    telegram(id, '@TestRallyBot ' + text, [{ type: 'mention', offset: 0, length: '@TestRallyBot'.length }])
  await telegram(10, '/pair ' + db.code(owner.id, room, 'telegram'))
  discord(10, '/pair ' + db.code(owner.id, room, 'discord'))
  await eventually(() => view().messages.length === 2)
  assert.equal(view().channels.length, 2)
  assert.ok(view().messages.every((m) => m.history && !m.bot))
  assert.deepEqual(view().decisions, [])
  assert.deepEqual(discordReplies, [])
  return {
    telegram,
    discord,
    tagged,
    view,
    owner,
    guest,
    telegramReplies,
    discordReplies,
    prompts,
    async restart() {
      await close()
      open()
    },
    sendPrivate: (me, text, nonce) => app.send(me, room, { text, nonce, private: true }),
    approve: (me, id) => db.vote(me.id, room, id, true),
  }
}

test('Two real channel bindings retain links, ignore untagged text and deduplicate replies after restart', async (t) => {
  const f = await roomFixture(t)
  await f.telegram(11, 'An untagged @Rally is just text')
  f.discord(11, 'A link https://example.test/agenda')
  await eventually(() => f.view().messages.length === 4)
  assert.equal(f.view().messages.filter((m) => m.bot).length, 0)
  assert.equal(f.telegramReplies.length + f.discordReplies.length, 0)
  await f.tagged(12, 'decision: ship Friday')
  f.discord(12, '<@52> task: test the projector')
  await eventually(() => f.discordReplies.length === 1)
  assert.equal(f.telegramReplies.length, 1)
  const before = f.view()
  assert.equal(before.decisions[0].source.url, 'https://t.me/c/888/12')
  assert.equal(before.tasks[0].source.url, 'https://discord.com/channels/33/44/12')
  assert.equal(before.messages.filter((m) => m.bot).length, 2)
  await f.restart()
  await f.tagged(12, 'decision: ship Friday')
  f.discord(12, '<@52> task: test the projector')
  // An ordered request after the duplicate ensures the Gateway queue drained.
  f.discord(13, '<@52> decisions')
  await eventually(() => f.discordReplies.length === 2)
  assert.match(f.discordReplies.at(-1).content, /ship Friday.*https:\/\/t.me\/c\/888\/12/)
  assert.equal(f.telegramReplies.length, 1)
  assert.deepEqual(f.view().tasks, before.tasks)
  assert.deepEqual(f.view().decisions, before.decisions)
  assert.equal(f.view().messages.length, before.messages.length + 2)
})

test(
  'Paired chats share a verified dinner plan. Private limits survive restart, replan and conflict without attribution',
  { skip: !chrome && 'Chrome unavailable' },
  async (t) => {
    const f = await roomFixture(t)
    await f.telegram(11, 'Menu', [{ type: 'text_link', offset: 0, length: 4, url: MENU_URL }])
    await f.telegram(12, 'I can arrive at 18:00.')
    await f.sendPrivate(f.guest, 'My budget is €17. Don’t tell anyone about my train ticket.', 'budget')
    await f.sendPrivate(f.owner, 'I am unavailable before 18:30. Keep my cello rehearsal private.', 'time')
    assert.equal(f.telegramReplies.length + f.discordReplies.length, 0)
    assert.doesNotMatch(JSON.stringify(f.view().private), /train ticket|€17/)
    assert.doesNotMatch(JSON.stringify(f.view(f.guest).private), /cello rehearsal/)
    await f.restart()
    await f.tagged(13, 'plan dinner')
    const first = f.view().plan
    assert.deepEqual([first.status, first.price, first.start, first.end], ['pending', 15, '18:30', '19:30'])
    assert.equal(first.budget, 20)
    assert.deepEqual(f.view(f.guest).plan.sources, first.sources)
    const sourceLinks = first.sources.map((m) => m.url)
    for (const url of [
      'https://t.me/c/888/11',
      'https://t.me/c/888/12',
      'https://discord.com/channels/33/44/8',
    ]) {
      assert.ok(sourceLinks.includes(url))
      assert.ok(f.telegramReplies[0].text.includes(url))
    }
    assert.equal(f.discordReplies.length, 0)
    f.approve(f.owner, first.id)
    f.approve(f.guest, first.id)
    assert.equal(f.view().plan.status, 'approved')

    await f.sendPrivate(f.guest, 'My new budget is €19. Keep this private.', 'raised')
    assert.equal(f.view().plan.status, 'stale')
    f.discord(14, 'I can arrive at 19:00.')
    f.discord(15, '<@52> replan')
    await eventually(() => f.discordReplies.length === 1)
    const second = f.view().plan
    assert.notEqual(second.id, first.id)
    assert.deepEqual(
      [second.status, second.price, second.start, second.previous],
      ['pending', 18, '19:00', '18:30'],
    )
    assert.deepEqual(second.votes, [])
    assert.throws(() => f.approve(f.owner, first.id))
    assert.match(f.discordReplies[0].content, /19:00/)
    assert.equal(f.telegramReplies.length, 1)

    await f.sendPrivate(f.guest, 'My budget is €16. Never share my train ticket.', 'reduced')
    await f.tagged(16, 'replan')
    const conflict = f.view().plan
    assert.equal(conflict.status, 'conflict')
    assert.equal(conflict.start, undefined)
    assert.equal(f.telegramReplies.length, 2)
    assert.equal(f.discordReplies.length, 1)
    assert.ok(f.prompts.length > 0)
    const shared = JSON.stringify([
      f.view().messages,
      first,
      second,
      conflict,
      f.telegramReplies,
      f.discordReplies,
      f.prompts,
    ])
    assert.doesNotMatch(shared, /€(?:16|17|19)\b|train ticket|cello rehearsal|don't tell|never share/i)
    // Approval rosters identify voters. The rationale, external replies and
    // extraction inputs must never identify the person behind a constraint.
    const explanations = JSON.stringify([
      first.reason,
      second.reason,
      conflict.reason,
      f.telegramReplies,
      f.discordReplies,
      f.prompts,
    ])
    assert.doesNotMatch(explanations, /Sora|Nico|private (?:limit|budget|constraint)/i)
  },
)
