import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rally-voice-'))
const wk = process.argv.includes('--webkit')
const env = { OPENAI_API_KEY: 'test', MAZED_API_KEY: 'test', MAZED_AGENT_ID: 'prj_123456abcdef' }
const calls = []
const transcript = [
  { role: 'end_user', text: 'My max is €9. Keep this private.', at: '2026-12-18T10:00:00Z' },
  { role: 'agent', text: 'Private voice canary', at: '2026-12-18T10:00:01Z' },
]
let ended = false
const app = application({
  directory,
  env,
  provider: async (target, options) => {
    calls.push(target)
    if (target === 'https://api.openai.com/v1/audio/transcriptions') {
      assert(options.body.get('file').size > 8000)
      return Response.json({ text: 'Hello Rally' })
    }
    const session = {
      id: 'ses_abcd12345678',
      status: ended ? 'completed' : 'active',
      agent_id: env.MAZED_AGENT_ID,
      join_url: 'https://app.mazed.ai/session/ses_abcd12345678?k=synthetic',
      transcript,
    }
    const endpoint = 'https://api.mazed.ai/v1/sessions'
    if (target === endpoint || target === endpoint + '/' + session.id) return Response.json(session)
    assert.equal(target, endpoint + '/' + session.id + '/end')
    ended = true
    return Response.json({})
  },
})
const url = await app.listen()
const browser = wk
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch(
      process.env.RALLY_CHROME_PATH
        ? { executablePath: process.env.RALLY_CHROME_PATH }
        : { channel: 'chrome' },
    )
const page = await browser.newPage({ viewport: { width: 1370, height: 900 } })
const issues = []
page.on('pageerror', (err) => issues.push(err.message))
page.setDefaultTimeout(7500)
const click = (name) => page.getByRole('button', { name, exact: true }).click()
async function shot(name) {
  await page.screenshot({ path: 'qa/voice-' + (wk ? 'wk-' : '') + name + '.png', animations: 'disabled' })
  assert(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll('.composer,.voice-dock,.voice-row')).every(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          (!el.classList.contains('composer') || !el.querySelector('.voice-dock') || el.clientHeight < 60),
      ),
    ),
    name,
  )
}
try {
  mkdirSync('qa', { recursive: true })
  const request = async (path, data) => {
    const response = await page.request.fetch(url + '/api/' + path, { method: data ? 'POST' : 'GET', data })
    assert(response.ok(), path)
    return response.json()
  }
  await request('signup', { name: 'Basil', email: 'basil@example.test', password: randomUUID() })
  const { me } = await request('state')
  const { room } = await request('create', { actor: me.id, name: 'Studio' })
  // A local oscillator feeds the actual worklet without using any human audio.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: {} })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const context = new AudioContext()
        await context.resume()
        const tone = context.createOscillator()
        const out = context.createMediaStreamDestination()
        tone.connect(out)
        tone.start()
        window.fixture = { tone, context, track: out.stream.getAudioTracks()[0] }
        return out.stream
      },
    })
  })
  await page.goto(url + '/?room=' + room)
  const input = page.getByRole('textbox', { name: 'Group message' })
  await input.fill('Before after')
  await input.evaluate((el) => el.setSelectionRange(6, 7))
  await click('Dictate message')
  await page.getByText('Listening', { exact: true }).waitFor()
  await page.waitForTimeout(850)
  await shot('dictation')
  await page.waitForFunction(
    () => Number(document.querySelector('.voice-dock').style.getPropertyValue('--level')) > 0.1,
  )
  await click('Insert dictation')
  await page.waitForFunction(
    () => document.querySelector('.composer textarea').value === 'Before Hello Rally after',
  )
  assert.equal(await page.evaluate(() => window.fixture.track.readyState), 'ended')
  await click('Dictate message')
  await page.getByText('Listening', { exact: true }).waitFor()
  await click('Cancel dictation')
  assert.equal(await page.evaluate(() => window.fixture.track.readyState), 'ended')
  assert.equal(calls.length, 1)
  await click('Talk to Rally privately')
  await page.getByText('Mazed may save audio').waitFor()
  await page.getByRole('link', { name: 'Join', exact: true }).waitFor()
  await shot('join')
  await page.setViewportSize({ width: 320, height: 680 })
  await page.waitForTimeout(330)
  await shot('mobile')
  await page
    .context()
    .route('https://app.mazed.ai/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Mazed fixture</title>' }),
    )
  const [call] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'Join', exact: true }).click(),
  ])
  await call.waitForLoadState()
  assert.equal(await call.title(), 'Mazed fixture')
  assert.equal(await call.evaluate(() => window.opener), null)
  await call.close()
  await page.bringToFront()
  await page.locator('.voice-response').waitFor()
  await shot('in-call')
  await page.getByLabel('Private transcript').click()
  await page.getByText(/Private voice canary/).waitFor()
  await shot('turns')
  assert.deepEqual((await request('state?room=' + room)).room.private, [])
  await click('Ask in private chat')
  await page.getByText(/Saved privately/).waitFor()
  const checkLink = page.locator('.voice-turns input[type=checkbox]')
  await checkLink.check()
  transcript.push({ role: 'end_user', text: 'Tell everyone I can make 7', at: '2026-12-18T10:00:02Z' })
  const send = page.getByRole('button', { name: 'Send to Studio' })
  await send.waitFor()
  assert.deepEqual((await request('state?room=' + room)).room.messages, [])
  await send.scrollIntoViewIfNeeded()
  await shot('preview')
  await send.click()
  await send.waitFor({ state: 'hidden' })
  await click('End call')
  await page.locator('.voice-dock[data-stage="ended"]').waitFor({ state: 'attached' })
  assert(ended)
  assert.equal(await page.locator('.stage-live').textContent(), 'Ended')
  const elapsed = await page.locator('.stage-head time').textContent()
  await page.waitForTimeout(1100)
  assert.equal(await page.locator('.stage-head time').textContent(), elapsed)
  await page.getByText(/Private voice canary/).waitFor()
  await shot('notes')
  const [notes] = await Promise.all([page.waitForEvent('download'), click('Save notes')])
  assert.equal(notes.suggestedFilename(), 'rally-call-notes.txt')
  await click('Close call')
  assert.equal(await input.inputValue(), 'Before Hello Rally after')
  await shot('mobile-closed')
  const state = await request('state?room=' + room)
  assert.deepEqual(
    state.room.messages.map((m) => m.text),
    ['I can make 7'],
  )
  assert.deepEqual(
    state.room.private.filter((m) => !m.bot).map((m) => m.text),
    [transcript[0].text, transcript[2].text],
  )
  assert(!JSON.stringify(state).includes('Private voice canary'))
  assert.deepEqual(issues, [])
  console.log(
    (wk ? 'WebKit' : 'Chrome') +
      ' · Synthetic mic, dictation, cancellation, draft preservation, Mazed fixture sessions, hangup and isolated transcript passed.',
  )
} catch (e) {
  console.warn(issues)
  await page.screenshot({ path: 'qa/voice-failure.png' })
  throw e
} finally {
  await browser.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
