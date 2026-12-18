import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

// A synthetic, varying tone goes through the actual capture worklet, local
// preview, upload, download and browser WAV decoder. No device input is used.
function fixture() {
  Object.defineProperty(navigator, 'mediaDevices', { value: {} })
  navigator.mediaDevices.getUserMedia = async () => {
    if (window.deny) throw new DOMException('Denied', 'NotAllowedError')
    const ctx = new AudioContext()
    await ctx.resume()
    const out = ctx.createMediaStreamDestination()
    const gain = ctx.createGain(),
      oscillator = ctx.createOscillator()
    gain.gain.value = 0.25
    oscillator.connect(gain).connect(out)
    oscillator.start()
    const soft = ctx.createOscillator(),
      level = ctx.createGain()
    soft.frequency.value = 3
    level.gain.value = 0.23
    soft.connect(level).connect(gain.gain)
    soft.start()
    window.track = out.stream.getAudioTracks()[0]
    return out.stream
  }
  window.starts = []
  const start = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (...args) {
    const channel = this.buffer.getChannelData(0)
    window.starts.push(channel.some((sample) => sample > 0.1))
    const silent = this.context.createGain()
    silent.gain.value = 0
    this.disconnect()
    this.connect(silent).connect(this.context.destination)
    return start.apply(this, args)
  }
}

const wk = process.argv.includes('--webkit')
const web = wk
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch(
      process.env.RALLY_CHROME_PATH
        ? { executablePath: process.env.RALLY_CHROME_PATH }
        : { channel: 'chrome' },
    )
const directory = mkdtempSync(join(tmpdir(), 'rally-voice-notes-'))
const issues = []
const app = application({
  directory,
  env: {},
  provider: async () => {
    issues.push('Unexpected request')
    return new Response(null, { status: 503 })
  },
})
const origin = await app.listen()
const button = (p, name) => p.getByRole('button', { name, exact: true })
const stage = (p, name) => p.locator('.voice-recorder[data-stage="' + name + '"]').waitFor()
const desktop = { width: 1400, height: 900 }
const phone = { width: 320, height: 680 }
async function account(name, viewport) {
  const page = await web.newPage({ viewport, hasTouch: viewport === phone })
  page.on('pageerror', (err) => issues.push(err.message))
  page.setDefaultTimeout(7500)
  await page.addInitScript(fixture)
  const post = async (path, data) => {
    const response = await page.request.post(origin + '/api/' + path, { data })
    assert.equal(response.status(), 200, path)
    return response.json()
  }
  const state = async () => (await page.request.get(origin + '/api/state')).json()
  await post('signup', { name, email: name + '@example.test', password: randomUUID() })
  const actor = (await state()).me.id
  return { page, state, act: (action, data) => post(action, { actor, ...data }) }
}
async function capture(p, label) {
  const name = 'qa/voice-note-' + (wk ? 'wk-' : '') + label + '.png'
  await p.screenshot({ path: name, animations: 'disabled' })
  assert(
    await p
      .locator('.composer,.voice-recorder,.voice-player,.note-playback')
      .evaluateAll((elements) => elements.every((el) => el.clientWidth >= el.scrollWidth - 1)),
    name,
  )
}
async function record(p, label = 'Record voice message') {
  await button(p, label).click()
  await stage(p, 'recording')
  assert.equal(await p.evaluate(() => window.track.readyState), 'live')
}
async function preview(p) {
  await p.getByText('0:01 / 1:00', { exact: true }).waitFor()
  await button(p, 'Stop recording').click()
  await stage(p, 'preview')
  assert.equal(await p.evaluate(() => window.track.readyState), 'ended')
}
async function send(p) {
  const sent = button(p, 'Play voice message')
  const count = await sent.count()
  await button(p, 'Send voice message').click()
  await p.locator('.voice-recorder').waitFor({ state: 'hidden' })
  await sent.nth(count).waitFor()
}
try {
  mkdirSync('qa', { recursive: true })
  const owner = await account('Robin', phone)
  const peer = await account('Sky', desktop)
  const a = owner.page,
    b = peer.page
  const { room } = await owner.act('create', { name: 'Weekend crew' })
  await peer.act('join', await owner.act('invite', { room }))
  for (const p of [a, b]) await p.goto(origin + '/?room=' + room)
  await button(a, 'Record voice message').waitFor()
  for (const width of [320, 360, 390, 430]) {
    await a.setViewportSize({ ...phone, width })
    assert(
      await a.locator('.composer').evaluate((el) => {
        const bounds = el.getBoundingClientRect()
        const buttons = Array.from(el.querySelectorAll('button'), (b) => b.getBoundingClientRect())
          .filter((r) => r.width)
          .sort((a, b) => a.x - b.x)
        return buttons.every(
          (r, i) =>
            r.left >= bounds.left && r.right <= bounds.right && (!i || buttons[i - 1].right <= r.left + 1),
        )
      }),
      'Composer controls on ' + width + 'px',
    )
  }
  await a.setViewportSize(phone)
  await capture(a, 'initial')
  await record(a)
  await capture(a, 'recording')
  await preview(a)
  await capture(a, 'preview')
  await button(a, 'Play preview').click()
  await button(a, 'Pause preview').click()
  assert.deepEqual(await a.evaluate(() => window.starts), [true])
  await record(a, 'Record again')
  await button(a, 'Discard voice message').click()
  assert.equal(await a.evaluate(() => window.track.readyState), 'ended')
  assert.deepEqual((await owner.state()).room.messages, [])
  await record(a)
  await preview(a)
  await send(a)
  await a.getByTestId('theme-toggle').click()
  await capture(a, 'sent')
  const shared = (await owner.state()).room.messages
  assert.equal(shared.length, 1)
  const file = shared[0].media[0]
  assert(file.voice && file.duration >= 1 && file.duration <= 60)
  assert(file.waveform.some((x) => x > 0))
  await button(b, 'Play voice message').click()
  await button(b, 'Pause voice message').waitFor()
  assert.deepEqual(await b.evaluate(() => window.starts), [true])
  await capture(b, 'playback')
  await button(b, 'Pause voice message').click()
  await button(b, 'Play voice message').click()
  await button(b, 'Play voice message').waitFor()
  await button(a, 'Private agent chat').click()
  await record(a)
  await preview(a)
  await send(a)
  const data = (await owner.state()).room
  const privateFile = data.private.find((m) => m.media?.[0]?.voice).media[0]
  assert.equal((await b.request.get(origin + privateFile.url)).status(), 404)
  assert.deepEqual((await peer.state()).room.messages, shared)
  await record(a)
  await button(a, 'Group chat').click()
  await button(a, 'Record voice message').waitFor()
  assert.equal(await a.evaluate(() => window.track.readyState), 'ended')
  await a.evaluate(() => (window.deny = true))
  await button(a, 'Record voice message').click()
  await stage(a, 'error')
  await capture(a, 'error')
  await button(a, 'Discard voice message').click()
  if (process.argv.includes('--long')) {
    await a.evaluate(() => (window.deny = false))
    await record(a)
    await a.locator('.voice-recorder[data-stage="preview"]').waitFor({ timeout: 75000 })
    assert.equal(await a.evaluate(() => window.track.readyState), 'ended')
    assert.equal(await a.locator('.voice-recorder time').innerText(), '1:00')
    await send(a)
    assert.equal((await owner.state()).room.messages.at(-1).media[0].duration, 60)
    console.log('Verified 60-second auto-stop and delivery.')
  }
  assert.deepEqual(issues, [])
  console.log(
    wk ? 'WebKit' : 'Chrome',
    'verified voice-note preview, rerecord, discard, scoped WAV playback, group and private delivery, denial and microphone cleanup.',
  )
} finally {
  await web.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
