import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addressed, createDetector } from '../service/group-speech.mjs'

test('only a leading wake name addresses the agent, preserving the spoken request', () => {
  for (const [spoken, request] of [
    ['Rally', ''],
    ['Hey, Rally!', ''],
    ['  Hallo Rally ...  ', ''],
    ['RALLY, make a list.', 'make a list.'],
    ['Hey. Rally! Can you check?', 'Can you check?'],
    ['@Rally: are we meeting today?', 'are we meeting today?'],
    ['Rally, is Vienna an option?', 'is Vienna an option?'],
    ['Hallo Rally wie spät ist es?', 'wie spät ist es?'],
    ['Servus, Rally – was kostet das?', 'was kostet das?'],
    ['Hola Rally, ¿a qué hora?', '¿a qué hora?'],
    ['Bonjour Rally, ça va ?', 'ça va ?'],
    ['Ćao Rally, gdje se nalazimo?', 'gdje se nalazimo?'],
    ['Merhaba Rally, plan nedir?', 'plan nedir?'],
    ['Привет, Ралли! Что решили?', 'Что решили?'],
    ['Привіт Ралі, де зустрінемось?', 'де зустрінемось?'],
    ['مرحبا يا رالي، أين نلتقي؟', 'أين نلتقي؟'],
    ['היי ראלי, מתי נפגשים?', 'מתי נפגשים?'],
    ['नमस्ते रैली, आज का काम?', 'आज का काम?'],
    ['こんにちは、ラリーさん、明日の予定は？', '明日の予定は？'],
    ['嘿，拉利，我们几点见？', '我们几点见？'],
    ['你好Rally明天几点？', '明天几点？'],
    ['안녕 랠리야, 언제 만날까?', '언제 만날까?'],
    ['Rally, remind Rally tomorrow', 'remind Rally tomorrow'],
  ])
    assert.equal(addressed(spoken), request, spoken)
})

test('name discussions, quoted speech, embedded words and near-sounding names stay silent', () => {
  for (const speech of [
    null,
    undefined,
    123,
    '',
    '   ',
    'hey',
    'Can you ask Rally?',
    'I said Hey Rally, help!',
    'Rallying now',
    'Rallye Dakar',
    'Rally’s plan',
    'Rally said yes.',
    'Rally is offline',
    'Rally car race',
    'Rally hat das schon erklärt.',
    'ラリーは何と言いましたか？',
    '拉力赛什么时候开始？',
    'Ралли сказал нет',
    'This includes @Rally',
    'Hey Riley',
    'Really, can you?',
    'Larry, go!',
    'Hi there, Rally',
    '"Rally, plan this!"',
  ])
    assert.equal(addressed(speech), undefined, String(speech))
})

const samples = 640
const silence = Buffer.alloc(samples * 2)
function tone(volume) {
  const pcm = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++)
    pcm.writeInt16LE(Math.round(volume * Math.sin((2 * Math.PI * 180 * i) / 16000)), i * 2)
  return pcm
}
const voice = tone(4800)
function fixture() {
  const turns = []
  const { frame, reset } = createDetector((bytes) => {
    turns.push(bytes)
  })
  const repeat = (n, pcm = silence) => {
    for (let i = 0; i < n; i++) frame(pcm)
  }
  return { turns, frame, reset, repeat }
}

test('silence, background levels and isolated pops do not trigger transcription', () => {
  const { turns, repeat } = fixture()
  repeat(1800)
  repeat(1000, tone(110))
  repeat(1, tone(32767))
  repeat(40)
  repeat(3, voice)
  repeat(30)
  assert.deepEqual(turns, [])
})

test('soft beginnings, pauses and trailing syllables survive in one copied PCM buffer', () => {
  const { turns, frame, repeat } = fixture()
  const soft = tone(120)
  const reused = Buffer.from(voice)
  repeat(60)
  repeat(6, soft)
  repeat(6, reused)
  reused.fill(0)
  repeat(16)
  const view = new Uint8Array(Buffer.concat([Buffer.alloc(5), voice]).subarray(5))
  frame(view)
  assert.deepEqual(turns, [])
  repeat(17)
  assert.equal(turns.length, 1)
  assert(Buffer.isBuffer(turns[0]))
  const stretch = (n, sound) => Array(n).fill(sound)
  assert.deepEqual(
    turns[0],
    Buffer.concat([
      ...stretch(6, soft),
      ...stretch(6, voice),
      ...stretch(16, silence),
      voice,
      ...stretch(17, silence),
    ]),
  )
  repeat(100)
  assert.equal(turns.length, 1)
})

test('caption eligibility counts the quietest nonzero sample, even before activation', () => {
  const admissions = []
  const detector = createDetector((_, admission) => admissions.push(admission))
  for (const sound of [silence, tone(1)]) {
    detector.frame(sound, 1)
    for (let i = 0; i < 6; i++) detector.frame(voice, 2)
    for (let i = 0; i < 17; i++) detector.frame(silence, 3)
  }
  assert.deepEqual(admissions, [2, 1])
})

test('each turn is at most 25 seconds, and a long speech resumes without gaps or duplicates', () => {
  const { turns, repeat } = fixture()
  repeat(625, voice)
  assert.equal(turns.length, 1)
  assert.equal(turns[0].length, 25000 * 32)
  repeat(7, voice)
  repeat(17)
  assert.equal(turns.length, 2)
  assert.equal(turns[1].length, 24 * 1280)
  assert.deepEqual(turns[1].subarray(0, 1280), voice)
})

test('reset and malformed audio drop all partial speech. Each speaker owns their own detector.', () => {
  const a = fixture(),
    b = fixture()
  a.repeat(20, voice)
  b.repeat(20, tone(9100))
  a.reset()
  a.repeat(17)
  b.repeat(17)
  assert.equal(b.turns.length, 1)
  assert.equal(a.turns.length, 0)
  a.repeat(10, voice)
  a.frame(Buffer.alloc(1024))
  a.repeat(17)
  assert.equal(a.turns.length, 0)
  a.repeat(10, tone(3800))
  a.repeat(17)
  assert.equal(a.turns.length, 1)
  assert.equal(a.turns[0].length, (6 + 10 + 17) * 1280)
  assert.deepEqual(a.turns[0].subarray(6 * 1280, 7 * 1280), tone(3800))
})
