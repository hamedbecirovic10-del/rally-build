import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

mkdirSync('qa', { recursive: true })
const problems = []
const useWebkit = process.argv.includes('--webkit')
const browser = useWebkit
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch(
      process.env.RALLY_CHROME_PATH
        ? { executablePath: process.env.RALLY_CHROME_PATH }
        : { channel: 'chrome' },
    )
async function run(connected = false) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-profile-'))
  const accounts = new Set(['gmail', 'googlecalendar'])
  const appTransport = async (target, opts) => {
    const u = new URL(target)
    assert.equal(u.host, 'backend.composio.dev')
    if (u.pathname.endsWith('/session')) return Response.json({ session_id: 'demo' })
    if (u.pathname.endsWith('/toolkits'))
      return Response.json({
        items: [
          { slug: 'googlecalendar' },
          { slug: 'gmail' },
          { slug: 'github' },
          { slug: '_1password', name: '1Password' },
        ],
      })
    if (u.pathname.endsWith('/link'))
      return Response.json({ redirect_url: 'https://connect.composio.dev/link/fixture' })
    if (opts.method === 'DELETE') {
      const id = u.pathname.split('/').pop()
      assert(accounts.delete(id))
      return Response.json({ success: true })
    }
    assert(u.pathname.endsWith('/connected_accounts'))
    return Response.json({
      items: [...accounts].map((slug) => ({
        id: slug,
        status: 'ACTIVE',
        toolkit: { slug },
        user_id: u.searchParams.get('user_ids'),
      })),
    })
  }
  const server = application({
    directory,
    env: connected ? { COMPOSIO_API_KEY: 'fake-for-test' } : {},
    appTransport,
  })
  const url = await server.listen()
  const page = await browser.newPage({ viewport: { width: 1512, height: 910 } })
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const btn = (name, p = page) => p.getByRole('button', { name, exact: true }).first()
  const press = (name, p = page) => btn(name, p).click()
  const tab = (name, p = page) => p.getByRole('tab', { name, exact: true }).click()
  const snap = async (name, p = page) => {
    await p.screenshot({ path: 'qa/' + (useWebkit ? 'webkit-' : '') + name + '.png' })
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow on ' + name)
    console.log('Checked', name)
  }
  const api = async (p, path, data) => {
    const result = await p.request.fetch(url + '/api/' + path, { method: data ? 'POST' : 'GET', data })
    assert(result.ok(), path)
    return result.json()
  }
  const send = async (p, text) => {
    const box = p.getByLabel('Group message')
    await box.fill(text)
    await box.press('Enter')
    await p.locator('.mine .bubble').last().getByText(text, { exact: true }).waitFor()
  }
  const crop = async (p, name) => {
    const photo = p.getByTestId('photo-input')
    await photo.setInputFiles('web/rally-180.png')
    await p.getByTestId('photo-crop').waitFor()
    await p.getByLabel('Zoom photo').press('ArrowRight')
    await p.getByTestId('photo-crop').press('ArrowLeft')
    await snap(name, p)
    await press('Save photo', p)
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  try {
    const people = []
    for (const [p, name] of [
      [page, 'Hamed'],
      [mobile, 'Mate'],
    ]) {
      p.setDefaultTimeout(7500)
      p.on('pageerror', (err) => problems.push(err.message))
      p.on('console', (msg) => {
        if (msg.type() === 'error') problems.push(msg.text())
      })
      await p.context().route('**/*', (route) => {
        const target = route.request().url()
        if (target.startsWith(url + '/')) return route.continue()
        if (connected && target === 'https://connect.composio.dev/link/fixture')
          return route.fulfill({ body: 'Mock authorization', contentType: 'text/html' })
        problems.push('Unexpected request')
        return route.abort()
      })
      await api(p, 'signup', { name, email: name + '@team.test', password: randomUUID() })
      people.push((await api(p, 'state')).me.id)
    }
    const actor = people[0]
    await api(page, 'create', { actor, name: 'Pitch rehearsal' })
    await api(page, 'create', { actor, name: 'Summer trip' })
    const { room } = await api(page, 'create', { actor, name: 'Friday dinner' })
    const { code } = await api(page, 'invite', { actor, room })
    await api(mobile, 'join', { actor: people[1], code })
    await page.goto(url)
    await mobile.goto(url)
    if (connected) {
      await press('Connected apps')
      await btn('Connect GitHub').waitFor()
      await tab('Group access')
      const consent = page.getByRole('checkbox', { name: 'Allow calendar access for this group' })
      await consent.click()
      await page.getByText('Availability checks enabled', { exact: false }).first().waitFor()
      assert(await consent.isChecked())
      await tab('Connected')
      await press('Disconnect Gmail')
      await press('Confirm disconnect')
      await btn('Disconnect Gmail').waitFor({ state: 'hidden' })
      assert(!accounts.has('gmail'))
      assert((await api(page, 'state')).room.calendar)
      await press('Disconnect Google Calendar')
      await press('Confirm disconnect')
      await btn('Disconnect Google Calendar').waitFor({ state: 'hidden' })
      assert(!(await api(page, 'state')).room.calendar)
      await tab('Browse')
      const popup = page.waitForEvent('popup')
      await press('Connect GitHub')
      const win = await popup
      await win.waitForURL('https://connect.composio.dev/link/fixture')
      await win.close()
      console.log(
        'Verified account scope, calendar consent, revocation and OAuth handoff using local responses',
      )
      return
    }
    await press('Connected apps')
    await page.getByText('Directory preview', { exact: true }).waitFor()
    await snap('apps')
    await page.getByLabel('Search apps').fill('google drive')
    await press('About Google Drive')
    await page.getByText('What Rally can do').waitFor()
    await press('Back to apps')
    await page.getByLabel('Search apps').fill('1password')
    await page.locator('[data-app="_1password"]').waitFor()
    await tab('Connected')
    await tab('Group access')
    assert(await page.getByRole('checkbox', { name: 'Allow calendar access for this group' }).isDisabled())
    await snap('permissions')
    await tab('Browse')
    await page.getByLabel('Search apps').fill('whatsapp')
    await press('About WhatsApp')
    await press('Pair WhatsApp chat')
    assert.equal(await page.locator('dialog select').inputValue(), 'whatsapp')
    assert(await btn('Generate pairing code').isDisabled())
    await snap('whatsapp')
    await page.keyboard.press('Escape')
    await press('Edit profile photo')
    await page
      .getByTestId('photo-input')
      .setInputFiles({ name: 'invalid.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg></svg>') })
    await page.getByRole('alert').waitFor()
    await crop(page, 'photo-editor')
    await page.locator('.profile img').waitFor()
    await page.locator('.heading').click()
    await press('Edit group photo')
    await crop(page, 'room-editor')
    await page.reload()
    await page.locator('.heading img').waitFor()
    await mobile.locator('.heading img').waitFor()
    await mobile.locator('.heading').click()
    assert.equal(await btn('Edit group photo', mobile).count(), 0)
    await mobile.locator('dialog .person img').waitFor()
    await mobile.keyboard.press('Escape')
    await press('Open navigation', mobile)
    await press('Edit profile photo', mobile)
    await crop(mobile, 'photo-mobile')
    await send(page, 'How about dinner after our pitch?')
    await press('Reply to Hamed', mobile)
    await send(mobile, 'Sounds good. I have to leave by 20:00.')
    await page.locator('.theirs .user-photo').waitFor()
    await page.locator('.bubble .reply-quote').waitFor()
    await press('Add emoji')
    await press('🙌')
    assert.equal(await page.getByLabel('Group message').inputValue(), '🙌')
    await page.getByLabel('Group message').press('Enter')
    await page.locator('.mine').last().getByText('🙌').waitFor()
    await send(mobile, 'I’ll bring the team.')
    await page.getByText('I’ll bring the team.', { exact: true }).waitFor()
    await snap('chat')
    await snap('chat-mobile', mobile)
    await press('Agent panel', mobile)
    await press('Connected apps', mobile)
    await mobile.getByText('Directory preview', { exact: true }).waitFor()
    await snap('apps-mobile', mobile)
    await mobile.keyboard.press('Escape')
    await press('Switch to light mode')
    await press('Apps')
    await page.getByText('Directory preview', { exact: true }).waitFor()
    await snap('apps-light')
    await page.keyboard.press('Escape')
    await press('Edit profile photo')
    await press('Remove photo')
    await page.locator('.profile img').waitFor({ state: 'detached' })
    await page.locator('.heading').click()
    await press('Edit group photo')
    await press('Remove photo')
    await mobile.locator('.heading img').waitFor({ state: 'detached' })
    await page.getByLabel('Search groups').fill('summer')
    assert.equal(await page.locator('.groups button').count(), 1)
    await page.locator('.groups button').click()
    await page.locator('.heading').getByText('Summer trip').waitFor()
    assert.equal(await page.locator('.message').count(), 0)
  } catch (e) {
    await page.screenshot({ path: 'qa/messaging-failed.png' })
    await mobile.screenshot({ path: 'qa/mobile-failed.png' })
    throw e
  } finally {
    await page.close()
    await mobile.close()
    await server.close()
    rmSync(directory, { recursive: true, force: true })
  }
}
try {
  await run()
  await run(true)
  assert.deepEqual(problems, [])
} finally {
  await browser.close()
}
