import { chromium, webkit } from 'playwright-core'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const wk = process.argv.includes('--webkit')
const web = wk
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch({ channel: 'chrome' })
const dir = mkdtempSync(join(tmpdir(), 'rally-profiles-'))
const service = application({ directory: dir, env: {} })
mkdirSync('qa', { recursive: true })
try {
  const origin = await service.listen()
  const owner = await web.newPage({ viewport: { width: 1250, height: 840 } })
  const person = await web.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  for (const p of [owner, person]) {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.message))
  }
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const submit = async (p, action, data) => {
    const r = await p.request.post(origin + '/api/' + action, { data })
    assert.equal(r.status(), 200)
    return r.json()
  }
  const state = async (p) => (await p.request.get(origin + '/api/state')).json()
  await owner.goto(origin + '/?start')
  for (const [name, value] of [
    ['Display name', 'Robin'],
    ['Username', 'robin_dev'],
    ['Email', 'private@example.test'],
    ['Password', randomUUID()],
  ])
    await owner.getByLabel(name, { exact: true }).fill(value)
  await button(owner, 'Create account').click()
  await button(owner, 'My profile').waitFor()
  const actor = (await state(owner)).me.id
  const { room } = await submit(owner, 'create', { actor, name: 'Release crew' })
  await owner.goto(origin + '/?room=' + room)
  await button(owner, 'My profile').click()
  await button(owner, 'Edit profile').click()
  await owner.getByLabel('Bio', { exact: true }).fill('Building the new release. Ask me about accessibility.')
  await button(owner, 'Save profile').click()
  await owner.getByText('Building the new release. Ask me about accessibility.').waitFor()
  await owner.keyboard.press('Escape')
  const { code } = await submit(owner, 'invite', { actor, room })
  await submit(person, 'signup', {
    name: 'Eli',
    email: 'eli@example.test',
    password: randomUUID(),
    access: code,
  })
  await submit(person, 'join', { actor: (await state(person)).me.id, code })
  assert.match((await state(person)).me.username, /^[a-zA-Z0-9_]{3,24}$/)
  await submit(owner, 'send', {
    actor,
    room,
    text: 'I can test the projector before we present.',
    private: false,
    nonce: randomUUID(),
  })
  await person.goto(origin + '/?room=' + room)
  await button(person, 'View profile of Robin').click()
  const profile = person.locator('dialog')
  await profile.getByText('@robin_dev').waitFor()
  assert.match(await profile.innerText(), /accessibility/)
  assert.doesNotMatch(await profile.innerText(), /private@example|Edit profile/)
  await person.screenshot({ path: 'qa/profile-phone.png' })
  await person.keyboard.press('Escape')
  await button(person, 'Robin').click()
  await profile.getByText('@robin_dev').waitFor()
  await person.keyboard.press('Escape')
  await button(owner, 'Group info for Release crew').click()
  await owner.locator('.member-link').filter({ hasText: 'Eli' }).click()
  await owner.getByText('Member of Release crew').waitFor()
  await owner.screenshot({ path: 'qa/profile.png' })
  assert.deepEqual(errors, [])
  console.log('Verified usernames, editable bio, name/avatar links, members list and private email isolation')
} finally {
  await web.close()
  await service.close()
  rmSync(dir, { recursive: true, force: true })
}
