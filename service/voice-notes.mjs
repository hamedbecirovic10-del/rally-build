import { uid } from './ledger-core.mjs'
import { recording } from './voice.mjs'

// Only canonical 16 kHz microphone PCM enters recording(). The client never
// supplies a container, filename, content type, storage key or playback URL.
export async function prepareVoiceNote(pcm) {
  const wav = recording(pcm)
  const bytes = Buffer.from(await wav.arrayBuffer())
  const samples = bytes.readUInt32LE(40) / 2
  const bars = 38
  const waveform = Array.from({ length: bars }, (_, i) => {
    const start = Math.floor((i * samples) / bars)
    const end = Math.floor(((i + 1) * samples) / bars)
    let peak = 0
    for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(bytes.readInt16LE(44 + j * 2)))
    return Math.round((peak / 32768) * 1000) / 1000
  })
  return {
    id: 'rf_' + uid(),
    name: 'Voice message.wav',
    mime: wav.type,
    bytes,
    voice: true,
    duration: samples / bytes.readUInt32LE(24),
    waveform,
  }
}
