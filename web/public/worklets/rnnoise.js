/* Callout RNNoise worklet: the same rnnoise.wasm (and the same math) as @sapphi-red/web-noise-suppressor,
 * but with the shortest buffering the algorithm allows. Loaded as 'callout-rnnoise'.
 *
 * Why not 10 ms
 *   RNNoise works on 480-sample frames (10 ms) with a 960-sample analysis window: the output frame that
 *   comes back after you feed frame k is the denoised frame k-1 (the first half of window k overlapped
 *   with the second half of window k-1). Every output sample therefore depends on the whole of frame k, so
 *   the hard floor is 2 frames = 960 samples = 20 ms. Nothing in this file can beat that without changing the
 *   model's output.
 *
 * What this file removes
 *   The stock worklet re-buffers in a 1920-sample ring and emits with a fixed 1280-sample read offset, which
 *   adds 992 samples (20.67 ms). Here every output sample is emitted at the earliest render block that already
 *   holds its last input sample, which is the real floor for 128-sample blocks: 928 samples (19.33 ms).
 *   Output is sample-for-sample identical to the stock worklet when both start their 480-sample frames at the
 *   same point of the signal (checked: max abs difference 0 over 280000 samples), only earlier. The frame phase
 *   depends on when a node is created, so two nodes fed the same signal at different times differ slightly.
 *
 * ABI (rnnoise.wasm / rnnoise_simd.wasm, emscripten, imports env.{emscripten_memcpy_big, emscripten_resize_heap,
 * __assert_fail}): rnnoise_create(0) -> state; rnnoise_process_frame(state, outPtr, inPtr) on 480 float32
 * samples scaled to the int16 range (x * 32767 in, / 32767 out); returns the voice probability.
 *
 * The wasm is instantiated synchronously in the constructor so the node works in OfflineAudioContext too and
 * has no silent start-up gap.
 *
 * processorOptions: { wasmBinary: ArrayBuffer }
 * Messages in:  'destroy'
 * Messages out: { ready: true, delaySamples } once, or { error: string }
 */

const FRAME = 480
const SCALE = 32767
const RING = 4096 // power of two, > 2 frames of content

/** Smallest delay D (samples) that is always already computed when its block is emitted, for block size q. */
function pickDelay(q) {
  for (let d = FRAME; d < 3 * FRAME; d++) {
    let ok = true
    for (let m = 0; m < FRAME && ok; m++) {
      const end = q * m + q // input available at the end of this render block
      const ready = (Math.floor(end / FRAME) - 1) * FRAME // content below this index has been computed
      const last = end - 1 - d // newest content sample emitted in this block
      if (last >= 0 && last >= ready) ok = false
    }
    if (ok) return d
  }
  return 2 * FRAME
}

class CalloutRnnoise extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.dead = false
    this.ready = false
    this.delay = 0
    this.t = 0 // input samples seen so far
    this.fill = 0
    this.frames = 0 // completed frames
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
      env: {
        emscripten_memcpy_big: (dest, src, num) => {
          new Uint8Array(memory.buffer).copyWithin(dest, src, src + num)
        },
        emscripten_resize_heap: (requested) => {
          try {
            memory.grow(Math.ceil((requested - memory.buffer.byteLength) / 65536))
            return 1
          } catch {
            return 0
          }
        },
        __assert_fail: () => {
          throw new Error('rnnoise: assertion failed')
        },
      },
    }
    const instance = new WebAssembly.Instance(new WebAssembly.Module(binary), imports)
    const x = instance.exports
    memory = x.memory
    if (x.emscripten_stack_init) x.emscripten_stack_init()
    x.__wasm_call_ctors()
    if (x.rnnoise_get_frame_size() !== FRAME) throw new Error('rnnoise: unexpected frame size')
    this.x = x
    this.state = x.rnnoise_create(0)
    this.inPtr = x.malloc(FRAME * 4)
    this.outPtr = x.malloc(FRAME * 4)
    if (!this.state || !this.inPtr || !this.outPtr) throw new Error('rnnoise: out of memory')
    // The stock worklet runs one silent frame through the network before the first real one. Do the same, so
    // the RNN state (and so every output sample) is identical to it.
    this.ready = true
    this.runFrame(true)
    this.port.postMessage({ ready: true })
  }

  runFrame(warmup) {
    const x = this.x
    let heap = new Float32Array(x.memory.buffer)
    const inIdx = this.inPtr >> 2
    const outIdx = this.outPtr >> 2
    const frame = this.frame
    if (warmup) frame.fill(0)
    for (let i = 0; i < FRAME; i++) heap[inIdx + i] = frame[i] * SCALE
    x.rnnoise_process_frame(this.state, this.outPtr, this.inPtr)
    heap = new Float32Array(x.memory.buffer) // the heap may have grown
    if (warmup) return
    // After frame number n (1-based) this call returns the denoised frame n - 2 (0-based): write it at its own
    // sample positions. The first call returns the (empty) frame before the signal started.
    const base = (this.frames - 2) * FRAME
    if (base < 0) return
    const ring = this.ring
    for (let i = 0; i < FRAME; i++) ring[(base + i) & (RING - 1)] = heap[outIdx + i] / SCALE
  }

  destroy() {
    if (this.dead) return
    this.dead = true
    this.ready = false
    try {
      this.x.rnnoise_destroy(this.state)
      this.x.free(this.inPtr)
      this.x.free(this.outPtr)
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
    if (!this.delay) {
      this.delay = pickDelay(q)
      this.port.postMessage({ ready: true, delaySamples: this.delay })
    }
    const input = inputs[0] && inputs[0][0]
    const frame = this.frame
    for (let i = 0; i < q; i++) {
      frame[this.fill++] = input ? input[i] : 0
      if (this.fill === FRAME) {
        this.fill = 0
        this.frames++
        this.runFrame(false)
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

registerProcessor('callout-rnnoise', CalloutRnnoise)
