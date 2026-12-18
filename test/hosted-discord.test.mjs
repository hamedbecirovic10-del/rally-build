import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { hostedDiscord } from '../cloud/discord.mjs'

test('one hosted socket survives repeated requests, watchdogs, lost closes and cold starts', async (t) => {
  const alarms = [],
    sockets = [],
    warnings = []
  const ctx = {
    storage: {
      async setAlarm(time) {
        alarms.push(time)
      },
    },
    waitUntil() {},
  }
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  class Socket {
    readyState = 1
    constructor(url) {
      this.url = url
      sockets.push(this)
    }
    close(code) {
      this.readyState = 3
      this.onclose({ code })
    }
    send(data) {
      this.frame = JSON.parse(data)
    }
    emit(frame) {
      this.onmessage({ data: JSON.stringify(frame) })
    }
  }
  const opts = { WebSocket: Socket, warn: (msg) => warnings.push(msg) }
  const env = { TELEGRAM_BOT_TOKEN: 'fixture' }
  assert.equal(hostedDiscord(ctx, {}, env, opts), undefined)
  assert.equal(alarms.length, 0)
  env.DISCORD_BOT_TOKEN = 'fixture'
  const first = hostedDiscord(ctx, {}, env, opts)
  t.after(() => first.stop())
  first.start()
  first.start()
  await first.alarm()
  assert.equal(sockets.length, 1)
  assert.equal(alarms.length, 2)
  assert.equal(alarms[0], now + 120000)
  const hello = { op: 10, d: { heartbeat_interval: 45000 } }
  sockets[0].emit(hello)
  assert.equal(sockets[0].frame.op, 2)
  sockets[0].emit({
    op: 0,
    s: 9,
    t: 'READY',
    d: { user: { id: '86' }, session_id: 'fixture', resume_gateway_url: 'wss://sample.discord.gg' },
  })
  now += 90000
  sockets[0].emit({ op: 11 })
  now += 30000
  await first.alarm()
  assert.equal(sockets.length, 1)
  now += 120000
  await first.alarm()
  assert.equal(sockets.length, 2)
  assert.equal(sockets[0].readyState, 3)
  sockets[0].emit({ op: 0, s: 12, t: 'RESUMED' })
  sockets[1].emit(hello)
  assert.match(sockets[1].url, /^wss:\/\/sample\.discord\.gg\//)
  assert.equal(sockets[1].frame.op, 6)
  assert.equal(sockets[1].frame.d.seq, 9)
  first.stop()
  const restarted = hostedDiscord(ctx, {}, env, opts)
  t.after(() => restarted.stop())
  await restarted.alarm()
  restarted.start()
  assert.equal(sockets.length, 3)
  sockets[2].close(4014)
  const count = alarms.length
  await restarted.alarm()
  restarted.start()
  assert.equal(alarms.length, count)
  assert.equal(sockets.length, 3)
  assert.equal(warnings.length, 1)
  assert.doesNotMatch(warnings[0], /fixture/)
})

test('workerd singleton with Discord enabled routes only paired guild posts and never polls Telegram', async (t) => {
  const script = `
    import { DurableObject } from 'cloudflare:workers'
    import { hostedDiscord } from './cloud/discord.mjs'
    export class Fixture extends DurableObject {
      async alarm() {}
      async fetch() {
        let sockets=0, events=[], requests=[], ready
        const seen = new Promise((resolve) => ready=resolve)
        const bridge = {
          lookup: (platform,id) => platform==='discord' && id==='12' && 'room',
          receive: (data) => {events.push(data.text);ready();return 'private-safe answer'}
        }
        const transport = {
          fetch: async (url)=>{requests.push(url);return Response.json({})},
          WebSocket: class {
            constructor() {
              sockets++
              const pair = new WebSocketPair()
              pair[0].accept()
              pair[1].accept()
              pair[1].addEventListener('message', ({data})=>{
                if(JSON.parse(data).op!==2) return
                const send=(t,d)=>pair[1].send(JSON.stringify({op:0,t,d}))
                send('READY',{user:{id:'19'},session_id:'local'})
                const m={channel_id:'12',id:'1',author:{id:'5',username:'Sam'},content:'Hello'}
                send('MESSAGE_CREATE',m)
                send('MESSAGE_CREATE',{...m,guild_id:'16',channel_id:'27'})
                send('MESSAGE_CREATE',{...m,guild_id:'16'})
              })
              pair[1].send(JSON.stringify({op:10,d:{heartbeat_interval:45000}}))
              return pair[0]
            }
          }
        }
        const d=hostedDiscord(this.ctx,bridge,{DISCORD_BOT_TOKEN:'test',TELEGRAM_BOT_TOKEN:'test'},transport)
        d.start()
        d.start()
        await Promise.race([seen,new Promise(resolve=>setTimeout(resolve,1500))])
        const alarm=await this.ctx.storage.getAlarm()
        d.stop()
        return Response.json({events,sockets,requests,scheduled:alarm>Date.now()})
      }
    }
    export default {fetch(request,env){return env.DB.getByName('fixture').fetch(request)}}
  `
  const modules = [
    { type: 'ESModule', path: 'stub.mjs', contents: script },
    ...['cloud/discord.mjs', 'service/channels.mjs', 'service/channels-discord.mjs', 'service/linq.mjs'].map(
      (path) => ({
        type: 'ESModule',
        path,
        contents: readFileSync(new URL('../' + path, import.meta.url), 'utf8'),
      }),
    ),
  ]
  const runtime = new Miniflare(
    await convertV4MiniflareOptions({
      workers: [
        {
          name: 'fixture',
          modules,
          compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
          compatibilityDate: '2026-06-01',
          durableObjects: { DB: { className: 'Fixture', useSQLite: true } },
        },
      ],
    }),
  )
  t.after(() => runtime.dispose())
  const response = await runtime.dispatchFetch('http://rally.test/')
  assert.deepEqual(await response.json(), { events: ['Hello'], sockets: 1, requests: [], scheduled: true })
})
