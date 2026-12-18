// Scan reachable objects (including old commits and binary blobs), the index,
// working tree and public build. Report identifiers only, never matched text.
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { once } from 'node:events'
const secrets = new Set()
for (const name of readdirSync('.').filter((n) => n.startsWith('.env') && n !== '.env.example')) {
  if (!statSync(name).isFile()) continue
  for (const [k, v] of Object.entries(parseEnv(readFileSync(name, 'utf8'))))
    if (/KEY|TOKEN|PASSWORD|SECRET/.test(k) && v.length >= 12) secrets.add(v)
}
const patterns =
  /\b(?:sk-(?:ant-|proj-)?[a-zA-Z0-9_-]{26,}|cfut_[\w-]{25,}|mzd?_[\w-]{25,}|ak_[\w-]{18,}|gh[pours]_[\w]{24,}|github_pat_\w{28,}|AKIA[A-Z\d]{16}|\d{7,14}:[A-Za-z0-9_-]{32,})|-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----/i
let hits = 0,
  count = 0,
  objects = 0
function inspect(data, id) {
  count++
  if (patterns.test(data.toString('latin1')) || [...secrets].some((s) => data.includes(s))) {
    console.error('Potential secret in', id)
    hits++
  }
}
function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
}
const files = git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)
if (existsSync('dist')) files.push(...readdirSync('dist', { recursive: true }).map((f) => 'dist/' + f))
for (const file of files) if (existsSync(file) && statSync(file).isFile()) inspect(readFileSync(file), file)
const ids = new Set(git('rev-list', '--objects', '--all', '--no-object-names').trim().split('\n'))
for (const line of git('ls-files', '-s').trim().split('\n')) ids.add(line.split(' ')[1])
const p = spawn('git', ['cat-file', '--batch'])
const done = once(p, 'exit')
p.stdin.end([...ids].join('\n') + '\n')
let pending = Buffer.alloc(0)
for await (const chunk of p.stdout) {
  pending = Buffer.concat([pending, chunk])
  while (true) {
    const header = pending.indexOf(10)
    if (header < 0) break
    const [sha, , length] = pending.toString('ascii', 0, header).split(' ')
    const end = header + 1 + Number(length)
    if (!Number.isFinite(end)) throw Error('Missing Git object')
    if (pending.length <= end) break
    inspect(pending.subarray(header + 1, end), 'Git object ' + sha)
    objects++
    pending = pending.subarray(end + 1)
  }
}
if ((await done)[0] !== 0 || pending.length || objects !== ids.size) throw Error('Incomplete scan')
console.log(objects, 'Git objects,', count - objects, 'files,', hits, 'potential leaks')
if (hits) process.exitCode = 1
