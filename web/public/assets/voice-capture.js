// Runs on the browser audio thread. Average to 16 kHz mono and deliver
// 40 ms frames. No audio is sent to the speakers or saved on disk.
class RallyCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Int16Array(640)
    this.offset = this.count = this.sum = this.phase = 0
  }

  process(inputs) {
    const samples = inputs[0][0]
    if (!samples) return true
    for (const sample of samples) {
      this.sum += sample
      this.count++
      this.phase += 16000
      if (this.phase < sampleRate) continue
      this.phase -= sampleRate
      this.frame[this.offset++] = Math.round(Math.max(-1, Math.min(1, this.sum / this.count)) * 32767)
      this.count = this.sum = 0
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('rally-capture', RallyCapture)
