import { chromium, webkit } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

// Real local WebSockets and browser audio pipelines. Use synthetic
// microphones and an offline speech provider, never the tester's devices.
const mp3 = execFileSync('ffmpeg', [
  '-loglevel',
  'error',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=960:duration=1.5',
  '-f',
  'mp3',
  'pipe:1',
])
const turns = [
  'Wir sehen uns nachher.',
  'Rally, worauf achten wir bei der Generalprobe?',
  'Bonjour Rally, quel est le prochain point de notre répétition ?',
  'こんにちは、ラリー、最後に何を確認しますか？',
]
const answers = [
  'Wir testen den Projektor und den Ton.',
  'On vérifie les micros.',
  '最後に照明を確認します。',
]
const recordings = [],
  questions = [],
  spoken = [],
  issues = []
async function provider(url, options) {
  if (url === 'https://api.openai.com/v1/audio/transcriptions') {
    const file = options.body.get('file')
    recordings.push(file.size)
    return Response.json({ text: turns[recordings.length - 1] })
  }
  if (url === 'https://api.openai.com/v1/chat/completions') {
    questions.push(JSON.parse(options.body).messages.at(-1).content)
    return Response.json({ choices: [{ message: { content: answers[questions.length - 1] } }] })
  }
  if (url === 'https://api.openai.com/v1/audio/speech') {
    spoken.push(JSON.parse(options.body).input)
    return new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg' } })
  }
  issues.push('Unexpected provider request')
  return new Response(null, { status: 503 })
}

function audioFixture(frequency) {
  Object.defineProperty(navigator, 'mediaDevices', { value: {} })
  navigator.mediaDevices.getUserMedia = async () => {
    const context = new AudioContext()
    await context.resume()
    const osc = context.createOscillator(),
      gain = context.createGain(),
      out = context.createMediaStreamDestination()
    gain.gain.value = 0
    osc.frequency.value = frequency
    osc.connect(gain).connect(out)
    osc.start()
    window.mic = { context, gain, track: out.stream.getAudioTracks()[0] }
    return out.stream
  }
  // Sample the final playout mix before silencing the synthetic test output.
  // Distinct frequencies identify the two microphones and the decoded reply.
  window.heard = { 440: 0, 660: 0, 960: 0 }
  const connect = AudioNode.prototype.connect
  const meters = new WeakMap()
  AudioNode.prototype.connect = function (destination, ...args) {
    if (destination !== this.context.destination) return connect.call(this, destination, ...args)
    if (!meters.has(destination)) {
      const ctx = this.context
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      const gain = ctx.createGain()
      gain.gain.value = 0
      connect.call(analyser, gain)
      connect.call(gain, destination)
      meters.set(destination, analyser)
      const samples = new Float32Array(analyser.fftSize)
      const timer = setInterval(() => {
        if (ctx.state === 'closed') return clearInterval(timer)
        analyser.getFloatTimeDomainData(samples)
        let cycles = 0
        for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0.01 && samples[i] >= 0.01) cycles++
        const hz = (cycles * ctx.sampleRate) / samples.length
        for (const target of [440, 660, 960]) if (Math.abs(hz - target) < 38) window.heard[target]++
      }, 20)
    }
    connect.call(this, meters.get(destination), ...args)
    return destination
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
const directory = mkdtempSync(join(tmpdir(), 'rally-group-call-'))
const app = application({ directory, env: { OPENAI_API_KEY: 'test' }, provider })
const origin = await app.listen()
const button = (p, name) => p.getByRole('button', { name, exact: true })
const bar = (p) => p.locator('.group-call')
const dialog = (p) => p.getByRole('dialog', { name: 'Group call' })
const transcript = (p) => dialog(p).locator('[aria-label="Live transcript"]')
const tile = (p, id) => dialog(p).locator('.call-tile[data-member="' + id + '"]')
const roster = (p, id) => p.locator('.group-call-person[data-member="' + id + '"]')
const tone = (p) =>
  p.evaluate(() => {
    const { context, gain } = window.mic
    gain.gain.setValueAtTime(0.42, context.currentTime)
    gain.gain.setValueAtTime(0, context.currentTime + 0.65)
  })
const heard = (p, hz) => p.waitForFunction((h) => window.heard[h] > 4, hz)
const track = (p) => p.evaluate(() => window.mic.track.readyState)
const desktop = { width: 1400, height: 900 }
const phone = { width: 320, height: 680 }
async function account(name, frequency, viewport = desktop) {
  const page = await web.newPage({ viewport, hasTouch: viewport === phone })
  page.on('pageerror', (err) => issues.push(err.message))
  page.setDefaultTimeout(8500)
  await page.addInitScript(audioFixture, frequency)
  const post = async (path, data, status = 200) => {
    const response = await page.request.post(origin + '/api/' + path, { data })
    assert.equal(response.status(), status, path)
    return response.json()
  }
  const state = async (room) =>
    (await page.request.get(origin + '/api/state' + (room ? '?room=' + room : ''))).json()
  await post('signup', { name, email: name + '@example.test', password: randomUUID() })
  const actor = (await state()).me.id
  return { page, id: actor, state, act: (action, data, status) => post(action, { actor, ...data }, status) }
}
async function start(p, room, active = false) {
  await p.goto(origin + '/?room=' + room)
  await button(p, active ? 'Join group call' : 'Group call').click()
  await p.locator('.group-call[data-stage="confirm"]').waitFor()
  assert.equal(await p.evaluate(() => !!window.mic), false)
  if (active) await capture(p, 'confirm-phone', bar(p))
  await button(bar(p), 'Join group call').click()
  await dialog(p).waitFor()
  await tile(p, 'rally').waitFor()
  await transcript(p).waitFor()
  assert.equal(await track(p), 'live')
}
async function minimize(p) {
  await button(dialog(p), 'Minimize call').click()
  await dialog(p).waitFor({ state: 'hidden' })
  await bar(p).waitFor()
  assert.equal(await track(p), 'live')
}
async function capture(p, label, element = dialog(p)) {
  const name = 'qa/group-call-' + (wk ? 'wk-' : '') + label + '.png'
  await p.screenshot({ path: name, animations: 'disabled' })
  assert(await element.evaluate((el) => el.clientWidth >= el.scrollWidth - 1), name)
}
async function until(check, message) {
  const end = Date.now() + 8500
  while (!(await check())) {
    assert(Date.now() < end, message)
    await sleep(45)
  }
}

const owner = await account('Robin', 440)
const peer = await account('Aleksandra', 660, phone)
const outsider = await account('Sky', 510)
const observer = await account('Morgan', 510)
const a = owner.page,
  b = peer.page,
  c = outsider.page,
  d = observer.page
try {
  mkdirSync('qa', { recursive: true })
  const { room } = await owner.act('create', { name: 'Launch crew' })
  const { code } = await owner.act('invite', { room })
  await peer.act('join', { code })
  await observer.act('join', await owner.act('invite', { room }))
  const other = (await outsider.act('create', { name: 'Other room' })).room
  await outsider.act('call', { room }, 403)
  await start(c, other)
  await start(a, room)
  await start(b, room, true)
  await d.goto(origin + '/?room=' + room)
  await button(d, 'Join group call').click()
  await d.locator('.group-call[data-stage="confirm"]').waitFor()
  await Promise.all([tile(a, peer.id).waitFor(), tile(b, owner.id).waitFor()])
  assert.equal(await tile(c, owner.id).count(), 0)
  assert.equal(await tile(a, outsider.id).count(), 0)
  assert.equal(await tile(a, observer.id).count(), 0)
  assert.equal((await owner.state(room)).room.call.count, 2)
  assert.equal((await outsider.state(other)).room.call.count, 1)
  await capture(a, 'live')
  await capture(b, 'phone')
  await minimize(a)
  await button(dialog(b), 'Mute microphone').click()
  assert.equal(await b.evaluate(() => window.mic.track.enabled), false)
  await until(
    async () => (await tile(b, peer.id).getAttribute('data-muted')) === 'true',
    'Muted tile was not updated',
  )
  await until(
    async () => (await roster(a, peer.id).getAttribute('aria-label')).includes('muted'),
    'Mute status not relayed',
  )
  await tone(b)
  await sleep(1550)
  assert.equal(recordings.length, 0)
  assert.equal(await a.evaluate(() => window.heard[660]), 0)
  await button(dialog(b), 'Unmute microphone').click()
  await capture(a, 'compact', bar(a))
  await tone(a)
  await heard(b, 440)
  assert.equal(await tile(b, owner.id).getAttribute('data-speaking'), 'true')
  await until(() => recordings.length === 1, 'No transcription')
  await button(bar(a), 'Expand call').click()
  for (const p of [a, b]) await transcript(p).getByText(turns[0], { exact: true }).waitFor()
  assert.deepEqual(questions, [])
  assert.deepEqual(spoken, [])
  assert.deepEqual((await owner.state(room)).room.messages, [])

  const speakers = [peer, owner, peer]
  for (const [index, caller] of speakers.entries()) {
    const speaker = caller.page
    const ask = turns[index + 1].split(/, |、/).at(-1)
    await tone(speaker)
    if (index === 0) await heard(a, 660)
    await Promise.all(
      [a, b].map((p) =>
        until(
          async () => (await dialog(p).getAttribute('data-bot-speaking')) === 'true',
          'Missing assistant playback indicator',
        ),
      ),
    )
    await Promise.all([heard(a, 960), heard(b, 960)])
    for (const p of [a, b]) assert.equal(await p.evaluate(() => window.mic.track.enabled), false)
    await capture(speaker, 'reply-' + index)
    assert.equal(spoken[index], answers[index])
    assert(questions[index].includes(ask))
    await Promise.all([a, b].map((p) => p.waitForFunction(() => window.mic.track.enabled)))
    for (const p of [a, b]) {
      await transcript(p).getByText(ask, { exact: false }).waitFor()
      await transcript(p).getByText(answers[index], { exact: true }).waitFor()
      await p.locator('.message.from-agent').getByText(answers[index], { exact: true }).waitFor()
    }
    await Promise.all([a, b].map((p) => p.evaluate(() => (window.heard[960] = 0))))
  }
  assert.equal(recordings.length, turns.length)
  assert(recordings.every((n) => n > 8000))
  assert.deepEqual(spoken, answers)
  assert.equal(questions.length, answers.length)
  assert(!questions.some((q) => q.includes(turns[0])))
  const current = (await peer.state(room)).room
  assert.deepEqual(
    current.messages.filter((m) => m.bot).map((m) => m.text),
    answers,
  )
  assert.deepEqual(
    current.messages.filter((m) => !m.bot).map((m) => [m.actor, m.platform, m.spoken]),
    speakers.map((s) => [s.id, 'call', true]),
  )
  assert.equal(current.messages.length, answers.length * 2)
  assert.deepEqual(current.private, [])
  assert(!JSON.stringify(current).includes(turns[0]))
  assert(!JSON.stringify(await observer.state(room)).includes(turns[0]))
  assert.equal(await d.evaluate(() => !!window.mic), false)
  assert.equal(await d.locator('[aria-label="Live transcript"]').count(), 0)
  assert(!(await d.locator('body').textContent()).includes(turns[0]))
  await d.locator('.message.from-agent').getByText(answers.at(-1), { exact: true }).waitFor()
  assert.deepEqual((await outsider.state(other)).room.messages, [])
  for (const item of [...turns, ...answers]) assert(!(await transcript(c).textContent()).includes(item))
  assert.deepEqual(await c.evaluate(() => Object.values(window.heard)), [0, 0, 0])
  await minimize(b)
  await button(b, 'Private agent chat').click()
  await bar(b).waitFor({ state: 'hidden' })
  await tile(a, peer.id).waitFor({ state: 'hidden' })
  assert.equal(await b.locator('[aria-label="Live transcript"]').count(), 0)
  assert.equal(await track(b), 'ended')
  await button(dialog(a), 'Leave group call').click()
  await dialog(a).waitFor({ state: 'hidden' })
  assert.equal(await a.locator('[aria-label="Live transcript"]').count(), 0)
  assert.equal(await track(a), 'ended')
  await until(async () => !(await owner.state(room)).room.call, 'Roster remained live after everyone left')
  // Someone who joins later must not receive the previous call's transcript.
  await button(bar(d), 'Join group call').click()
  await transcript(d).waitFor()
  await tile(d, observer.id).waitFor()
  for (const item of [...turns, ...answers]) assert(!(await transcript(d).textContent()).includes(item))
  await button(dialog(d), 'Leave group call').click()
  assert.equal(await track(d), 'ended')
  await button(dialog(c), 'Leave group call').click()
  assert.equal(await track(c), 'ended')
  assert.deepEqual(issues, [])
  console.log(
    wk ? 'WebKit' : 'Chrome',
    'verified group audio, participant-only transcripts, multilingual wake turns, playout, mute, hangup and room isolation.',
  )
} catch (error) {
  for (const [idx, p] of [a, b, c, d].entries()) {
    await p
      .screenshot({ path: 'qa/group-call-' + (wk ? 'wk-' : '') + 'fail-' + idx + '.png' })
      .catch(() => {})
    console.warn(await p.evaluate(() => window.heard).catch(() => null))
  }
  console.warn({ issues, recordings, questions: questions.length, spoken: spoken.length })
  throw error
} finally {
  await web.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
