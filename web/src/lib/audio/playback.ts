import { ears, SHADOW_HZ, type Ear } from './positions-core'
import { settingsStore } from '@/lib/app/settings'

/**
 * How one remote voice reaches the speakers.
 *
 * native  The stream plays through the <audio> element itself (WebRTC's own audio output path), with
 *         element.volume for 0..100 %. Lowest latency: no WebAudio render quantum or output buffer in between.
 * boost   Only above 100 %: the element is muted and the sound goes MediaStreamSource -> GainNode -> destination
 *         so it can be amplified. WebAudio adds its own output latency, so the UI labels this "Boost adds latency".
 * lane    The fast lane (lib/call/lane.ts) plays this voice through the same graph, whatever its volume or place.
 * placed  Voice positions put this voice off the middle: the same graph with a small head after the gain (see
 *         `Head`). A voice that stays in the middle (one friend who is not in the club) keeps the native path.
 */
export type Playout = 'native' | 'boost' | 'placed' | 'lane'

/**
 * Assumed output latency of Chrome's own audio device module on the native path, in ms. It cannot be read
 * from JavaScript (AudioContext.outputLatency only describes WebAudio), so the delay estimate uses this
 * documented constant (10-20 ms is typical on Windows and macOS) and the UI marks it as assumed.
 */
const NATIVE_OUTPUT_MS = 15

/** Longest far-ear delay the head can hold (s). The model asks for 0.6 ms at most. */
const MAX_EAR_DELAY_S = 0.002

type SinkElement = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }

interface EarNodes {
  delay: DelayNode
  shelf: BiquadFilterNode
  gain: GainNode
}

/**
 * A head for one voice: the mono voice goes to two ears, each a delay, a high-shelf and a gain, merged into
 * left and right. Both ears have the same nodes, so moving a voice from one side to the other only changes
 * parameters (nothing is rewired, nothing clicks). The near ear is set to 0 ms, flat and 1.0: it passes the
 * voice through unchanged. About 7 cheap nodes per voice, no convolution: nine voices cost next to nothing.
 */
class Head {
  readonly merger: ChannelMergerNode
  private readonly left: EarNodes
  private readonly right: EarNodes
  place: number

  constructor(ctx: AudioContext, from: AudioNode, place: number) {
    this.merger = ctx.createChannelMerger(2)
    const e = ears(place)
    this.left = this.ear(ctx, from, e.left, 0)
    this.right = this.ear(ctx, from, e.right, 1)
    this.place = place
  }

  private ear(ctx: AudioContext, from: AudioNode, e: Ear, input: number): EarNodes {
    const delay = ctx.createDelay(MAX_EAR_DELAY_S)
    delay.channelCount = 1
    delay.channelCountMode = 'explicit'
    delay.delayTime.value = e.delay
    const shelf = ctx.createBiquadFilter()
    shelf.type = 'highshelf'
    shelf.frequency.value = SHADOW_HZ
    shelf.gain.value = e.shelfDb
    const gain = ctx.createGain()
    gain.gain.value = e.gain
    from.connect(delay)
    delay.connect(shelf)
    shelf.connect(gain)
    gain.connect(this.merger, 0, input)
    return { delay, shelf, gain }
  }

  /** Glide to a new place; `k` is the time constant in seconds. */
  move(place: number, at: number, k: number) {
    const e = ears(place)
    for (const [n, ear] of [[this.left, e.left], [this.right, e.right]] as const) {
      n.delay.delayTime.setTargetAtTime(ear.delay, at, k)
      n.shelf.gain.setTargetAtTime(ear.shelfDb, at, k)
      n.gain.gain.setTargetAtTime(ear.gain, at, k)
    }
    this.place = place
  }

  disconnect() {
    for (const n of [this.left, this.right]) {
      n.delay.disconnect()
      n.shelf.disconnect()
      n.gain.disconnect()
    }
    this.merger.disconnect()
  }
}

export class RemoteAudio {
  private readonly element: SinkElement
  private readonly ctx: AudioContext
  private readonly stream: MediaStream
  private source: AudioNode | null = null
  /** The fast lane's sound while it is the one to hear. */
  private lane: AudioNode | null = null
  /** What was last asked for, so a change of path keeps it. */
  private asked: { gain: number; boost: boolean; pan: number | null }
  private gain: GainNode | null = null
  private head: Head | null = null
  /** Level asked for (0..2) while on the graph path. */
  private amp = 1
  private mode: Playout = 'native'
  /** Current native element volume, 0..1 (what the ramp is moving). */
  private level = 1
  private ramp: number | undefined
  private readonly retry = () => {
    void this.element.play().then(() => this.removeRetry(), () => undefined)
  }

  constructor(ctx: AudioContext, stream: MediaStream, initialGain: number, boost: boolean, pan: number | null = null) {
    this.ctx = ctx
    this.stream = stream
    this.asked = { gain: initialGain, boost, pan }
    // Kept even while the graph plays the voice: Chrome only feeds a remote stream to WebAudio while an element plays it.
    this.element = document.createElement('audio')
    this.element.autoplay = true
    this.element.setAttribute('playsinline', '')
    this.element.hidden = true
    this.element.srcObject = stream
    document.body.appendChild(this.element)

    const outputId = settingsStore.get().outputId
    if (outputId) void this.setOutputDevice(outputId)

    if (boost || (pan !== null && pan !== 0)) this.enterGraph(initialGain, 45, boost, pan)
    else this.apply(Math.min(1, Math.max(0, initialGain)))

    void this.element.play().catch(() => {
      // Autoplay policy: try again on the next click or key press.
      document.addEventListener('pointerdown', this.retry)
      document.addEventListener('keydown', this.retry)
    })
  }

  get playout(): Playout {
    return this.lane ? 'lane' : this.mode
  }

  /** The remote stream itself (the seat finder listens to a copy of it, never in the playback path). */
  get media(): MediaStream {
    return this.stream
  }

  /** Where this voice sits right now (-1..1), or null when it is not on the placed path. */
  placement(): number | null {
    return this.head ? this.head.place : null
  }

  /** Output latency of this path in ms, or null when the WebAudio context's own figure applies (boost). */
  outputLatencyMs(): number | null {
    return this.mode === 'native' ? NATIVE_OUTPUT_MS : null
  }

  /**
   * `gain` is 0..2 (0..200 %). `boost` says the person's volume setting is above 100 %: the path follows the
   * setting, not the momentary gain, so priority ducking never flips paths. `pan` is the place (-1..1) while
   * voice positions are active, else null. `fadeMs` is the time to settle.
   *
   * The graph is used above 100 % and for a voice off the middle. Once there, a voice stays while positions are on,
   * also when it is dragged back to the middle, so a drag through the middle never switches paths mid-sentence.
   */
  setLevel(gain: number, boost: boolean, fadeMs = 45, pan: number | null = null) {
    const clamped = Math.min(2, Math.max(0, gain))
    this.asked = { gain, boost, pan }
    const graph = this.lane !== null || boost || (pan !== null && (pan !== 0 || this.head !== null))
    if (graph && this.mode === 'native') this.enterGraph(clamped, fadeMs, boost, pan)
    else if (!graph && this.mode !== 'native') this.leaveGraph(Math.min(1, clamped), fadeMs)
    else if (this.mode !== 'native') this.setGraph(clamped, fadeMs, boost, pan)
    else this.rampTo(Math.min(1, clamped), fadeMs)
  }

  /** The fast lane takes this voice over (its node), or gives it back (null). Volume and place stay as they were. */
  setLane(node: AudioNode | null) {
    if (node === this.lane) return
    this.lane = node
    const { gain, boost, pan } = this.asked
    if (this.gain) {
      this.source?.disconnect(this.gain)
      this.source = node ?? this.ctx.createMediaStreamSource(this.stream)
      this.source.connect(this.gain)
    }
    this.setLevel(gain, boost, 5, pan)
  }

  async setOutputDevice(deviceId: string): Promise<void> {
    if (typeof this.element.setSinkId !== 'function') return
    await this.element.setSinkId(deviceId).catch(() => undefined)
  }

  destroy() {
    window.clearInterval(this.ramp)
    this.removeRetry()
    this.dropNodes()
    this.element.pause()
    this.element.srcObject = null
    this.element.remove()
  }

  // ---- native path ----------------------------------------------------------

  private apply(volume: number) {
    this.level = volume
    this.element.volume = volume
    // A silent element is muted outright (deafen, mute for me). On the graph path it stays muted regardless.
    this.element.muted = this.mode !== 'native' || volume <= 0
  }

  /** Linear volume ramp on a timer. Time-based, so a throttled timer lands late but never wrong. */
  private rampTo(target: number, ms: number) {
    window.clearInterval(this.ramp)
    const from = this.level
    if (ms <= 0 || from === target) {
      this.apply(target)
      return
    }
    const start = performance.now()
    this.ramp = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - start) / ms)
      this.apply(k >= 1 ? target : from + (target - from) * k)
      if (k >= 1) window.clearInterval(this.ramp)
    }, 10)
  }

  // ---- graph path (boost and positions) ----------------------------------------

  private enterGraph(target: number, fadeMs: number, boost: boolean, pan: number | null) {
    window.clearInterval(this.ramp)
    this.mode = boost ? 'boost' : 'placed'
    const gain = this.ctx.createGain()
    // One channel in: the head then places a mono voice the same way for every browser.
    gain.channelCount = 1
    gain.channelCountMode = 'explicit'
    gain.gain.value = this.level // continue from what was audible
    const source = this.lane ?? this.ctx.createMediaStreamSource(this.stream)
    source.connect(gain)
    if (pan !== null && pan !== 0) {
      this.head = new Head(this.ctx, gain, pan)
      this.head.merger.connect(this.ctx.destination)
    } else {
      gain.connect(this.ctx.destination)
    }
    this.source = source
    this.gain = gain
    this.amp = target
    this.element.muted = true
    this.setGraph(target, fadeMs, boost, pan)
  }

  /** Move level and place of a voice that is already on the graph. */
  private setGraph(target: number, fadeMs: number, boost: boolean, pan: number | null) {
    const gain = this.gain
    if (!gain) return
    this.mode = boost ? 'boost' : 'placed'
    // Placed or not any more while the voice stays on the graph (boost): put the head in or take it out.
    const placed = pan !== null && (pan !== 0 || this.head !== null)
    if (placed && !this.head) {
      gain.disconnect()
      this.head = new Head(this.ctx, gain, pan ?? 0)
      this.head.merger.connect(this.ctx.destination)
    } else if (!placed && this.head) {
      gain.disconnect()
      this.head.disconnect()
      this.head = null
      gain.connect(this.ctx.destination)
    }
    this.amp = target
    const k = fadeMs / 3000
    gain.gain.setTargetAtTime(target, this.ctx.currentTime, k)
    if (this.head && pan !== null) this.head.move(pan, this.ctx.currentTime, Math.max(k, 0.015))
  }

  private leaveGraph(target: number, fadeMs: number) {
    window.clearInterval(this.ramp)
    const heard = Math.min(1, this.amp)
    this.dropNodes()
    this.mode = 'native'
    this.apply(heard)
    this.rampTo(target, fadeMs)
  }

  private dropNodes() {
    if (this.gain) this.source?.disconnect(this.gain)
    this.gain?.disconnect()
    this.head?.disconnect()
    this.source = this.gain = this.head = null
  }

  private removeRetry() {
    document.removeEventListener('pointerdown', this.retry)
    document.removeEventListener('keydown', this.retry)
  }
}
