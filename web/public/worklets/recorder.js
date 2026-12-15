/* Callout recorder: copies its input to the main thread as raw float32 PCM (lossless, unlike MediaRecorder).
 * Used by the Voice lab to record the raw microphone and by the latency tests.
 *
 * Messages in:  'stop' (flush and finish)
 * Messages out: { frame, channels: Float32Array[] } about every 2048 frames; `frame` is the context's
 *               currentFrame at the first sample of the chunk. Buffers are transferred, not copied.
 *               { done: true } after 'stop'.
 */
const CHUNK = 2048

class CalloutRecorder extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.count = Math.max(1, (options && options.processorOptions && options.processorOptions.channels) || 1)
    this.fill = 0
    this.startFrame = 0
    this.bufs = this.alloc()
    this.stopped = false
    this.port.onmessage = (event) => {
      if (event.data === 'stop') this.stopped = true
    }
  }

  alloc() {
    return Array.from({ length: this.count }, () => new Float32Array(CHUNK))
  }

  flush() {
    if (this.fill === 0) return
    const channels = this.bufs.map((b) => (this.fill === CHUNK ? b : b.slice(0, this.fill)))
    this.port.postMessage({ frame: this.startFrame, channels }, channels.map((c) => c.buffer))
    this.bufs = this.alloc()
    this.fill = 0
  }

  process(inputs) {
    const input = inputs[0] || []
    const frames = (input[0] && input[0].length) || 128
    if (this.fill === 0) this.startFrame = currentFrame
    for (let c = 0; c < this.count; c++) {
      const src = input[c] || input[0]
      const dst = this.bufs[c]
      if (src) dst.set(src, this.fill)
      else dst.fill(0, this.fill, this.fill + frames)
    }
    this.fill += frames
    if (this.fill + 128 > CHUNK) this.flush()
    if (this.stopped) {
      this.flush()
      this.port.postMessage({ done: true })
      return false
    }
    return true
  }
}

registerProcessor('callout-recorder', CalloutRecorder)
