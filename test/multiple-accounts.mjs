import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { application } from '../service/http.mjs'

// Real app and database, synthetic provider and browser identities only.
const useWebkit = process.argv.includes('--webkit')
const toolkit = [
  { slug: 'gmail', name: 'Gmail' },
  { slug: 'googlecalendar', name: 'Google Calendar' },
  { slug: 'slack', name: 'Slack', meta: { categories: [{ name: 'communication' }] } },
  { slug: 'github', name: 'GitHub', meta: { categories: [{ name: 'developer tools' }] } },
  { slug: 'googledrive', name: 'Google Drive', meta: { categories: [{ name: 'productivity' }] } },
  { slug: 'notion', name: 'Notion', meta: { categories: [{ name: 'documents' }] } },
  { slug: 'outlook', name: 'Outlook' },
  { slug: 'todoist', name: 'Todoist' },
  { slug: 'zoom', name: 'Zoom' },
  { slug: 'figma', name: 'Figma' },
  { slug: 'linear', name: 'Linear' },
  { slug: 'googlesheets', name: 'Google Sheets' },
  { slug: 'dropbox', name: 'Dropbox' },
  { slug: 'samplepublic', name: 'Sample Public', no_auth: true },
]
const accounts = new Map([
  ['mail_home', { slug: 'gmail', name: 'noor@example.test', unread: 17 }],
  ['mail_studio', { slug: 'gmail', name: 'noor@studio.test', unread: 369 }],
  ['cal_home', { slug: 'googlecalendar', name: 'noor@example.test', blocked: [0, 15] }],
  ['cal_studio', { slug: 'googlecalendar', name: 'noor@studio.test', blocked: [15, 45] }],
  ['chat_studio', { slug: 'slack', name: 'Studio team' }],
  ['docs', { slug: 'googledrive', name: 'Work' }],
  ['projects', { slug: 'linear', name: 'Studio' }],
  ['sheets', { slug: 'googlesheets', name: 'Studio' }],
])
const authorization = 'https://connect.composio.dev/link/multiple-accounts-test'
const reads = [],
  calendarChecks = [],
  deleted = [],
  problems = []
let owner,
  sessions = 0,
  handoffs = 0

async function appTransport(target, opts) {
  const request = new URL(target)
  const path = request.pathname
  const body = opts.body ? JSON.parse(opts.body) : null
  assert.equal(request.origin, 'https://backend.composio.dev')
  if (path.endsWith('/toolkits')) {
    const slug = request.searchParams.get('toolkits')
    return Response.json({ items: slug ? toolkit.filter((item) => item.slug === slug) : toolkit })
  }
  if (path.endsWith('/connected_accounts')) {
    const who = request.searchParams.get('user_ids')
    assert.match(who, /^rally_[a-f0-9]{64}$/)
    assert.equal(request.searchParams.get('account_type'), 'PRIVATE')
    return Response.json({
      items:
        who === owner
          ? Array.from(accounts, ([id, account]) => ({
              id,
              user_id: who,
              toolkit: { slug: account.slug },
              status: 'ACTIVE',
              state: { val: { displayName: account.name } },
            }))
          : [],
    })
  }
  if (path.endsWith('/session')) {
    assert.equal(body.user_id, owner)
    assert.equal(body.multi_account.enable, true)
    assert.equal(body.multi_account.require_explicit_selection, true)
    sessions++
    return Response.json({ session_id: 'add_second_identity' })
  }
  if (path.endsWith('/link')) {
    assert.equal(body.toolkit, 'gmail')
    return Response.json({ redirect_url: authorization })
  }
  if (opts.method === 'DELETE') {
    const id = path.split('/').pop()
    assert.equal(id, 'mail_home')
    assert(accounts.delete(id))
    deleted.push(id)
    return Response.json({ success: true })
  }
  if (path.endsWith('/tools/execute/proxy')) {
    const { connected_account_id: id, endpoint, method, body: payload } = body
    const account = accounts.get(id)
    assert(account, 'Query used a missing or disconnected account')
    if (account.slug === 'gmail') {
      assert.equal(method, 'GET')
      assert.match(endpoint, /labels\/INBOX\?fields=messagesUnread$/)
      reads.push(id)
      return Response.json({ status: 200, data: { messagesUnread: account.unread } })
    }
    assert.equal(account.slug, 'googlecalendar')
    assert.equal(endpoint, 'https://www.googleapis.com/calendar/v3/freeBusy')
    assert.deepEqual(payload.items, [{ id: 'primary' }])
    const [start, end] = account.blocked.map((n) =>
      new Date(Date.parse(payload.timeMin) + 60_000 * n).toISOString(),
    )
    calendarChecks.push(id)
    return Response.json({
      status: 200,
      data: { ...payload, calendars: { primary: { busy: [{ start, end }] } } },
    })
  }
  problems.push('Unexpected provider request')
  throw Error('Unsupported fixture request')
}

const directory = mkdtempSync(join(tmpdir(), 'rally-multiple-accounts-'))
const server = application({ directory, env: { COMPOSIO_API_KEY: 'synthetic-only' }, appTransport })
const url = await server.listen()
const browserOptions = useWebkit
  ? { executablePath: process.env.RALLY_WEBKIT_PATH }
  : process.env.RALLY_CHROME_PATH
    ? { executablePath: process.env.RALLY_CHROME_PATH }
    : { channel: 'chrome' }
const button = (parent, name) => parent.getByRole('button', { name, exact: true })
const row = (p, id) => p.locator('.account-row[data-account="' + id + '"]')
const dialog = (p) => p.getByRole('dialog', { name: 'Connected apps' })
const filename = (name) => 'qa/' + (useWebkit ? 'webkit-' : '') + name + '.png'
let browser, desktop, phone

async function api(context, path, data) {
  const result = await context.request.fetch(url + '/api/' + path, { method: data ? 'POST' : 'GET', data })
  assert(result.ok(), path + ' returned ' + result.status())
  return result.json()
}

async function startPage(options) {
  const p = await browser.newPage(options)
  p.setDefaultTimeout(9000)
  p.on('pageerror', (err) => problems.push(err.message))
  p.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text())
  })
  await p.context().route('**/*', (route) => {
    const address = route.request().url()
    if (address.startsWith(url + '/')) return route.continue()
    if (address === authorization) {
      handoffs++
      return route.fulfill({
        contentType: 'text/html',
        body: '<title>Fixture</title>Local authorization handoff',
      })
    }
    problems.push('Unexpected external request')
    return route.abort()
  })
  return p
}

async function openAccounts(p, capture = false) {
  if (p === phone) await button(p, 'Agent panel').click()
  await button(p, 'Connected apps').click()
  await dialog(p).getByText('6 connected', { exact: true }).waitFor()
  if (capture) {
    await snapshot(p, p === phone ? 'multi-mobile-browse' : 'multi-browse', p === phone ? 'light' : 'dark')
    await button(dialog(p), 'Communication').click()
    await button(p, 'About Slack').waitFor()
    assert.equal(await button(p, 'About GitHub').count(), 0)
    await dialog(p).getByLabel('More categories').selectOption('documents')
    await button(p, 'About Notion').waitFor()
    assert.equal(await button(p, 'About Slack').count(), 0)
    await button(dialog(p), 'All').click()
    await dialog(p).getByLabel('Search apps').fill('Sample Public')
    await dialog(p).getByText('No sign-in', { exact: true }).waitFor()
    assert.equal(await button(p, 'Connect Sample Public').count(), 0)
    await button(p, 'Clear search').click()
  }
  await button(dialog(p), 'Connected').click()
  await dialog(p).locator('.apps-privacy').waitFor()
  assert.equal(await dialog(p).locator('.apps-account').count(), 6)
  if (capture)
    await snapshot(
      p,
      p === phone ? 'multi-mobile-connected' : 'multi-connected',
      p === phone ? 'light' : 'dark',
    )
  await button(p, 'About Gmail').click()
  await row(p, 'mail_studio').waitFor()
  await button(dialog(p), 'Add Gmail account').waitFor()
}

async function snapshot(p, name, theme) {
  await dialog(p).locator('.spin').first().waitFor({ state: 'hidden' })
  await p.waitForFunction(() => {
    const logos = [...document.querySelectorAll('dialog .app-mark img')].filter(
      (el) => el.getClientRects().length,
    )
    return (
      logos.length > 0 &&
      logos.every((img) => {
        if (!img.complete || !img.naturalWidth) return false
        const rect = img.getBoundingClientRect()
        const frame = img.parentElement.getBoundingClientRect()
        return (
          rect.left > frame.left &&
          rect.top > frame.top &&
          rect.right < frame.right &&
          rect.bottom < frame.bottom &&
          getComputedStyle(img).objectFit === 'contain'
        )
      })
    )
  })
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({ path: filename(name), animations: 'disabled' })
  assert.equal(await p.locator('html').getAttribute('data-theme'), theme)
  const overflow = await p.evaluate(() => {
    const bounds = document.querySelector('dialog').getBoundingClientRect()
    const nodes = [
      document.documentElement,
      ...document.querySelectorAll(
        'dialog, dialog > section, .apps-shell, .apps-scroll, .apps-account, .account-row, .account-actions',
      ),
    ]
    return nodes
      .filter((node) => {
        const rect = node.getBoundingClientRect()
        if (node === document.documentElement) return node.scrollWidth > innerWidth + 1
        // The scroll surface extends into the dialog's padding. Visible overflow
        // is safe only while it stays inside the real clipping boundary.
        const clipped = getComputedStyle(node).overflowX !== 'visible'
        return (
          rect.left < bounds.left - 1 ||
          rect.right > bounds.right + 1 ||
          (clipped
            ? node.scrollWidth > node.clientWidth + 1
            : rect.left + node.scrollWidth > bounds.right + 1)
        )
      })
      .map((node) => node.className || node.tagName)
  })
  assert.deepEqual(overflow, [], 'Horizontal overflow on ' + name)
  console.log('Checked', name, theme)
}

async function askFrom(p, selected, expected) {
  const picker = dialog(p).getByRole('combobox', { name: 'Account for Gmail' })
  assert.equal(await picker.inputValue(), 'mail_studio', 'Picker must start with the saved default')
  if (selected !== 'mail_studio') await picker.selectOption(selected)
  await button(p, 'Ask privately').click()
  await p.getByText('Unread inbox messages · ' + expected, { exact: true }).waitFor()
  assert.equal(reads.at(-1), selected)
  await button(p, 'Group chat').click()
  assert.doesNotMatch(
    await p.locator('.messages').innerText(),
    /Unread inbox|@studio.test|@example.test|Studio inbox/,
  )
}

mkdirSync('qa', { recursive: true })
try {
  browser = await (useWebkit ? webkit : chromium).launch(browserOptions)
  desktop = await startPage({ viewport: { width: 1512, height: 910 } })
  phone = await startPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const identity = { email: 'noor@rally.test', password: randomUUID() }
  await api(desktop, 'signup', { ...identity, name: 'Noor' })
  const actor = (await api(desktop, 'state')).me.id
  owner = 'rally_' + createHash('sha256').update(actor).digest('hex')
  const { room } = await api(desktop, 'create', { actor, name: 'Design studio' })
  const guest = await browser.newContext()
  await api(guest, 'signup', { name: 'Jules', email: 'jules@rally.test', password: randomUUID() })
  const guestId = (await api(guest, 'state')).me.id
  const { code } = await api(desktop, 'invite', { actor, room })
  await api(guest, 'join', { actor: guestId, code })

  await desktop.goto(url)
  await openAccounts(desktop, true)
  assert.equal(await dialog(desktop).locator('.account-row').count(), 2)
  await row(desktop, 'mail_home').getByText('noor@example.test', { exact: true }).waitFor()
  const work = row(desktop, 'mail_studio')
  await work.getByText('noor@studio.test', { exact: true }).waitFor()
  await button(desktop, 'Compose email').waitFor()
  await button(desktop, 'Back to connected apps').click()
  await button(desktop, 'About Slack').click()
  await button(desktop, 'Message channel').waitFor()
  await button(desktop, 'Back to connected apps').click()
  await button(desktop, 'About Google Calendar').click()
  assert.match(
    await dialog(desktop).locator('.account-calendar').innerText(),
    /all connected primary calendars/i,
  )
  await button(desktop, 'Manage').click()
  await button(row(desktop, 'cal_home'), 'Set default').click()
  await row(desktop, 'cal_home').locator('.account-default').waitFor()
  await button(desktop, 'Back to connected apps').click()
  await button(desktop, 'About Gmail').click()
  await button(desktop, 'Manage').click()
  await button(work, 'Set default').click()
  await work.locator('.account-default').waitFor()
  await button(desktop, 'Done').click()
  await button(dialog(desktop), 'Refresh apps').click()

  await button(work, 'Rename Gmail noor@studio.test').click()
  const alias = work.getByRole('textbox', { name: 'Display name' })
  await alias.fill('Studio inbox')
  await button(work, 'Save name').click()
  await work.getByText('Studio inbox', { exact: true }).waitFor()
  assert.equal(await work.getAttribute('data-default'), 'true')
  assert.equal(sessions, 0)
  await work.getByText('noor@studio.test', { exact: true }).waitFor()
  await button(dialog(desktop), 'Refresh apps').click()
  await snapshot(desktop, 'multi-accounts', 'dark')
  await desktop.keyboard.press('Escape')

  // A second browser sees the same owner's saved default and label.
  await api(phone, 'login', identity)
  await phone.goto(url)
  await phone.getByRole('button', { name: /Design studio/ }).tap()
  await button(phone, 'Switch to light mode').click()
  await openAccounts(phone, true)
  await row(phone, 'mail_studio').getByText('Studio inbox', { exact: true }).waitFor()
  await row(phone, 'mail_studio').locator('.account-default').waitFor()
  await snapshot(phone, 'multi-mobile', 'light')
  await askFrom(phone, 'mail_home', 17)
  await openAccounts(desktop)
  await askFrom(desktop, 'mail_studio', 369)
  assert.deepEqual(reads, ['mail_home', 'mail_studio'])

  // The two primary calendars rule out different starts. A saved default
  // must never narrow the free/busy check to just one calendar.
  const input = desktop.getByRole('textbox', { name: 'Group message' })
  await input.fill('@Rally find 30 minutes tomorrow for a design review')
  await input.press('Enter')
  await desktop.locator('#proposal').getByText(/09:45/).first().waitFor()
  assert.deepEqual(new Set(calendarChecks), new Set(['cal_home', 'cal_studio']))
  const shared = await api(guest, 'state')
  assert.doesNotMatch(
    JSON.stringify(shared),
    /Unread inbox|noor@|Studio inbox|mail_studio|cal_home|cal_studio/,
  )
  assert.deepEqual((await api(guest, 'apps', { actor: guestId, room, action: 'connections' })).accounts, [])

  // Adding a further account must still start OAuth even with two active links.
  await openAccounts(desktop)
  const popup = desktop.waitForEvent('popup')
  await button(desktop, 'Add Gmail account').click()
  const authorizationPage = await popup
  await authorizationPage.getByText('Local authorization handoff').waitFor()
  assert.equal(sessions, 1)
  assert.equal(handoffs, 1)
  await authorizationPage.close()
  await desktop.bringToFront()
  await button(dialog(desktop), 'Refresh apps').click()
  await button(desktop, 'Manage').click()
  const home = row(desktop, 'mail_home')
  await button(home, 'Disconnect Gmail noor@example.test').click()
  await button(home, 'Cancel').click()
  assert.deepEqual(deleted, [])
  await button(home, 'Disconnect Gmail noor@example.test').click()
  await button(home, 'Confirm disconnect').click()
  await home.waitFor({ state: 'detached' })
  assert.deepEqual(deleted, ['mail_home'])
  await work.locator('.account-default').waitFor()
  assert.equal(await dialog(desktop).locator('.account-row').count(), 1)
  const remaining = await api(desktop, 'apps', { actor, room, action: 'connections' })
  assert.deepEqual(
    remaining.accounts.filter((a) => a.slug === 'gmail').map((a) => [a.id, a.label, a.isDefault]),
    [['mail_studio', 'Studio inbox', true]],
  )
  assert.deepEqual(problems, [])
  console.log(
    'Verified account labels, defaults, isolated reads, combined calendars, OAuth and single-account removal.',
  )
} catch (error) {
  await desktop?.screenshot({ path: filename('multi-failed') })
  await phone?.screenshot({ path: filename('multi-mobile-failed') })
  throw error
} finally {
  await browser?.close()
  await server.close()
  rmSync(directory, { recursive: true, force: true })
}
