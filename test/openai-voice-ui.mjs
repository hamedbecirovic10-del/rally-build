import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

// Real audio worklet, MP3 decoder and playback analyser. No external traffic,
// user microphone, API credentials or pre-recorded user audio. Requires ffmpeg.
const mp3 = execFileSync('ffmpeg', [
  '-loglevel',
  'error',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=255:duration=1.6',
  '-f',
  'mp3',
  'pipe:1',
])
const directory = mkdtempSync(join(tmpdir(), 'rally-call-'))
const wk = process.argv.includes('--webkit')
const env = { OPENAI_API_KEY: 'test', MAZED_API_KEY: 'test', MAZED_AGENT_ID: 'prj_123456abcdef' }
const turns = [
  'My max is €9. Keep this private.',
  'Tell everyone I can make 7',
  'My limit is €10. Keep this private.',
]
let attempts = 0,
  count = 0,
  spoken = 0
const app = application({
  directory,
  env,
  provider: async (target, options) => {
    if (target === 'https://api.mazed.ai/v1/sessions') {
      attempts++
      return new Response(null, { status: 503 })
    }
    if (target === 'https://api.openai.com/v1/audio/transcriptions') {
      assert(options.body.get('file').size > 8000)
      return Response.json({ text: turns[count++] })
    }
    if (target === 'https://api.openai.com/v1/audio/speech') {
      spoken++
      if (count === 3) return new Response(null, { status: 503 })
      return new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } })
    }
    return new Response(null, { status: 503 })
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
const stage = (name) => page.locator('.voice-dock[data-stage="' + name + '"]').waitFor({ state: 'attached' })
const portal = page.getByRole('dialog', { name: 'Private call', exact: true })
const mic = () => page.evaluate(() => window.fixture.track.enabled)
const tone = () =>
  page.evaluate(() => {
    const { gain, context } = window.fixture
    gain.gain.setValueAtTime(0.5, context.currentTime)
    gain.gain.setValueAtTime(0, context.currentTime + 0.46)
  })
async function shot(name) {
  await page.screenshot({
    animations: 'disabled',
    path: 'qa/openai-voice-' + (wk ? 'wk-' : '') + name + '.png',
  })
  assert(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll('.composer,.voice-dock,.voice-row,.voice-text')).every(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          (!el.classList.contains('composer') || el.clientHeight < 60),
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
  await request('signup', { name: 'River', email: 'river@example.test', password: randomUUID() })
  const { me } = await request('state')
  const { room } = await request('create', { actor: me.id, name: 'Studio' })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: {} })
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext()
      await context.resume()
      const osc = context.createOscillator()
      const gain = context.createGain()
      gain.gain.value = 0
      const out = context.createMediaStreamDestination()
      osc.connect(gain).connect(out)
      osc.start()
      window.fixture = { context, gain, track: out.stream.getAudioTracks()[0] }
      return out.stream
    }
  })
  await page.goto(url + '/?room=' + room)
  const draft = page.getByRole('textbox', { name: 'Group message' })
  await draft.fill('Keep this group draft')
  await click('Talk to Rally privately')
  await stage('fallback')
  assert.equal(attempts, 1)
  assert.equal(await page.evaluate(() => !!window.fixture), false)
  await page.getByText('AI voice · OpenAI', { exact: true }).waitFor()
  await shot('offer')
  await page.setViewportSize({ width: 320, height: 680 })
  await page.waitForTimeout(300)
  await shot('offer-mobile')
  await click('Start')
  await stage('listening')
  assert(await mic())
  await portal.waitFor()
  await shot('listen')
  await click('Minimize call')
  await portal.waitFor({ state: 'hidden' })
  await shot('minimized')
  assert(await mic())
  await click('Expand call')
  await portal.waitFor()
  await click('Mute microphone')
  await stage('muted')
  assert(!(await mic()))
  await tone()
  await page.waitForTimeout(1350)
  assert.equal(count, 0)
  await click('Unmute microphone')
  await tone()
  await portal.locator('.call-tile[data-member="' + me.id + '"][data-speaking=true]').waitFor()
  await stage('playing')
  assert(!(await mic()))
  await page.waitForFunction(
    () =>
      Number(document.querySelector('.call-tile[data-member="rally"]').style.getPropertyValue('--volume')) >
      0.1,
  )
  await shot('play')
  await page.setViewportSize({ width: 511, height: 770 })
  await shot('play-narrow')
  await page.setViewportSize({ width: 320, height: 680 })
  await click('Interrupt reply')
  await stage('listening')
  assert(await mic())
  await page.setViewportSize({ width: 1370, height: 900 })
  await portal.getByText(turns[0], { exact: true }).waitFor()
  await shot('transcript')
  await page.setViewportSize({ width: 320, height: 680 })
  await tone()
  await stage('playing')
  assert(!(await mic()))
  await tone()
  await stage('listening')
  await portal.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Share with group' }).waitFor()
  await shot('approval')
  assert.equal(count, 2)
  assert.equal(spoken, 2)
  assert.deepEqual((await request('state?room=' + room)).room.messages, [])
  await click('Keep private')
  await click('Expand call')
  await portal.getByText(turns[1], { exact: true }).waitFor()
  await tone()
  await stage('textOnly')
  await stage('listening')
  await click('End call')
  assert.equal(await page.evaluate(() => window.fixture.track.readyState), 'ended')
  const state = await request('state?room=' + room)
  assert.deepEqual(state.room.messages, [])
  assert.deepEqual(
    state.room.private.filter((m) => !m.bot).map((m) => m.text),
    turns,
  )
  await click('Group chat')
  assert.equal(await draft.inputValue(), 'Keep this group draft')
  env.MAZED_AGENT_ID = ''
  await click('Talk to Rally privately')
  await stage('fallback')
  assert.equal(attempts, 1)
  await click('Start')
  await stage('listening')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.locator('.voice-dock').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.fixture.track.readyState), 'ended')
  assert.deepEqual(issues, [])
  console.log(
    (wk ? 'WebKit' : 'Chrome') +
      ' · OpenAI fallback, explicit mic, automatic turns, MP3 response, interruption, mute, private preview, text-only fallback, hangup and visibility passed.',
  )
} catch (e) {
  console.warn(issues)
  await page.screenshot({ path: 'qa/openai-voice-failure.png' })
  throw e
} finally {
  await browser.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
