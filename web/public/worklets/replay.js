/* Callout Replay recorder. One input, silent output. Everything that reaches the input (the mix of every voice in
 * the channel and your own sent voice, summed by the audio graph) goes into a 20 second mono ring in WebAssembly
 * memory (web/fx, public/worklets/fx.wasm) at half the context rate. Nothing leaves the worklet unless asked.
 *
 * processorOptions: { module?, bytes }  as for fx.js
 *
 * Messages in:  { take: ms, id }   find the last `ms` of talking: replies { id, talkMs, rate, pcm } (pcm transferred;
 *                                  empty when there is no talk)
 *               { peek: id }       replies { id, talkMs } without copying
 *               { reset: true }    forget everything
 *               'destroy'
 * Messages out: { ready: true, via, rate }; { talk: ms } about every 250 ms while it changes: roughly how much
 *               talking the last 8 seconds hold (counted in blocks, for the Replay tile); { error }
 */
const BLOCK_LOUD = 1e-5 // mean square of a block that counts as somebody talking (-50 dBFS)
const WINDOW_BLOCKS = 3000 // 8 s of 128-frame blocks at 48 kHz
const RING_BLOCKS = 8192

class CalloutReplay extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const o = (options && options.processorOptions) || {}
    this.ok = false
    this.flags = new Uint8Array(RING_BLOCKS)
    this.count = 0
    this.blocks = 0
    this.sent = -1
    this.sentAt = 0
    this.port.onmessage = (event) => this.onMessage(event.data)
    try {
      let via = 'module'
      let instance
      try {
        if (!(o.module instanceof WebAssembly.Module)) throw new Error('no module')
        instance = new WebAssembly.Instance(o.module, {})
      } catch {
        via = 'bytes'
        instance = new WebAssembly.Instance(new WebAssembly.Module(o.bytes), {})
      }
      this.x = instance.exports
      this.x.ring_init(sampleRate)
      this.view()
      this.ok = true
      this.port.postMessage({ ready: true, via, rate: this.x.ring_rate() })
    } catch (e) {
      this.port.postMessage({ error: String((e && e.message) || e) })
    }
  }

  view() {
    this.mem = this.x.memory.buffer
    this.io = new Float32Array(this.mem, this.x.io_ptr(), 512)
  }

  onMessage(data) {
    if (data === 'destroy') {
      this.dead = true
      return
    }
    if (!this.ok || !data) return
    if (data.reset) {
      this.x.ring_reset()
      this.flags.fill(0)
      this.count = 0
      this.sent = -1
    } else if (typeof data.peek !== 'undefined') {
      this.port.postMessage({ id: data.peek, talkMs: this.x.ring_take(8000, 0) })
    } else if (typeof data.take === 'number') {
      const talkMs = this.x.ring_take(data.take, 1)
      const len = this.x.ring_out_len()
      let pcm = new Float32Array(0)
      if (talkMs > 0 && len > 0) {
        if (this.mem !== this.x.memory.buffer) this.view()
        pcm = new Float32Array(this.mem, this.x.ring_out_ptr(), len).slice()
      }
      this.port.postMessage({ id: data.id, talkMs, rate: this.x.ring_rate(), pcm }, [pcm.buffer])
    }
  }

  process(inputs) {
    if (this.dead) return false
    if (!this.ok) return true
    const input = inputs[0] && inputs[0][0]
    const n = input ? input.length : 128
    if (this.mem !== this.x.memory.buffer) this.view()
    let energy = 0
    if (input) {
      this.io.set(input)
      for (let i = 0; i < n; i++) energy += input[i] * input[i]
    } else {
      this.io.fill(0, 0, n)
    }
    this.x.ring_write(n)

    // Cheap estimate of the talk in the last 8 s, for the tile's enabled state.
    const loud = energy / n > BLOCK_LOUD ? 1 : 0
    const slot = this.blocks % RING_BLOCKS
    const old = this.blocks >= WINDOW_BLOCKS ? this.flags[(this.blocks - WINDOW_BLOCKS) % RING_BLOCKS] : 0
    this.flags[slot] = loud
    this.count += loud - old
    this.blocks++
    if ((this.blocks & 31) === 0) {
      const ms = Math.round(((this.count * n) / sampleRate) * 1000)
      if (Math.abs(ms - this.sent) >= 250 || (this.sent < 1000) !== (ms < 1000)) {
        this.sent = ms
        this.port.postMessage({ talk: ms })
      }
    }
    return true
  }
}

registerProcessor('callout-replay', CalloutReplay)
