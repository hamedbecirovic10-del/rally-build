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
const dir = mkdtempSync(join(tmpdir(), 'rally-vote-'))
const service = application({ directory: dir, env: {} })
mkdirSync('qa', { recursive: true })
try {
  const origin = await service.listen()
  const owner = await web.newPage({ viewport: { width: 1250, height: 840 } })
  const person = await web.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const errors = []
  const state = async (p) => (await p.request.get(origin + '/api/state')).json()
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const option = (p, name) => p.getByRole('checkbox', { name, exact: true })
  const card = (p) => p.getByRole('article', { name: 'Private vote' })
  const submit = async (p, action, data) => {
    const r = await p.request.post(origin + '/api/' + action, { data })
    assert.equal(r.status(), 200)
    return r.json()
  }
  const signup = async (p, name) => {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.message))
    await submit(p, 'signup', { name, email: name + '@example.test', password: randomUUID() })
    return (await state(p)).me.id
  }
  const actor = await signup(owner, 'Robin')
  const { room } = await submit(owner, 'create', { actor, name: 'Weekend crew' })
  const joinGroup = async (p, name) => {
    const { code } = await submit(owner, 'invite', { actor, room })
    await submit(p, 'join', { actor: await signup(p, name), code })
  }
  await joinGroup(person, 'Eli')
  const load = (p) => p.goto(origin + '/?room=' + room)
  await load(owner)
  const round = async (question, options = 'Day trip | Workshop | Movie') => {
    await owner.bringToFront()
    await owner
      .getByLabel('Group message', { exact: true })
      .fill('@Rally choose ' + question + ': ' + options)
    await button(owner, 'Send message').click()
    await card(owner).getByRole('heading', { name: question }).waitFor()
  }
  const screenshot = async (p, name) => {
    assert.ok(await card(p).evaluate((el) => el.clientWidth >= el.scrollWidth))
    await p.screenshot({
      animations: 'disabled',
      path: 'qa/consensus-' + (wk ? 'webkit-' : '') + name + '.png',
    })
  }
  await round('Weekend activity')
  assert.equal(await button(owner, 'Vote privately').isDisabled(), true)
  await option(owner, 'Workshop').click()
  await button(owner, 'Favorite Day trip').click()
  assert.equal(await option(owner, 'Day trip').isChecked(), true)
  await screenshot(owner, 'desktop')
  await button(owner, 'Vote privately').click()
  await card(owner).getByText('Vote saved privately').waitFor()
  assert.equal(await option(owner, 'Day trip').count(), 0)
  await button(owner, 'Edit vote').click()
  assert.equal(await button(owner, 'Favorite Day trip').getAttribute('aria-pressed'), 'true')
  await option(owner, 'Day trip').click()
  assert.equal(await button(owner, 'Favorite Day trip').getAttribute('aria-pressed'), 'false')
  await button(owner, 'Favorite Day trip').click()
  await button(owner, 'Update vote').click()
  await card(owner).getByText('Vote saved privately').waitFor()
  await button(owner, 'Private agent chat').click()
  await card(owner).waitFor({ state: 'hidden' })
  await button(owner, 'Group chat').click()
  await button(owner, 'View question').click()
  await owner.locator('.message.flash').waitFor()
  await load(person)
  await card(person).getByText('1 of 2 voted').waitFor()
  assert.equal(await button(person, 'Clear vote').count(), 0)
  assert.equal(await option(person, 'Day trip').isChecked(), false)
  assert.equal((await state(person)).room.consensus.mine, null)
  await option(person, 'Workshop').click()
  await option(person, 'Day trip').click()
  await screenshot(person, 'phone')
  await button(person, 'Vote privately').click()
  await card(person).getByText('Works for everyone').waitFor()
  assert.equal(await card(person).locator('strong').innerText(), 'Day trip')
  await screenshot(person, 'matched')
  await owner.bringToFront()
  await card(owner).getByText('Works for everyone').waitFor()
  await round('Next Saturday')
  await option(owner, 'None of these').click()
  await button(owner, 'Vote privately').click()
  await card(owner).getByText('Vote saved privately').waitFor()
  await person.bringToFront()
  await card(person).getByText('1 of 2 voted').waitFor()
  await person.setViewportSize({ width: 320, height: 680 })
  await person.getByTestId('theme-toggle').click()
  await option(person, 'Movie').click()
  await screenshot(person, 'narrow')
  await button(person, 'Vote privately').click()
  await card(person)
    .getByText(/No option worked/)
    .waitFor()
  assert.equal(await card(person).getByRole('checkbox').count(), 0)
  await owner.bringToFront()
  await card(owner)
    .getByText(/No option worked/)
    .waitFor()
  await round('W'.repeat(120), 'W'.repeat(80) + ' | Movie')
  await person.bringToFront()
  await card(person)
    .getByRole('heading', { name: 'W'.repeat(120) })
    .waitFor()
  await screenshot(person, 'long')
  await joinGroup(await web.newPage(), 'Sky')
  await owner.bringToFront()
  await card(owner)
    .getByText(/membership changed/)
    .waitFor()
  await button(owner, 'Clear vote').click()
  await button(card(owner), 'Cancel').click()
  await button(owner, 'Clear vote').click()
  await button(owner, 'Remove vote').click()
  await card(owner).waitFor({ state: 'hidden' })
  assert.equal((await state(person)).room.consensus, null)
  assert.deepEqual(errors, [])
  console.log(
    'Verified private voting, editing, overlap, no match, membership changes and owner controls in two sessions.',
  )
} finally {
  await web.close()
  await service.close()
  rmSync(dir, { recursive: true, force: true })
}
