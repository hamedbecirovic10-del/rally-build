// Look only at the beginning of a turn. Speech recognizers often insert a
// comma or full stop after a greeting. Keep the rest in the speaker's language.
const greetings = [
  'hey|hello|hi|ok(?:ay)?|good (?:morning|evening|afternoon)',
  'hallo|servus|moin|guten (?:tag|morgen|abend)|grüß dich|grüezi|hoi|hé|hej|hei|ej',
  'salut|bonjour|bonsoir|coucou|ciao|buongiorno|buonasera|hola|oye|buenas|olá|oi',
  'ahoj|cześć|szia|zdravo|pozdrav|ćao|bok|merhaba|selam|привет|привіт|эй|здраво|γεια σου',
  'يا|مرحبً?اً?(?: يا)?|أهلاً?(?: يا)?|שלום|היי|नमस्ते|हे|हाय|안녕(?:하세요)?',
]
const greeting = new RegExp('^(?:' + greetings.join('|') + ')[\\s,.:;!?،؛؟！？，。、…–—]+', 'iu')
const eastGreeting = /^(?:こんにちは|もしもし|ねえ|やあ|你好|您好|嗨|嘿|哈囉|哈喽)[\s,.:;!?！？，。、…–—]*/u
const wake =
  /^@?(?:rally|ралли|рэлли|ралі|рали|ράλι|رالي|رالّي|ראלי|रैली|रॅली|র‍্যালি|ラリー(?:さん)?|拉力|拉利|랠리야?|แรลลี่)/iu
const separator = /^[\s,.:;!?،؛؟।！？，。、…–—]+/u
const discussed =
  /^(?:is|was|has|had|does|did|said|says|told|asked|knows|thinks|suggests|gave|sent|works|seems|sounds|called|around|car|cars|driver|racing|point|ist|war|hat|sagt|meint|kann|wird|сказал|сказала|говорит|est|dit|a dit|es|dijo|dice|è|ha detto)(?:\s|$|[.,?!:])/iu

export function addressed(text) {
  if (typeof text !== 'string') return
  const utterance = text.trim().normalize('NFC')
  const hello = greeting.exec(utterance) || eastGreeting.exec(utterance)
  const rest = utterance.slice(hello?.[0].length ?? 0)
  const name = wake.exec(rest)
  if (!name) return
  const tail = rest.slice(name[0].length)
  if (!tail) return ''
  // Some writing systems do not separate the vocative with a space.
  if (!hello && /^(?:赛|賽|は|が|の|について)/u.test(tail)) return
  if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Thai}]/u.test(tail)) return tail
  const boundary = separator.exec(tail)
  if (!boundary) return
  const request = tail.slice(boundary[0].length)
  // "Rally said …" discusses the assistant. "Rally, is this …?" asks it.
  if (!hello && !name[0].startsWith('@') && !boundary[0].trim() && discussed.test(request)) return
  return request
}

const bytesPerFrame = 640 * 2
const maxFrames = 25000 / 40
const trailing = 17
const attack = 4
const lookback = 6

// One detector per unmuted speaker. Keep a short moving buffer before
// activation, so the softer first syllable of the wake name is preserved.
export function createDetector(onTurn) {
  let frames = []
  let speech = 0
  let quiet = 0
  let floor = 0
  function reset() {
    frames = []
    speech = quiet = floor = 0
  }
  function frame(pcm, admission) {
    if (pcm?.byteLength !== bytesPerFrame) return reset()
    if (!Buffer.isBuffer(pcm)) {
      if (ArrayBuffer.isView(pcm)) pcm = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
      else if (pcm instanceof ArrayBuffer) pcm = Buffer.from(pcm)
      else return reset()
    }
    let power = 0
    for (let i = 0; i < bytesPerFrame; i += 2) {
      const sample = pcm.readInt16LE(i)
      power += sample * sample
    }
    const rms = Math.sqrt(power / 640) / 32768
    // Copy before returning. Some transports reuse the same receive buffer.
    frames.push({ bytes: Buffer.from(pcm), admission, silent: power === 0 })
    if (speech < attack) {
      if (frames.length > lookback + attack) frames.shift()
      const loud = rms > Math.max(0.008, floor * 3)
      if (!loud) floor = Math.min(0.025, floor * 0.93 + rms * 0.07)
      speech = loud ? speech + 1 : Math.max(0, speech - 1)
      if (speech < attack) return
    }
    // A lower release threshold avoids cutting off quiet words. Wait 680 ms
    // through natural pauses, even if the last syllable itself is very short.
    quiet = rms > Math.max(0.005, floor * 1.8) ? 0 : quiet + 1
    if (quiet < trailing && frames.length < maxFrames) return
    // Joining during digital silence should not hide the first full caption.
    // Even a single nonzero sample in the pre-roll belongs to the old audience.
    const cohort = frames.find((entry) => !entry.silent).admission
    const turn = Buffer.concat(frames.map((entry) => entry.bytes))
    frames = []
    speech = quiet = 0
    return onTurn(turn, cohort)
  }
  return { frame, reset }
}
