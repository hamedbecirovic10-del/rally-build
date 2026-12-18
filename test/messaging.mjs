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
  let sessions = 0
  let owner
  const appTransport = async (target, opts) => {
    const u = new URL(target)
    assert.equal(u.host, 'backend.composio.dev')
    if (u.pathname.endsWith('/tools/execute/proxy')) {
      const { connected_account_id, endpoint } = JSON.parse(opts.body)
      assert.equal(connected_account_id, 'gmail')
      assert.match(endpoint, /messagesUnread/)
      return Response.json({ status: 200, data: { messagesUnread: 395 } })
    }
    if (u.pathname.endsWith('/session')) {
      sessions++
      return Response.json({ session_id: 'demo' })
    }
    if (u.pathname.endsWith('/toolkits')) {
      const items = [
        { slug: 'googlecalendar', name: 'Google Calendar' },
        { slug: 'gmail', name: 'Gmail' },
        { slug: 'github', name: 'GitHub' },
        { slug: '_1password', name: '1Password' },
      ]
      const requested = u.searchParams.get('toolkits')
      return Response.json({ items: requested ? items.filter((item) => item.slug === requested) : items })
    }
    if (u.pathname.endsWith('/link'))
      return Response.json({ redirect_url: 'https://connect.composio.dev/link/fixture' })
    if (opts.method === 'DELETE') {
      const id = u.pathname.split('/').pop()
      assert(accounts.delete(id))
      return Response.json({ success: true })
    }
    assert(u.pathname.endsWith('/connected_accounts'))
    const queried = u.searchParams.get('user_ids')
    assert.match(queried, /^rally_[a-f0-9]{64}$/)
    owner ??= queried
    assert.equal(queried, owner)
    return Response.json({
      items: [...accounts]
        .map((slug) => ({
          id: slug,
          status: 'ACTIVE',
          toolkit: { slug },
          user_id: queried,
        }))
        .concat({ id: 'foreign', status: 'ACTIVE', toolkit: { slug: 'github' }, user_id: 'other' }),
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
  const directoryChecks = async (p) => {
    assert.equal(await p.getByRole('heading', { name: 'Connect apps', exact: true }).count(), 1)
    assert.equal(await p.getByRole('button', { name: 'Connected', exact: true }).count(), 1)
    assert.equal(await p.getByRole('tab', { name: 'Group access' }).count(), 0)
    for (const slug of ['gmail', 'googlecalendar', 'github']) {
      const selector = '[data-app="' + slug + '"] .app-mark img'
      await p.waitForFunction((selector) => {
        const image = document.querySelector(selector)
        return image?.complete && image.naturalWidth > 0 && image.naturalHeight > 0
      }, selector)
      assert.equal(await p.locator(selector).getAttribute('src'), '/assets/logos/' + slug + '.png')
    }
  }
  const workspaceChecks = async (p) => {
    await p.locator('.heading .room-icon .bot').waitFor()
    const style = await p.evaluate(() => {
      const room = getComputedStyle(document.querySelector('.heading .room-icon'))
      const panel = document.querySelector('.conversation')
      return {
        wallpaper: getComputedStyle(panel).backgroundImage,
        overlay: getComputedStyle(panel, '::before').backgroundImage,
        backing: room.backgroundColor,
        shadow: room.boxShadow,
        botFilter: getComputedStyle(document.querySelector('.heading .room-icon .bot')).filter,
      }
    })
    assert.equal(style.wallpaper, 'none')
    assert.equal(style.overlay, 'none')
    assert.match(style.backing, /^(transparent|rgba\(0, 0, 0, 0\))$/)
    assert.equal(style.shadow, 'none')
    assert.equal(style.botFilter, 'none')
    await p.locator('.composer .send .lucide-arrow-up').waitFor()
  }
  // Hold a real outgoing request at the browser boundary. Release it to the local
  // server only after the transient UI has been inspected, even on failure.
  const duringSend = async (label, text, inspect) => {
    const box = page.getByLabel(label, { exact: true })
    const gate = Promise.withResolvers()
    const path = '**/api/send'
    await page.route(
      path,
      async (route) => {
        await gate.promise
        await route.continue()
      },
      { times: 1 },
    )
    await box.fill(text)
    const request = page.waitForRequest(path)
    await press('Send message')
    await request
    const response = page.waitForResponse(path)
    try {
      await page.waitForFunction(() => document.querySelector('.composer .send').disabled)
      await inspect()
    } finally {
      gate.resolve()
      assert((await response).ok())
    }
    await page.waitForFunction(() => !document.querySelector('.composer textarea').value)
    await page.locator('.thinking').waitFor({ state: 'hidden' })
  }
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
    await mobile.getByRole('button', { name: /Friday dinner/ }).tap()
    if (connected) {
      await press('Connected apps')
      await btn('Connect GitHub').waitFor()
      await directoryChecks(page)
      assert.equal(sessions, 0, 'Browsing should not start authorization')
      await press('Connected')
      assert.equal(await btn('Disconnect GitHub').count(), 0, 'Foreign accounts must be filtered out')
      await press('About Gmail')
      await press('Ask privately')
      await page.getByText('Unread inbox messages · 395', { exact: true }).waitFor()
      await press('Group chat')
      assert.doesNotMatch(await page.locator('.messages').innerText(), /395|Gmail/)
      await press('Connected apps')
      await btn('Connect GitHub').waitFor()
      await press('Connected')
      await press('About Gmail')
      await press('Manage')
      await press('Disconnect Gmail')
      await press('Cancel')
      assert(accounts.has('gmail'))
      await press('Disconnect Gmail')
      await press('Confirm disconnect')
      await page.locator('.account-row').waitFor({ state: 'detached' })
      await press('Back to connected apps')
      await page.locator('.apps-account').filter({ hasText: 'Gmail' }).waitFor({ state: 'detached' })
      assert(!accounts.has('gmail'))
      await press('About Google Calendar')
      await press('Manage')
      await press('Disconnect Google Calendar')
      await press('Confirm disconnect')
      await page.locator('.account-row').waitFor({ state: 'detached' })
      await press('Back to connected apps')
      await page
        .locator('.apps-account')
        .filter({ hasText: 'Google Calendar' })
        .waitFor({ state: 'detached' })
      assert(!accounts.has('googlecalendar'))
      await press('Back to apps')
      const popup = page.waitForEvent('popup')
      await press('Connect GitHub')
      const win = await popup
      await win.waitForURL('https://connect.composio.dev/link/fixture')
      assert.equal(sessions, 1)
      await win.close()
      console.log('Verified account scope, disconnect confirmation and OAuth handoff using local responses')
      return
    }
    await press('Connected apps')
    await page.getByText('Directory preview', { exact: true }).waitFor()
    await directoryChecks(page)
    await snap('apps')
    await page.getByLabel('Search apps').fill('google drive')
    await press('About Google Drive')
    await page.getByText('What Rally can do').waitFor()
    await press('Back to apps')
    await page.getByLabel('Search apps').fill('1password')
    await page.locator('[data-app="_1password"]').waitFor()
    await press('Connected')
    await page.getByText('No connected accounts', { exact: true }).waitFor()
    await snap('apps-connected')
    await press('Back to apps')
    await page.getByLabel('Search apps').fill('whatsapp')
    await press('About WhatsApp')
    assert.equal(await btn('Pair WhatsApp chat').count(), 0)
    await press('Back to apps')
    await page.getByLabel('Search apps').fill('telegram')
    await press('About Telegram')
    await press('Pair Telegram chat')
    const platforms = page.locator('dialog select')
    assert.equal(await platforms.locator('option[value="whatsapp"]').count(), 0)
    await platforms.selectOption('linq')
    assert.equal(await platforms.locator('option:checked').textContent(), 'iMessage via Linq')
    await page.locator('.linq-guide').getByText('Server setup needed').waitFor()
    const setup = await page.locator('.linq-guide').innerText()
    assert.match(setup, /LINQ_WEBHOOK_SECRET/)
    assert.match(setup, /message\.received/)
    assert.match(setup, /\/hooks\/linq\?version=2026-02-03/)
    assert(await btn('Generate pairing code').isDisabled())
    await snap('linq')
    await page.keyboard.press('Escape')
    await workspaceChecks(page)
    await workspaceChecks(mobile)
    await press('Edit profile photo')
    await page
      .getByTestId('photo-input')
      .setInputFiles({ name: 'invalid.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg></svg>') })
    await page.getByRole('alert').waitFor()
    await crop(page, 'photo-editor')
    await page.locator('.profile img').waitFor()
    await page.waitForFunction(() => document.querySelector('.profile img')?.naturalWidth === 256)
    await page.locator('.heading').click()
    await press('Edit group photo')
    await crop(page, 'room-editor')
    await page.reload()
    await page.locator('.heading img').waitFor()
    await mobile.locator('.heading img').waitFor()
    await mobile.locator('.heading').click()
    assert.equal(await btn('Edit group photo', mobile).count(), 0)
    await mobile.locator('dialog .member-link img').waitFor()
    await mobile.keyboard.press('Escape')
    await press('Back to groups', mobile)
    await press('Settings', mobile)
    await mobile.locator('.phone-account').tap()
    await press('Change profile photo', mobile)
    await crop(mobile, 'photo-mobile')
    await press('Chats', mobile)
    await mobile.getByRole('button', { name: /Friday dinner/ }).tap()
    await duringSend('Group message', 'How about dinner after our pitch?', async () => {
      assert.equal(await page.locator('.bot-thinking').count(), 0)
    })
    await page.locator('.mine .bubble').getByText('How about dinner after our pitch?').waitFor()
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
    await directoryChecks(mobile)
    await snap('apps-mobile', mobile)
    await mobile.keyboard.press('Escape')
    await press('Switch to light mode')
    await press('Apps')
    await page.getByText('Directory preview', { exact: true }).waitFor()
    await directoryChecks(page)
    await snap('apps-light')
    await page.keyboard.press('Escape')
    await press('Edit profile photo')
    await press('Remove photo')
    await page.locator('.profile img').waitFor({ state: 'detached' })
    await page.locator('.heading').click()
    await press('Edit group photo')
    await press('Remove photo')
    await mobile.locator('.heading img').waitFor({ state: 'detached' })
    await workspaceChecks(page)
    const colors = async () =>
      page.evaluate(() => {
        const bubble = document.querySelector('.mine .bubble')
        return {
          fill: getComputedStyle(bubble).backgroundColor,
          corners: getComputedStyle(bubble).borderTopLeftRadius,
          tail: getComputedStyle(bubble, '::before').clipPath,
          accent: getComputedStyle(document.querySelector('.agent h2')).color,
        }
      })
    const first = await colors()
    assert.equal(first.tail, 'none')
    assert(parseFloat(first.corners) >= 16)
    await page.getByLabel('Search groups').fill('summer')
    assert.equal(await page.locator('.groups button').count(), 1)
    await page.locator('.groups button').click()
    await page.locator('.heading').getByText('Summer trip').waitFor()
    assert.equal(await page.locator('.message').count(), 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await duringSend('Group message', 'Please @Rally remember our flight is on Friday.', async () => {
      const robot = page.locator('.thinking .bot-thinking')
      await robot.waitFor()
      await page.waitForFunction(() => {
        const bot = document.querySelector('.thinking .bot-thinking')
        return (
          bot &&
          getComputedStyle(bot).animationName === 'rally-hop' &&
          bot.getAnimations().some((a) => a.playState === 'running')
        )
      })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.waitForFunction(
        () => getComputedStyle(document.querySelector('.thinking .bot-thinking')).animationName === 'none',
      )
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await press('Private agent chat')
      assert.equal(await page.locator('.bot-thinking').count(), 0)
      await press('Group chat')
      await robot.waitFor()
    })
    await page.locator('.from-agent .bubble').first().waitFor()
    const second = await colors()
    assert.notEqual(first.fill, second.fill)
    assert.notEqual(first.accent, second.accent)
    const mention = await page
      .locator('.mine mark')
      .first()
      .evaluate((el) => getComputedStyle(el).color)
    assert.equal(mention, second.accent)
    const agentFill = await page
      .locator('.from-agent .bubble')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    assert.match(agentFill, /^(transparent|rgba\(0, 0, 0, 0\))$/)
    await snap('chat-light')
    await press('Private agent chat')
    await duringSend('Private message', 'My max is €16. Keep this private.', async () => {
      await page.locator('.thinking .bot-thinking').waitFor()
      assert.equal(await page.locator('.groups .bot-thinking').count(), 0)
      await press('Group chat')
      assert.equal(await page.locator('.bot-thinking').count(), 0)
      await press('Private agent chat')
    })
    await press('Group chat')
    assert.doesNotMatch(await page.locator('.messages').innerText(), /€16/)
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
