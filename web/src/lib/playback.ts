import { panCompensation } from './positions-core'
import { settingsStore } from './settings'

/**
 * How one remote voice reaches the speakers.
 *
 * native  The stream plays through the <audio> element itself (WebRTC's own audio output path), with
 *         element.volume for 0..100 %. Lowest latency: no WebAudio render quantum or output buffer in between.
 * boost   Only above 100 %: the element is muted and the sound goes MediaStreamSource -> GainNode -> destination
 *         so it can be amplified. WebAudio adds its own output latency, so the UI labels this "Boost adds latency".
 * placed  Voice positions are on: the same graph with a StereoPannerNode after the gain, at any volume. A voice
 *         sits slightly left or right (at most 35 %); it is only used while positions are active.
 */
export type Playout = 'native' | 'boost' | 'placed'

/**
 * Assumed output latency of Chrome's own audio device module on the native path, in ms. It cannot be read
 * from JavaScript (AudioContext.outputLatency only describes WebAudio), so the delay estimate uses this
 * documented constant (10-20 ms is typical on Windows and macOS) and the UI marks it as assumed.
 */
export const NATIVE_OUTPUT_MS = 15

type SinkElement = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }

export class RemoteAudio {
  private readonly element: SinkElement
  private readonly ctx: AudioContext
  private readonly stream: MediaStream
  private source: MediaStreamAudioSourceNode | null = null
  private gain: GainNode | null = null
  private panner: StereoPannerNode | null = null
  /** Level asked for (0..2) and place (-1..1) while on the graph path; the node gain is level times the pan compensation. */
  private amp = 1
  private pan = 0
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
    this.element = document.createElement('audio')
    this.element.autoplay = true
    this.element.setAttribute('playsinline', '')
    this.element.hidden = true
    this.element.srcObject = stream
    document.body.appendChild(this.element)

    const outputId = settingsStore.get().outputId
    if (outputId) void this.setOutputDevice(outputId)

    if (boost || pan !== null) this.enterGraph(initialGain, 45, boost, pan)
    else this.apply(Math.min(1, Math.max(0, initialGain)))

    void this.element.play().catch(() => {
      // Autoplay policy: try again on the next click or key press.
      document.addEventListener('pointerdown', this.retry)
      document.addEventListener('keydown', this.retry)
    })
  }

  get playout(): Playout {
    return this.mode
  }

  /** Where this voice sits right now (-1..1), or null when it is not on the placed path. */
  placement(): number | null {
    return this.panner ? this.panner.pan.value : null
  }

  /** Output latency of this path in ms, or null when the WebAudio context's own figure applies (boost). */
  outputLatencyMs(): number | null {
    return this.mode === 'native' ? NATIVE_OUTPUT_MS : null
  }

  /**
   * `gain` is 0..2 (0..200 %). `boost` says the person's volume setting is above 100 %: the path follows the
   * setting, not the momentary gain, so priority ducking never flips paths. `pan` is the place (-1..1) while
   * voice positions are active, else null. `fadeMs` is the time to settle.
   */
  setLevel(gain: number, boost: boolean, fadeMs = 45, pan: number | null = null) {
    const clamped = Math.min(2, Math.max(0, gain))
    const graph = boost || pan !== null
    if (graph && this.mode === 'native') this.enterGraph(clamped, fadeMs, boost, pan)
    else if (!graph && this.mode !== 'native') this.leaveGraph(Math.min(1, clamped), fadeMs)
    else if (this.mode !== 'native') this.setGraph(clamped, fadeMs, boost, pan)
    else this.rampTo(Math.min(1, clamped), fadeMs)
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
    // One channel in: the panner then places a mono voice the same way for every browser.
    gain.channelCount = 1
    gain.channelCountMode = 'explicit'
    const place = pan ?? 0
    gain.gain.value = this.level * (pan === null ? 1 : panCompensation(place)) // continue from what was audible
    const source = this.ctx.createMediaStreamSource(this.stream)
    source.connect(gain)
    if (pan !== null) {
      const panner = this.ctx.createStereoPanner()
      panner.pan.value = place
      gain.connect(panner)
      panner.connect(this.ctx.destination)
      this.panner = panner
    } else {
      gain.connect(this.ctx.destination)
    }
    this.source = source
    this.gain = gain
    this.amp = target
    this.pan = place
    this.element.muted = true
    this.setGraph(target, fadeMs, boost, pan)
  }

  /** Move level and place of a voice that is already on the graph. */
  private setGraph(target: number, fadeMs: number, boost: boolean, pan: number | null) {
    const gain = this.gain
    if (!gain) return
    this.mode = boost ? 'boost' : 'placed'
    const place = pan ?? 0
    // Positions switched on or off for a voice that stays here (boost): rewire the panner.
    if (pan !== null && !this.panner) {
      const panner = this.ctx.createStereoPanner()
      panner.pan.value = place
      gain.disconnect()
      gain.connect(panner)
      panner.connect(this.ctx.destination)
      this.panner = panner
    } else if (pan === null && this.panner) {
      gain.disconnect()
      this.panner.disconnect()
      this.panner = null
      gain.connect(this.ctx.destination)
    }
    this.amp = target
    this.pan = place
    const k = fadeMs / 3000
    gain.gain.setTargetAtTime(target * (pan === null ? 1 : panCompensation(place)), this.ctx.currentTime, k)
    this.panner?.pan.setTargetAtTime(place, this.ctx.currentTime, Math.max(k, 0.015))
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
    this.source?.disconnect()
    this.gain?.disconnect()
    this.panner?.disconnect()
    this.source = this.gain = this.panner = null
  }

  private removeRetry() {
    document.removeEventListener('pointerdown', this.retry)
    document.removeEventListener('keydown', this.retry)
  }
}
