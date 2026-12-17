/* Callout voice changer. Runs the Rust/WebAssembly voice changer (web/fx, public/worklets/fx.wasm) on the audio thread.
 *
 * processorOptions: { module?: WebAssembly.Module, bytes: ArrayBuffer, voice?: 0..5 }
 *   The module is used when the browser handed it over; otherwise (or if it cannot be instantiated) the bytes are
 *   compiled here, which takes about a millisecond for a 15 kB file. Whichever worked is reported as `via`.
 *
 * Messages in:  { voice: 0..5 }  0 Normal, 1 Deep, 2 Giant, 3 High, 4 Radio, 5 Robot
 *               'destroy'
 * Messages out: { ready: true, via, delaySamples, maxDelaySamples } once
 *               { settled: voice } when a switch has finished cross-fading, so the node may leave the graph
 *               { error } when the module could not start
 *
 * With voice 0 and nothing fading the node copies its input to its output sample for sample: the same bytes as a
 * direct connection. If the module cannot start the node does the same for ever, so the microphone never breaks.
 */
class CalloutFx extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const o = (options && options.processorOptions) || {}
    this.ok = false
    this.voice = 0
    this.waiting = false
    this.port.onmessage = (event) => {
      const data = event.data
      if (data === 'destroy') {
        this.dead = true
      } else if (data && typeof data.voice === 'number' && this.ok) {
        this.voice = data.voice | 0
        this.x.fx_voice(this.voice)
        this.waiting = true
      }
    }
    try {
      const make = (m) => new WebAssembly.Instance(m, {})
      let via = 'module'
      let instance
      try {
        if (!(o.module instanceof WebAssembly.Module)) throw new Error('no module')
        instance = make(o.module)
      } catch {
        via = 'bytes'
        instance = make(new WebAssembly.Module(o.bytes))
      }
      this.x = instance.exports
      this.x.fx_init(sampleRate)
      this.view()
      if (o.voice) {
        this.voice = o.voice | 0
        this.x.fx_voice(this.voice)
        this.waiting = true
      }
      this.ok = true
      this.port.postMessage({ ready: true, via, delaySamples: this.x.fx_delay(), maxDelaySamples: this.x.fx_max_delay() })
    } catch (e) {
      this.port.postMessage({ error: String((e && e.message) || e) })
    }
  }

  view() {
    this.mem = this.x.memory.buffer
    this.io = new Float32Array(this.mem, this.x.io_ptr(), 512)
  }

  process(inputs, outputs) {
    if (this.dead) return false
    const input = inputs[0] && inputs[0][0]
    const output = outputs[0] && outputs[0][0]
    if (!output) return true
    if (!input) return true // nothing connected: the output stays silent
    if (!this.ok || (this.voice === 0 && !this.waiting)) {
      output.set(input)
      return true
    }
    const n = input.length
    if (this.mem !== this.x.memory.buffer) this.view()
    this.io.set(input)
    this.x.fx_process(n)
    for (let i = 0; i < n; i++) output[i] = this.io[i]
    if (this.waiting && this.x.fx_settled()) {
      this.waiting = false
      this.port.postMessage({ settled: this.voice, delaySamples: this.x.fx_delay() })
    }
    return true
  }
}

registerProcessor('callout-fx', CalloutFx)
