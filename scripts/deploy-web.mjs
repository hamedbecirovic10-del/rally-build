import { cpSync, copyFileSync, mkdtempSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

// Upload the public build, routing rules and the isolated terminal function only.
// Use a clean staging directory even when Vercel is linked at repository root.
const dir = mkdtempSync(join(tmpdir(), 'rally-web-'))
try {
  mkdirSync(join(dir, '.vercel'))
  copyFileSync('.vercel/project.json', join(dir, '.vercel/project.json'))
  for (const file of readdirSync('dist', { recursive: true, withFileTypes: true })) {
    if (file.isSymbolicLink() || file.name.startsWith('.')) throw Error('Unexpected public build entry.')
  }
  cpSync('dist', join(dir, 'public'), { recursive: true })
  mkdirSync(join(dir, 'api'))
  copyFileSync('cloud/shell/private-terminal.mjs', join(dir, 'api/private-terminal.mjs'))
  for (const file of ['package.json', 'package-lock.json'])
    copyFileSync(join('cloud/shell', file), join(dir, file))
  copyFileSync('vercel.json', join(dir, 'vercel.json'))
  execFileSync('vercel', ['deploy', '--prod', '--yes', '--archive=tgz'], { cwd: dir, stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
