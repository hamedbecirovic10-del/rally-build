import { terminalSession, claimTerminalJob } from './terminal.mjs'
import { outbound } from './transport.mjs'
import { webhooks } from './webhooks.mjs'
import { hostedDiscord } from './discord.mjs'
import { DurableObject } from 'cloudflare:workers'
import { createWorkspace } from '../service/workspace.mjs'
import { viewerMessage } from '../service/browser-public.mjs'
import { createComputer } from '../service/computer.mjs'
import { check } from '../service/ledger-core.mjs'
import { MENU_HTML } from '../service/menu.mjs'
import { CloudLedger } from './ledger.mjs'
import { cloudBrowser, launchBrowser, edgeReader } from './browser.mjs'
import { hostedApi, failure } from './http.mjs'

// This object has no public fetch endpoint. Only the authenticated state
// object calls its RPC method. No screenshot is persisted to storage.
export class PrivateComputer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.terminal = terminalSession(ctx.storage, env)
    this.fetchPublic = edgeReader(env)
    this.driver = createComputer({
      launch: () => launchBrowser(env.BROWSER),
      fetchPublic: this.fetchPublic,
    })
  }
  async shell(input) {
    return this.terminal(input)
  }
  async view(input) {
    try {
      const result = await this.driver.handle(input)
      if (result.active && input.op !== 'status') await this.ctx.storage.setAlarm(result.expires)
      if (input.op === 'stop') await this.ctx.storage.deleteAlarm()
      return { ...result, publicWeb: !!this.fetchPublic }
    } catch (error) {
      return { error: viewerMessage(error) }
    }
  }
  async alarm() {
    const result = await this.driver.handle({ op: 'status' })
    if (result.active) await this.ctx.storage.setAlarm(result.expires)
  }
}

export class RallyState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    const db = new CloudLedger(ctx.storage, env.RALLY_DATA_KEY)
    async function computer(scope, input) {
      const target = env.COMPUTER.get(env.COMPUTER.idFromName(scope))
      const result = await target.view(input)
      check(!result.error, result.error, 400)
      return result
    }
    const rooms = createWorkspace(cloudBrowser(db, computer), db, env, outbound, outbound)
    this.calls = rooms.calls
    this.claimJob = (headers) => claimTerminalJob(db, env.RALLY_SHELL_KEY, headers)
    this.hook = webhooks(rooms.bridge, env, { fetch: outbound })
    this.discord = hostedDiscord(ctx, rooms.bridge, env, { fetch: outbound })
    this.api = hostedApi({ db, rooms, computer, env })
  }
  async alarm() {
    await this.discord?.alarm()
  }
  fetch(request) {
    this.discord?.start()
    if (new URL(request.url).pathname === '/call') {
      try {
        check(
          request.headers.get('Origin') === this.env.RALLY_FRONTEND_ORIGIN &&
            request.headers.get('Upgrade')?.toLowerCase() === 'websocket',
        )
        const grant = this.calls.redeem(request.headers.get('Sec-WebSocket-Protocol'))
        const [client, server] = Object.values(new WebSocketPair())
        server.binaryType = 'arraybuffer'
        server.accept()
        this.calls.attach(server, grant)
        return new Response(null, {
          status: 101,
          webSocket: client,
          headers: { 'Sec-WebSocket-Protocol': 'rally-v1' },
        })
      } catch (error) {
        return failure(error)
      }
    }
    if (new URL(request.url).pathname === '/redeem-terminal') {
      const allowed = request.method === 'POST' && this.claimJob(request.headers)
      return new Response(null, { status: allowed ? 204 : 403, headers: { 'cache-control': 'no-store' } })
    }
    const hook = /^\/hooks\/(telegram|whatsapp|linq)$/.exec(new URL(request.url).pathname)
    return hook ? this.hook(hook[1], request) : this.api(request)
  }
}

export default {
  async fetch(request, env) {
    try {
      const { pathname, origin } = new URL(request.url)
      check(origin === env.RALLY_PUBLIC_ORIGIN, 'Unknown host.')
      if (
        pathname === '/call' ||
        pathname === '/redeem-terminal' ||
        pathname.startsWith('/api/') ||
        pathname.startsWith('/hooks/')
      ) {
        const state = env.STATE.get(env.STATE.idFromName('workspace-v1'))
        return await state.fetch(request)
      }
      if (pathname === '/sample')
        return new Response(MENU_HTML, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'Content-Security-Policy': "frame-ancestors 'none'; sandbox",
          },
        })
      return new Response('Not found.', { status: 404 })
    } catch (error) {
      return failure(error)
    }
  },
}
