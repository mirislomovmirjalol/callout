/* Callout seat meter: the ears of the seat finder (src/lib/audio/seats.ts). Input 0 is my raw microphone, inputs 1.. are
 * club teammates' received voices. Every 512 samples it takes the mean square of each input (0 when unconnected)
 * and posts them in batches. Nothing is played: the output stays silent, it is connected only so the node runs.
 *
 * Messages in:  'stop'
 * Messages out: Float32Array of BATCH frames x numberOfInputs values (frame-major), about every 0.34 s at 48 kHz.
 */
const FRAME = 512
const BATCH = 32

class SeatMeter extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.inputCount = options.numberOfInputs
    this.sums = new Float64Array(this.inputCount)
    this.samples = 0
    this.frames = 0
    this.batch = new Float32Array(BATCH * this.inputCount)
    this.alive = true
    this.port.onmessage = (event) => {
      if (event.data === 'stop') this.alive = false
    }
  }

  process(inputs) {
    let quantum = 128
    for (let i = 0; i < this.inputCount; i++) {
      const channels = inputs[i]
      if (!channels || channels.length === 0) continue
      quantum = channels[0].length
      let s = 0
      for (const ch of channels) for (let k = 0; k < ch.length; k++) s += ch[k] * ch[k]
      this.sums[i] += s / channels.length
    }
    this.samples += quantum
    if (this.samples >= FRAME) {
      const at = this.frames * this.inputCount
      for (let i = 0; i < this.inputCount; i++) {
        this.batch[at + i] = this.sums[i] / this.samples
        this.sums[i] = 0
      }
      this.samples = 0
      this.frames += 1
      if (this.frames === BATCH) {
        this.port.postMessage(this.batch)
        this.batch = new Float32Array(BATCH * this.inputCount)
        this.frames = 0
      }
    }
    return this.alive
  }
}

registerProcessor('seat-meter', SeatMeter)
