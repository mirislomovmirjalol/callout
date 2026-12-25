/* Callout fast lane, the audio-thread ends (docs/decisions.md, "The fast lane"). Loaded as 'callout-lane-send' and
 * 'callout-lane-recv'. Between them sits lane-worker.js, which moves the packets over a WebRTC data channel.
 *
 * Packet: Uint32 number, then BLOCK Int16 samples (mono, 48 kHz). A silent block is the number alone, so the receiver
 * can tell silence from loss.
 *
 * The receiver keeps as little sound waiting as it can. `safe` is the least it wants left after any render block. It
 * grows after a gap and shrinks back when all is calm. Extra waiting sound is cut while nobody speaks, or played 0.5 %
 * faster; the same trick the other way absorbs two sound cards whose clocks differ.
 */
const BLOCK = 256
const RING = 16384 // power of two: 341 ms
const MASK = RING - 1
const SAFE_MIN = 128
const SAFE_MAX = 1440 // 30 ms: beyond this the normal path is as good
const WINDOW = 375 // render blocks between two looks at the buffer: 1 s
const CALM_WINDOWS = 20
const REPORT = 94 // render blocks: 250 ms
const STALL = 12 // render blocks without sound (32 ms) before the normal path takes over
const JUMP = 1152 // 24 ms too much waiting: cut it even in the middle of a word
const QUIET = 0.0006

class LaneSend extends AudioWorkletProcessor {
  constructor() {
    super()
    this.seq = 0
    this.fill = 0
    this.loud = false
    this.out = null
    this.pcm = new Int16Array(BLOCK + 2)
    this.port.onmessage = ({ data }) => {
      if (data.port) this.out = data.port
      if (data.stop) this.dead = true
    }
  }

  process([input]) {
    if (this.dead) return false
    const x = input[0]
    for (let i = 0; i < 128; i++) {
      const v = x ? Math.round(Math.max(-1, Math.min(1, x[i])) * 32767) : 0
      if (v !== 0) this.loud = true
      this.pcm[2 + this.fill++] = v
    }
    if (this.fill < BLOCK) return true
    const full = this.pcm.buffer
    new Uint32Array(full, 0, 1)[0] = this.seq
    this.seq = (this.seq + 1) >>> 0
    if (this.out) {
      const packet = this.loud ? full : full.slice(0, 4)
      this.out.postMessage(packet, [packet])
      if (packet === full) this.pcm = new Int16Array(BLOCK + 2)
    }
    this.fill = 0
    this.loud = false
    return true
  }
}

class LaneRecv extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ring = new Float32Array(RING)
    this.end = -1 // sample number after the newest one written, -1 before the first packet
    this.at = 0 // sample number played next (a fraction while the speed is not 1)
    this.safe = SAFE_MIN
    this.level = 0 // fade of the output, 0..1
    this.want = false // the page asked for this path
    this.playing = false
    this.waited = 0
    this.dry = 0
    this.speed = 0 // samples still to win (+) or lose (-) by playing faster or slower
    this.least = Infinity
    this.blocks = 0
    this.calm = 0
    this.tick = 0
    this.sum = { got: 0, under: 0, lost: 0, depth: 0 }
    this.port.onmessage = ({ data }) => {
      if (data.port) data.port.onmessage = (event) => this.packet(event.data)
      if (typeof data.play === 'boolean') {
        this.want = data.play
        this.waited = 0
        if (!data.play) this.playing = false
      }
      if (data.stop) this.dead = true
    }
  }

  /** One packet from the other side. It comes from another person's browser: anything of the wrong size is ignored. */
  packet(data) {
    if (!(data instanceof ArrayBuffer) || (data.byteLength !== 4 && data.byteLength !== 4 + BLOCK * 2)) return
    const from = new Uint32Array(data, 0, 1)[0] * BLOCK
    // First packet, or a jump no late packet explains (the other side started again).
    if (this.end < 0 || Math.abs(from - this.end) > RING / 2) this.restart(from)
    this.sum.got++
    if (from + BLOCK <= this.at) return // too late to be heard
    const gap = from - this.end
    if (gap > 0) this.cover(gap)
    const pcm = data.byteLength > 4 ? new Int16Array(data, 4) : null
    for (let i = 0; i < BLOCK; i++) {
      const v = pcm ? pcm[i] / 32767 : 0
      this.ring[(from + i) & MASK] = gap > 0 && i < 32 ? (v * i) / 32 : v
    }
    if (from + BLOCK > this.end) this.end = from + BLOCK
  }

  restart(from) {
    this.ring.fill(0)
    this.end = from
    this.at = from - this.safe
    this.settle()
  }

  settle() {
    this.least = Infinity
    this.blocks = 0
    this.speed = 0
  }

  /** Lost packets: the last sound played backwards, fading out, so there is no click. */
  cover(gap) {
    this.sum.lost += gap / BLOCK
    for (let i = 0; i < gap; i++) {
      this.ring[(this.end + i) & MASK] = i < BLOCK ? this.ring[(this.end - 1 - i) & MASK] * (1 - i / BLOCK) : 0
    }
    this.end += gap
  }

  quiet(count) {
    const from = Math.floor(this.at)
    for (let i = 0; i < count; i++) if (Math.abs(this.ring[(from + i) & MASK]) > QUIET) return false
    return true
  }

  /** Once a second: is there more sound waiting than needed, or less? */
  look() {
    const extra = this.least - this.safe
    this.settle()
    if (extra > 32 || extra < -32) this.speed = extra
    if (++this.calm >= CALM_WINDOWS) {
      this.calm = 0
      this.safe = Math.max(SAFE_MIN, this.safe - 64)
    }
  }

  process(_inputs, [output]) {
    if (this.dead) return false
    const y = output[0]
    if (this.end < 0) return true
    this.sum.depth += this.end - this.at
    if (this.end - this.at < 132) this.starve(y)
    else this.read(y)
    if (++this.tick >= REPORT) {
      const s = this.sum
      this.port.postMessage({ got: s.got, under: s.under, lost: s.lost, depthMs: s.depth / this.tick / 48, safeMs: this.safe / 48 })
      this.sum = { got: 0, under: 0, lost: 0, depth: 0 }
      this.tick = 0
    }
    return true
  }

  /** Nothing to play yet: fade out, wait, and keep more waiting from now on. */
  starve(y) {
    if (this.dry === 0) {
      this.sum.under++
      this.calm = 0
      this.safe = Math.min(SAFE_MAX, this.safe + 128)
      const last = this.level * this.ring[(Math.floor(this.at) - 1) & MASK]
      for (let i = 0; i < 128; i++) y[i] = last * (1 - (i + 1) / 128)
    }
    this.level = 0
    this.settle()
    if (++this.dry === STALL && this.playing) {
      this.playing = false
      this.want = false
      this.port.postMessage({ stalled: true })
    }
  }

  read(y) {
    this.dry = 0
    // Switch paths between two words when there is one, so nobody hears the few ms that are skipped.
    if (this.want && !this.playing && (this.quiet(132) || ++this.waited > 1125)) {
      this.playing = true
      this.port.postMessage({ playing: true })
    }
    if (this.speed > JUMP || (this.speed > 32 && this.quiet(Math.ceil(this.speed) + 132))) {
      this.at = Math.floor(this.at + Math.min(this.speed, this.end - this.at - 132))
      this.settle()
    }
    let step = 1
    if (this.speed > 0.5) step = 1.005
    else if (this.speed < -0.5) step = 0.995
    else this.at = Math.round(this.at)
    this.speed -= (step - 1) * 128
    const target = this.playing ? 1 : 0
    const r = this.ring
    for (let i = 0; i < 128; i++) {
      const n = Math.floor(this.at)
      const f = this.at - n
      let v = r[n & MASK]
      if (f > 0) {
        // Four-point Hermite: keeps the treble a straight line between two samples would lose.
        const a = r[(n - 1) & MASK]
        const c = r[(n + 1) & MASK]
        const d = r[(n + 2) & MASK]
        const k = 0.5 * (c - a)
        const l = a - 2.5 * v + 2 * c - 0.5 * d
        const m = 0.5 * (d - a) + 1.5 * (v - c)
        v = ((m * f + l) * f + k) * f + v
      }
      if (this.level < target) this.level = Math.min(target, this.level + 1 / 128)
      else if (this.level > target) this.level = Math.max(target, this.level - 1 / 128)
      y[i] = v * this.level
      this.at += step
    }
    this.least = Math.min(this.least, this.end - this.at)
    if (++this.blocks >= WINDOW) this.look()
  }
}

registerProcessor('callout-lane-send', LaneSend)
registerProcessor('callout-lane-recv', LaneRecv)
