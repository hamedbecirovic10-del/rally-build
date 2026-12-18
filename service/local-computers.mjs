import { launch } from 'puppeteer-core'
import { createComputer } from './computer.mjs'
import { check } from './ledger-core.mjs'

// The development server deliberately has no public fetch capability. Never
// let an input URL navigate a local browser on the developer's network.
export function localComputers(env) {
  const running = new Map()
  async function release(scope, entry) {
    if (running.get(scope) !== entry) return
    running.delete(scope)
    clearTimeout(entry.timer)
    await entry.driver.close()
  }
  async function handle(scope, input) {
    let entry = running.get(scope)
    if (!entry) {
      if (input.op === 'status' || input.op === 'stop') return { active: false }
      check(running.size < 6, 'The local browser is busy.', 429)
      entry = {
        driver: createComputer({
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
        result.provider = 'Local Chrome · Sample only'
      } else if (input.op === 'stop') await release(scope, entry)
      return result
    } catch {
      if (!entry.timer && input.op !== 'status') await release(scope, entry)
      check(false, 'Unable to display this page. The local browser supports the sample menu only.', 400)
    }
  }
  return { handle, close: () => Promise.all([...running].map(([scope, entry]) => release(scope, entry))) }
}
