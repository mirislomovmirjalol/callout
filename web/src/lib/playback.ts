import { settingsStore } from './settings'

/**
 * How one remote voice reaches the speakers.
 *
 * native  The stream plays through the <audio> element itself (WebRTC's own audio output path), with
 *         element.volume for 0..100 %. Lowest latency: no WebAudio render quantum or output buffer in between.
 * boost   Only above 100 %: the element is muted and the sound goes MediaStreamSource -> GainNode -> destination
 *         so it can be amplified. WebAudio adds its own output latency, so the UI labels this "Boost adds latency".
 */
export type Playout = 'native' | 'boost'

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
  private mode: Playout = 'native'
  /** Current native element volume, 0..1 (what the ramp is moving). */
  private level = 1
  private ramp: number | undefined
  private readonly retry = () => {
    void this.element.play().then(() => this.removeRetry(), () => undefined)
  }

  constructor(ctx: AudioContext, stream: MediaStream, initialGain: number, boost: boolean) {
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

    if (boost) this.enterBoost(initialGain)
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

  /** Output latency of this path in ms, or null when the WebAudio context's own figure applies (boost). */
  outputLatencyMs(): number | null {
    return this.mode === 'native' ? NATIVE_OUTPUT_MS : null
  }

  /**
   * `gain` is 0..2 (0..200 %). `boost` says the person's volume setting is above 100 %: the path follows the
   * setting, not the momentary gain, so priority ducking never flips paths. `fadeMs` is the time to settle.
   */
  setLevel(gain: number, boost: boolean, fadeMs = 45) {
    const clamped = Math.min(2, Math.max(0, gain))
    if (boost && this.mode === 'native') this.enterBoost(clamped, fadeMs)
    else if (!boost && this.mode === 'boost') this.leaveBoost(Math.min(1, clamped), fadeMs)
    else if (this.mode === 'boost') this.gain?.gain.setTargetAtTime(clamped, this.ctx.currentTime, fadeMs / 3000)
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
    // A silent element is muted outright (deafen, mute for me). In boost mode it stays muted regardless.
    this.element.muted = this.mode === 'boost' || volume <= 0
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

  // ---- boost path -------------------------------------------------------------

  private enterBoost(target: number, fadeMs = 45) {
    window.clearInterval(this.ramp)
    this.mode = 'boost'
    const gain = this.ctx.createGain()
    gain.gain.value = this.level // continue from what was audible
    const source = this.ctx.createMediaStreamSource(this.stream)
    source.connect(gain)
    gain.connect(this.ctx.destination)
    this.source = source
    this.gain = gain
    gain.gain.setTargetAtTime(target, this.ctx.currentTime, fadeMs / 3000)
    this.element.muted = true
  }

  private leaveBoost(target: number, fadeMs: number) {
    window.clearInterval(this.ramp)
    const heard = Math.min(1, this.gain?.gain.value ?? 1)
    this.dropNodes()
    this.mode = 'native'
    this.apply(heard)
    this.rampTo(target, fadeMs)
  }

  private dropNodes() {
    this.source?.disconnect()
    this.gain?.disconnect()
    this.source = this.gain = null
  }

  private removeRetry() {
    document.removeEventListener('pointerdown', this.retry)
    document.removeEventListener('keydown', this.retry)
  }
}
