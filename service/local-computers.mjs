import { launch } from 'puppeteer-core'
import { pinnedFetch, publicWebEnabled } from './browser-web.mjs'
import { viewerMessage } from './browser-public.mjs'
import { createComputer } from './computer.mjs'
import { check } from './ledger-core.mjs'

// Only the pinned Node transport can fetch a public document. Chrome stays offline.
export function localComputers(env) {
  const running = new Map()
  const publicWeb = publicWebEnabled(env)
  async function release(scope, entry) {
    if (running.get(scope) !== entry) return
    running.delete(scope)
    clearTimeout(entry.timer)
    await entry.driver.close()
  }
  async function handle(scope, input) {
    let entry = running.get(scope)
    const fresh = !entry
    if (!entry) {
      if (input.op === 'status' || input.op === 'stop') return { active: false, publicWeb }
      check(running.size < 6, 'The local browser is busy.', 429)
      entry = {
        driver: createComputer({
          fetchPublic: publicWeb ? pinnedFetch : undefined,
          launch: () =>
            launch({
              ...(env.RALLY_CHROME_PATH ? { executablePath: env.RALLY_CHROME_PATH } : { channel: 'chrome' }),
              headless: true,
              timeout: 12000,
              args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
              env: Object.fromEntries(
                ['HOME', 'TMPDIR', 'PATH', 'SYSTEMROOT', 'TEMP']
                  .filter((k) => process.env[k])
                  .map((k) => [k, process.env[k]]),
              ),
            }),
        }),
      }
      running.set(scope, entry)
    }
    try {
      const result = await entry.driver.handle(input)
      if (result.active) {
        clearTimeout(entry.timer)
        entry.timer = setTimeout(
          () => release(scope, entry),
          Math.max(1, result.expires - Date.now()),
        ).unref()
        result.provider = publicWeb ? 'Local Chrome' : 'Local Chrome · Sample only'
      } else if (input.op === 'stop') await release(scope, entry)
      return { ...result, publicWeb }
    } catch (error) {
      if (fresh && !entry.timer) await release(scope, entry)
      check(false, viewerMessage(error), 400)
    }
  }
  return { handle, close: () => Promise.all([...running].map(([scope, entry]) => release(scope, entry))) }
}
