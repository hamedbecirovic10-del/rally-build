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
const dir = mkdtempSync(join(tmpdir(), 'rally-review-'))
const service = application({ directory: dir, env: {} })
mkdirSync('qa', { recursive: true })
try {
  const origin = await service.listen()
  const desktop = { width: 1400, height: 900 }
  const phone = { width: 320, height: 680 }
  const errors = []
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const state = async (p) => (await p.request.get(origin + '/api/state')).json()
  const review = (p) => p.getByRole('region', { name: 'Review commitments' })
  async function capture(p, name, element) {
    assert.ok(
      await element.evaluate((el) => el.clientWidth >= el.scrollWidth),
      name + ' exceeds available width',
    )
    await p.screenshot({
      path: 'qa/task-review-' + (wk ? 'webkit-' : '') + name + '.png',
      animations: 'disabled',
    })
  }
  async function account(name, viewport, invitation) {
    const page = await web.newPage({ viewport, hasTouch: viewport === phone })
    page.setDefaultTimeout(7500)
    page.on('pageerror', (e) => errors.push(e.message))
    const identity = { name, email: name + '@example.test', password: randomUUID() }
    if (invitation) {
      await page.goto(invitation)
      for (const [label, key] of [
        ['Display name', 'name'],
        ['Email', 'email'],
        ['Password', 'password'],
      ])
        await page.getByLabel(label, { exact: true }).fill(identity[key])
      await button(page, 'Create account').click()
    } else {
      const reply = await page.request.post(origin + '/api/signup', { data: identity })
      assert.equal(reply.status(), 200)
    }
    return page
  }
  const send = async (p, text) => {
    await p.getByLabel('Group message', { exact: true }).fill(text)
    await button(p, 'Send message').click()
    await p.locator('.message.mine').getByText(text, { exact: true }).waitFor()
  }
  const extract = async (p) => {
    await button(p, 'Mention Rally').click()
    await button(p, 'Extract tasks').click()
    assert.equal(await button(p, 'Mention Rally').getAttribute('aria-pressed'), 'true')
    await button(p, 'Send message').click()
    await review(p).waitFor()
  }
  const owner = await account('Robin', desktop)
  await owner.goto(origin)
  await button(owner.getByRole('navigation'), 'New group').click()
  await owner.getByLabel('Group name').fill('Launch crew')
  await button(owner, 'Create group').click()
  const first = 'I’ll test the projector'
  const second = 'I will prepare the opening slides'
  await send(owner, first)
  await button(owner, 'Invite people').click()
  const type = owner.getByRole('combobox', { name: 'Link type' })
  assert.equal(await type.inputValue(), 'single')
  await type.selectOption({ label: 'Multiple people' })
  await capture(owner, 'team', owner.getByRole('dialog'))
  await button(owner, 'Generate invite link').click()
  const invitation = await owner.getByLabel('Generated code').inputValue()
  assert.ok(invitation.startsWith(origin + '/#join='))
  await button(owner, 'Revoke team link').waitFor()
  await owner.keyboard.press('Escape')

  // The first guest registers through the invitation. The second already has an account.
  const guest = await account('Sky', phone, invitation)
  await button(guest, 'Join group').click()
  await send(guest, second)
  const other = await account('Eli', desktop)
  await other.goto(invitation)
  await button(other, 'Join group').click()
  await button(other, 'Group chat').waitFor()
  await button(other, 'Invite people').click()
  assert.equal(await other.getByRole('combobox', { name: 'Link type' }).count(), 0)
  assert.equal(await button(other, 'Revoke team link').count(), 0)
  await other.keyboard.press('Escape')

  await owner.bringToFront()
  await owner.locator('.heading').getByText('3 members').waitFor()
  assert.equal((await state(owner)).room.messages.filter((m) => m.bot).length, 0)
  await owner.setViewportSize(phone)
  await button(owner, 'Group info for Launch crew').click()
  await button(owner.getByRole('dialog'), 'Invite people').click()
  await button(owner, 'Revoke team link').waitFor()
  await capture(owner, 'revoke-phone', owner.getByRole('dialog'))
  await button(owner, 'Revoke team link').click()
  await owner.getByText('Team link active').waitFor({ state: 'hidden' })
  await owner.keyboard.press('Escape')
  await owner.setViewportSize(desktop)
  const late = await account('Late', phone)
  await late.goto(invitation)
  await button(late, 'Join group').click()
  await late
    .getByRole('dialog')
    .getByText(/expired|invalid/i)
    .waitFor()
  assert.deepEqual((await state(late)).groups, [])
  await late.close()
  await owner.bringToFront()
  await extract(owner)
  const choices = review(owner).getByRole('checkbox')
  assert.equal(await choices.count(), 2)
  assert.equal((await state(owner)).room.tasks.length, 0)
  assert.equal((await state(guest)).room.review, null)
  assert.equal((await state(other)).room.review, null)
  await choices.filter({ hasText: second }).click()
  assert.equal(await choices.filter({ hasText: first }).isChecked(), true)
  assert.equal(await choices.filter({ hasText: second }).isChecked(), false)
  await capture(owner, 'desktop', review(owner))
  await button(review(owner), 'View message from Robin').click()
  await owner.locator('.message.flash').getByText(first).waitFor()
  await button(review(owner), 'Add 1 task').click()
  await review(owner).waitFor({ state: 'hidden' })
  await owner
    .locator('.task')
    .getByText('Robin · ' + first)
    .waitFor()
  const tasks = (await state(other)).room.tasks
  assert.deepEqual(
    tasks.map((t) => t.text),
    ['Robin · ' + first],
  )
  assert.equal(tasks[0].source.text, first)
  await owner.locator('.message.flash').waitFor({ state: 'hidden' })
  await button(owner, 'View task source').click()
  await owner.locator('.message.flash').getByText(first).waitFor()
  await guest.bringToFront()
  await guest.getByTestId('theme-toggle').click()
  await extract(guest)
  assert.equal(await review(guest).getByRole('checkbox').count(), 1)
  await capture(guest, 'phone', review(guest))
  await button(review(guest), 'Dismiss').click()
  await review(guest).waitFor({ state: 'hidden' })
  assert.deepEqual((await state(guest)).room.tasks, tasks)
  assert.deepEqual(errors, [])
  console.log(
    'Verified reusable invitations, revocation, untagged silence, private task review, source jumps, shared checklist and dismissal.',
  )
} finally {
  await web.close()
  await service.close()
  rmSync(dir, { recursive: true, force: true })
}
