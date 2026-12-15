/* Callout GTCRN worklet: the same gtcrn.wasm and the same framing as @sapphi-red/web-noise-suppressor, but
 * the wasm is instantiated synchronously in the constructor. Loaded as 'callout-gtcrn'.
 *
 * Why it exists: the stock worklet instantiates asynchronously, so a fresh node outputs silence until the model
 * is up and, worse, produces silence for the whole render in an OfflineAudioContext (the render never yields to
 * the event loop). The Voice lab renders its Max option offline, and the engine no longer swallows the first
 * words after switching to it.
 *
 * Latency is unchanged (there is no slack to remove): a frame is 768 samples at 48 kHz = 6 render blocks. As in
 * the stock worklet the frame is processed in its last block and the first 128 samples of the result are emitted
 * in that same block (640 samples of buffering). The other ~890 samples (1530 measured in total) are the model's
 * own 16 ms STFT window plus the 48 -> 16 kHz resampler inside the wasm.
 *
 * ABI (gtcrn.wasm, minified exports): c memory, d __wasm_call_ctors, e gtcrn_create, f free, g gtcrn_destroy,
 * i gtcrn_process (16 kHz), j gtcrn_process_48k, k malloc; imports a.a assert, a.b resize heap.
 * gtcrn_process_48k(state, inPtr, outPtr) takes and returns 768 float32 samples (no scaling).
 *
 * processorOptions: { wasmBinary: ArrayBuffer }
 * Messages in:  'destroy'
 * Messages out: { ready: true, delaySamples } once, or { error: string }
 */

const FRAME = 768
const RING = 4096

/** Smallest buffering delay (samples) that always has the output computed, for render block size q. */
function pickDelay(q) {
  for (let d = 0; d < 2 * FRAME; d++) {
    let ok = true
    for (let m = 0; m < FRAME && ok; m++) {
      const end = q * m + q
      const ready = Math.floor(end / FRAME) * FRAME // content below this index has been computed
      const last = end - 1 - d
      if (last >= 0 && last >= ready) ok = false
    }
    if (ok) return d
  }
  return FRAME
}

class CalloutGtcrn extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.dead = false
    this.ready = false
    this.delay = -1
    this.t = 0
    this.fill = 0
    this.frame = new Float32Array(FRAME)
    this.ring = new Float32Array(RING)
    this.port.onmessage = (event) => {
      if (event.data === 'destroy') this.destroy()
    }
    try {
      this.init(options.processorOptions.wasmBinary)
    } catch (err) {
      this.dead = true
      this.port.postMessage({ error: String((err && err.message) || err) })
    }
  }

  init(binary) {
    let memory = null
    const imports = {
      a: {
        a: () => {
          throw new Error('gtcrn: assertion failed')
        },
        b: (requested) => {
          try {
            memory.grow(Math.ceil((requested - memory.buffer.byteLength) / 65536))
            return 1
          } catch {
            return 0
          }
        },
      },
    }
    const instance = new WebAssembly.Instance(new WebAssembly.Module(binary), imports)
    const x = instance.exports
    memory = x.c
    x.d()
    this.x = x
    this.state = x.e()
    this.inPtr = x.k(FRAME * 4)
    this.outPtr = x.k(FRAME * 4)
    if (!this.state || !this.inPtr || !this.outPtr) throw new Error('gtcrn: out of memory')
    this.ready = true
    this.port.postMessage({ ready: true })
  }

  runFrame(base) {
    const x = this.x
    let heap = new Float32Array(x.c.buffer)
    heap.set(this.frame, this.inPtr >> 2)
    x.j(this.state, this.inPtr, this.outPtr)
    heap = new Float32Array(x.c.buffer)
    const o = this.outPtr >> 2
    const ring = this.ring
    for (let i = 0; i < FRAME; i++) ring[(base + i) & (RING - 1)] = heap[o + i]
  }

  destroy() {
    if (this.dead) return
    this.dead = true
    this.ready = false
    try {
      this.x.g(this.state)
      this.x.f(this.inPtr)
      this.x.f(this.outPtr)
    } catch {
      /* already gone */
    }
  }

  process(inputs, outputs) {
    if (this.dead) return false
    const output = outputs[0] && outputs[0][0]
    if (!output) return true
    if (!this.ready) {
      output.fill(0)
      return true
    }
    const q = output.length
    if (this.delay < 0) {
      this.delay = pickDelay(q)
      this.port.postMessage({ ready: true, delaySamples: this.delay })
    }
    const input = inputs[0] && inputs[0][0]
    const frame = this.frame
    for (let i = 0; i < q; i++) {
      frame[this.fill++] = input ? input[i] : 0
      if (this.fill === FRAME) {
        this.runFrame(this.t + i + 1 - FRAME)
        this.fill = 0
      }
    }
    const ring = this.ring
    const t = this.t
    const d = this.delay
    for (let i = 0; i < q; i++) {
      const c = t + i - d
      output[i] = c >= 0 ? ring[c & (RING - 1)] : 0
    }
    this.t = t + q
    return true
  }
}

registerProcessor('callout-gtcrn', CalloutGtcrn)
