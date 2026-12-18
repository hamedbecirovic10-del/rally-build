import { existsSync, mkdirSync, renameSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { application } from './http.mjs'

process.umask(0o077)
const root = fileURLToPath(new URL('../', import.meta.url))
const directory = join(root, '.rally-data')
const lock = join(directory, 'running')
const stop = join(directory, 'request-stop')
const previewHost = process.env.CODEX_PREVIEW_HOST
const port = Number(process.env.RALLY_PORT || (previewHost && process.env.PORT) || 8787)
const command = process.argv[2]
if (existsSync(lock)) {
  const { pid, instance } = JSON.parse(readFileSync(lock, 'utf8'))
  try {
    process.kill(pid, 0)
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
    rmSync(lock)
  }
  if (existsSync(lock)) {
    if (command !== 'stop') throw Error('Rally is running. Use npm run stop first.')
    writeFileSync(stop, instance)
    for (let i = 0; i < 200 && existsSync(lock); i++) await delay(100)
    if (existsSync(lock)) throw Error('Shutdown is still pending.')
  }
}
if (command === 'stop') {
  console.log('Rally stopped.')
  process.exit(0)
}
if (command === 'reset') {
  if (existsSync(directory)) {
    const backup = join(root, '.rally-backup-' + Date.now())
    renameSync(directory, backup)
    console.log('Previous rooms and accounts archived at', backup)
  }
  process.exit(0)
}
if (!existsSync(join(root, 'dist', 'index.html'))) throw Error('Please run npm run build first.')
mkdirSync(directory, { recursive: true })
const instance = randomUUID()
writeFileSync(lock, JSON.stringify({ pid: process.pid, instance }), { flag: 'wx' })
process.on('exit', () => {
  if (existsSync(lock) && JSON.parse(readFileSync(lock)).instance === instance) rmSync(lock)
})
const env = previewHost ? { ...process.env, RALLY_PUBLIC_ORIGIN: 'https://' + previewHost } : process.env
const app = application({ directory, env })
const url = await app.listen(port, previewHost ? '0.0.0.0' : '127.0.0.1')
console.log('Rally is listening at ' + url)
let closing = false
const shutdown = async () => {
  if (closing) return
  closing = true
  await app.close()
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown)
setInterval(() => {
  if (existsSync(stop) && readFileSync(stop, 'utf8') === instance) void shutdown()
}, 300).unref()
