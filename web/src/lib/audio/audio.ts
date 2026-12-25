import { GtcrnWorkletNode, RnnoiseWorkletNode, loadGtcrn, loadRnnoise } from '@sapphi-red/web-noise-suppressor'
import gtcrnWorkletPath from '@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url'
import gtcrnWasmPath from '@sapphi-red/web-noise-suppressor/gtcrn.wasm?url'
import rnnoiseWorkletPath from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'
import rnnoiseWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'
import rnnoiseSimdWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'
import { MIC_GAIN_MAX_DB, settingsStore } from '@/lib/app/settings'
import { setCueContext } from './sounds'
import { setLocalLatencyProvider } from '@/lib/call/stats'

export type SuppressionKind = 'off' | 'browser' | 'rnnoise' | 'gtcrn'
export type TransmitMode = 'voice' | 'ptt' | 'open'

export interface MicConfig {
  deviceId: string
  /** Legacy switch: true = 'rnnoise', false = 'browser'. Ignored when `suppression` (or setSuppression) is set. */
  rnnoise: boolean
  echoCancellation: boolean
  suppression?: SuppressionKind
  /**
   * Browser auto gain. Default FALSE: AGC normalises every voice it hears to the same level, which lifts
   * neighbours in a club up to your own level and defeats the gate.
   */
  autoGainControl?: boolean
}

export interface GateReport {
  /** Level of the processed mic signal (voice band when enabled) in dBFS: peak of the fast envelope. */
  level: number
  /** Gate is passing audio right now. */
  open: boolean
  /** Level detector is above threshold (or in its hold time) and we are passing audio. */
  speaking: boolean
  /** The mic is really feeding the call right now (voice gate open, PTT held, or open mic; never while muted). */
  transmitting: boolean
  /** Makeup gain in dB right now (the manual value, or the value auto level has settled on). */
  gainDb: number
  /** The open threshold the gate uses right now: the setting, or higher while "Only my voice" follows your level. */
  threshold: number
  /** Your voice level in dBFS as the gate has learned it (Only my voice), or null while unknown. */
  you: number | null
}

/** Auto level aims the speech p50 (after the makeup gain) at this level, dBFS. */
const AUTO_LEVEL_TARGET_DB = -18

/**
 * The WaveShaper only sees input in +-1, so the makeup gain signal is scaled down by this factor (the gate worklet
 * does it, see GAIN_SCALE there) and the curve below is defined over +-SOFT_CLIP_RANGE of real signal.
 */
const SOFT_CLIP_RANGE = 4
const SOFT_CLIP_KNEE = 0.6
const SOFT_CLIP_CEILING = 0.98

/**
 * Soft clipper curve: exactly linear up to the knee (so normal speech passes untouched), then a tanh shoulder that
 * approaches the ceiling smoothly (slope 1 at the knee, no corner). Boosted peaks never clip harshly. An odd table
 * length puts input 0 exactly on a table point. A WaveShaperNode with oversample 'none' is a pure per-sample
 * lookup: no state, no look-ahead, 0 samples of latency.
 */
export function softClipCurve(length = 8193): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(length)
  const span = SOFT_CLIP_CEILING - SOFT_CLIP_KNEE
  for (let i = 0; i < length; i++) {
    const x = ((i / (length - 1)) * 2 - 1) * SOFT_CLIP_RANGE
    const a = Math.abs(x)
    const y = a <= SOFT_CLIP_KNEE ? a : SOFT_CLIP_KNEE + span * Math.tanh((a - SOFT_CLIP_KNEE) / span)
    curve[i] = Math.sign(x) * y
  }
  return curve
}

function clampMicGainDb(db: number): number {
  return Math.min(MIC_GAIN_MAX_DB, Math.max(0, db))
}

/**
 * Added delay of each suppressor, measured in Chromium 159 (48 kHz, 128-sample blocks) by cross-correlating
 * a speech-like test signal before and after the node (see the Voice lab notes in the report):
 *   rnnoise  928 samples = 19.3 ms   our worklet (public/worklets/rnnoise.js). The stock package worklet adds
 *                                    992 samples = 20.7 ms. RNNoise's own algorithm needs 960 samples (two
 *                                    480-sample frames, overlap-add), so 928 is the floor for 128-sample
 *                                    blocks: the delay cannot go to 10 ms without changing the output.
 *   gtcrn   1530 samples = 31.9 ms   768-sample frames (6 blocks, 640 samples of buffering, same as the package)
 *                                    plus ~890 samples inside the model (16 ms STFT window and the resampler).
 *                                    No slack to remove.
 * 'browser' runs inside Chrome's capture pipeline (10 ms frames, no extra buffering we can see): reported as 0.
 */
export const SUPPRESSION_SAMPLES: Record<'rnnoise' | 'gtcrn', number> = { rnnoise: 928, gtcrn: 1530 }

export const SUPPRESSION_LATENCY_MS: Record<SuppressionKind, number> = {
  off: 0,
  browser: 0,
  rnnoise: 19.3,
  gtcrn: 31.9,
}

/** Engine-context under-runs (in the first minute) after which the lowest-latency buffer is given up. */
const UNDERRUN_LIMIT = 8

/** What the package's own RNNoise worklet adds (992 samples); used when our worklet could not start. */
const STOCK_RNNOISE_LATENCY_MS = 20.7

/** Voice-mode gate look-ahead (ms). Costs exactly this much latency; keeps the first syllable intact. */
export const GATE_LOOKAHEAD_MS = 5

/** The "Instant gate" setting turns the look-ahead off. */
export function gateLookaheadMs(instantGate: boolean): number {
  return instantGate ? 0 : GATE_LOOKAHEAD_MS
}

/** Headset voice focus: ~100 Hz high-pass plus a gentle high shelf. */
const VOICE_FOCUS = { highpassHz: 100, offHz: 10, shelfHz: 5500, shelfDb: -4 } as const

/** Configure the two voice-focus biquads (no smoothing; for offline rendering). */
export function configureVoiceFocus(hp: BiquadFilterNode, shelf: BiquadFilterNode, on: boolean) {
  hp.type = 'highpass'
  hp.Q.value = Math.SQRT1_2
  hp.frequency.value = on ? VOICE_FOCUS.highpassHz : VOICE_FOCUS.offHz
  shelf.type = 'highshelf'
  shelf.frequency.value = VOICE_FOCUS.shelfHz
  shelf.gain.value = on ? VOICE_FOCUS.shelfDb : 0
}

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }

export function canChooseOutput(): boolean {
  return typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype
}

/** Opens the mic with our capture constraints. `noiseSuppression` is the BROWSER's filter (we run ours afterwards). */
export async function openMic(config: MicConfig, noiseSuppression: boolean): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    echoCancellation: config.echoCancellation,
    noiseSuppression,
    autoGainControl: config.autoGainControl ?? false,
    channelCount: 1,
    sampleRate: 48000,
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: config.deviceId ? { ...base, deviceId: { exact: config.deviceId } } : base,
    })
  } catch (err) {
    const vanished =
      err instanceof DOMException && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')
    if (config.deviceId && vanished) return navigator.mediaDevices.getUserMedia({ audio: base })
    throw err
  }
}

// ---- worklet kit ------------------------------------------------------------------------------------------------
// Shared by the live engine (AudioContext) and the Voice lab (OfflineAudioContext renders).

const moduleLoads = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>()

/** audioWorklet.addModule once per context and URL; a failed load can be retried. */
export function addModuleOnce(ctx: BaseAudioContext, url: string): Promise<void> {
  let loads = moduleLoads.get(ctx)
  if (!loads) moduleLoads.set(ctx, (loads = new Map()))
  let load = loads.get(url)
  if (!load) {
    load = ctx.audioWorklet.addModule(url)
    loads.set(url, load)
    load.catch(() => loads.delete(url))
  }
  return load
}

let rnnoiseWasm: Promise<ArrayBuffer> | null = null
let gtcrnWasm: Promise<ArrayBuffer> | null = null

function loadRnnoiseWasm(): Promise<ArrayBuffer> {
  rnnoiseWasm ??= loadRnnoise({ url: rnnoiseWasmPath, simdUrl: rnnoiseSimdWasmPath })
  rnnoiseWasm.catch(() => {
    rnnoiseWasm = null
  })
  return rnnoiseWasm
}

function loadGtcrnWasm(): Promise<ArrayBuffer> {
  gtcrnWasm ??= loadGtcrn({ url: gtcrnWasmPath })
  gtcrnWasm.catch(() => {
    gtcrnWasm = null
  })
  return gtcrnWasm
}

/** A running RNNoise or GTCRN node. */
export interface SuppressorNode {
  node: AudioNode
  /** True when this is the package's worklet instead of ours. */
  stock: boolean
  destroy: () => void
}

export interface SuppressorOptions {
  /** Skip our worklet and use the package's (set after ours failed once). */
  preferStock?: boolean
  /** Our worklet died after it had started; the owner should rebuild with `preferStock`. */
  onFail?: () => void
}

const WORKLET_READY_MS = 2500

/** Our worklet, resolved once its processor reports {ready}; rejects on {error} or after a timeout. */
async function createOwnSuppressor(
  ctx: BaseAudioContext,
  name: 'callout-rnnoise' | 'callout-gtcrn',
  url: string,
  wasmBinary: ArrayBuffer,
  onFail?: () => void,
): Promise<SuppressorNode> {
  await addModuleOnce(ctx, url)
  const node = new AudioWorkletNode(ctx, name, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { wasmBinary },
  })
  const destroy = () => {
    node.onprocessorerror = null
    node.port.postMessage('destroy')
    node.port.close()
    node.disconnect()
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('worklet did not start')), WORKLET_READY_MS)
    node.port.onmessage = (event: MessageEvent<{ ready?: boolean; error?: string }>) => {
      if (event.data?.ready) {
        clearTimeout(timer)
        resolve()
      } else if (event.data?.error) {
        clearTimeout(timer)
        reject(new Error(event.data.error))
      }
    }
  }).catch((err: unknown) => {
    destroy()
    throw err
  })
  node.port.onmessage = null
  node.onprocessorerror = () => onFail?.()
  return { node, stock: false, destroy }
}

/**
 * RNNoise or GTCRN as an audio node. Uses our worklets (public/worklets/rnnoise.js, gtcrn.js: less buffering,
 * synchronous start, and they also render in an OfflineAudioContext) and falls back to the package's worklet if
 * ours cannot start. The package's worklet starts its wasm asynchronously, so it is silent for a moment after
 * creation and produces nothing at all offline; offline contexts therefore never fall back.
 */
export async function createSuppressor(
  ctx: BaseAudioContext,
  kind: 'rnnoise' | 'gtcrn',
  opts: SuppressorOptions = {},
): Promise<SuppressorNode> {
  const wasm = await (kind === 'rnnoise' ? loadRnnoiseWasm() : loadGtcrnWasm())
  const offline = !('baseLatency' in ctx)
  if (!opts.preferStock || offline) {
    try {
      return await createOwnSuppressor(
        ctx,
        kind === 'rnnoise' ? 'callout-rnnoise' : 'callout-gtcrn',
        kind === 'rnnoise' ? '/worklets/rnnoise.js' : '/worklets/gtcrn.js',
        wasm,
        opts.onFail,
      )
    } catch (err) {
      if (offline) throw err
      console.warn(`Callout ${kind} worklet failed, using the package worklet instead:`, err)
    }
  }
  if (kind === 'rnnoise') {
    await addModuleOnce(ctx, rnnoiseWorkletPath)
    const node = new RnnoiseWorkletNode(ctx as AudioContext, { maxChannels: 1, wasmBinary: wasm })
    return { node, stock: true, destroy: () => (node.destroy(), node.disconnect()) }
  }
  await addModuleOnce(ctx, gtcrnWorkletPath)
  const node = new GtcrnWorkletNode(ctx as AudioContext, { maxChannels: 1, wasmBinary: wasm })
  return { node, stock: true, destroy: () => (node.destroy(), node.disconnect()) }
}

export interface GateOptions {
  mode?: TransmitMode
  threshold?: number
  lookaheadMs?: number
  voiceBand?: boolean
  holdMs?: number
  hysteresisDb?: number
  /** Makeup gain in dB (0..24), delivered on output 1; the starting point when `autoLevel` is on. */
  micGainDb?: number
  /** Steer the makeup gain from your gated speech (see public/worklets/gate.js). Default off. */
  autoLevel?: boolean
  autoTargetDb?: number
  /** "Only my voice": open only for sound at most `onlyMeDb` below your own level (see public/worklets/gate.js). */
  onlyMe?: boolean
  onlyMeDb?: number
  /** Seed for the learned voice level, dBFS (the Voice lab uses it for renders). */
  youDb?: number
}

/** The voice gate worklet with its settings already in place. */
export async function createGate(ctx: BaseAudioContext, options: GateOptions): Promise<AudioWorkletNode> {
  await addModuleOnce(ctx, '/worklets/gate.js')
  return new AudioWorkletNode(ctx, 'callout-gate', {
    numberOfInputs: 1,
    // Output 0 is the audio, output 1 the makeup gain as a signal for a GainNode's `gain` param.
    numberOfOutputs: 2,
    outputChannelCount: [1, 1],
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: options,
  })
}

/** The gate options the engine uses in voice mode (the Voice lab renders with the same ones). */
export function voiceGateOptions(threshold: number, instantGate: boolean, onlyMe: boolean): GateOptions {
  return {
    mode: 'voice',
    threshold,
    onlyMe,
    lookaheadMs: gateLookaheadMs(instantGate),
    voiceBand: true,
    holdMs: 200,
    hysteresisDb: 4,
  }
}

/** Created `AudioContext` options for the engine; `lowLatencyOutput` asks the browser for its smallest buffer. */
function engineContextOptions(lowLatencyOutput: boolean): AudioContextOptions {
  return { sampleRate: 48000, latencyHint: lowLatencyOutput ? 0 : 'interactive' }
}

/**
 * The shared mic pipeline:
 *   getUserMedia -> [RNNoise | GTCRN] -> input -> high-pass -> shelf -> gate worklet
 *     -> makeup gain (0..+24 dB, driven by the worklet) -> soft clipper (WaveShaper) -> MediaStreamAudioDestinationNode
 * The makeup gain and clipper sit AFTER the gate, so thresholds, the meter and calibration never see them.
 * The destination (and so its output track) lives as long as the engine, so the
 * very same track can be handed to every peer connection and survives chain rebuilds.
 */
export class AudioEngine {
  readonly ctx: AudioContext
  readonly stream: MediaStream
  readonly track: MediaStreamTrack

  onGate: (report: GateReport) => void = () => {}
  onMicLost: () => void = () => {}
  onNotice: (message: string) => void = () => {}

  private readonly dest: MediaStreamAudioDestinationNode
  private readonly input: GainNode
  private readonly hp: BiquadFilterNode
  private readonly shelf: BiquadFilterNode
  private readonly makeup: GainNode
  private readonly limiter: WaveShaperNode
  /** What friends hear, after the voice changer: the call's track and the fast lane both start here. No delay. */
  readonly sent: GainNode
  private gate: AudioWorkletNode | null = null
  private micStream: MediaStream | null = null
  private micKey = ''
  private micFiltered = false
  private source: MediaStreamAudioSourceNode | null = null
  private suppressor: SuppressorNode | null = null
  /** Our own worklet failed once for this kind: use the package's from now on. */
  private readonly stockOnly = new Set<'rnnoise' | 'gtcrn'>()
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false
  private config: MicConfig | null = null
  private requested: SuppressionKind | null = null
  private active: SuppressionKind = 'browser'
  private mode: TransmitMode = 'voice'
  private highpass = true
  private lookaheadMs = GATE_LOOKAHEAD_MS
  private readonly lowLatencyOutput: boolean
  private reportedGainDb = 0
  private reportedYou: number | null = null
  private lastGainWrite = 0
  private writingGain = false
  private unsubscribeSettings: (() => void) | null = null
  private readonly listeners = new Set<(report: GateReport) => void>()
  private readonly wake = () => this.ensureRunning()
  private readonly latencyProvider = () => ({
    outputMs: this.outputLatencyMs(),
    suppressionMs: this.suppressionLatencyMs() + this.gateLatencyMs(),
  })

  /** Must be constructed synchronously inside the user's click so the context may start. */
  constructor() {
    const settings = settingsStore.get()
    this.lowLatencyOutput = settings.lowLatencyOutput
    this.lookaheadMs = gateLookaheadMs(settings.instantGate)
    this.ctx = new AudioContext(engineContextOptions(this.lowLatencyOutput))
    void this.ctx.resume().catch(() => undefined)
    this.watchUnderruns()
    this.dest = this.ctx.createMediaStreamDestination()
    this.dest.channelCount = 1
    // Makeup gain: its value is 0 and the gate worklet adds the gain as a signal (audio thread, so it also works in
    // a background tab). The soft clipper follows it; both are stateless, so they add no latency.
    this.makeup = this.ctx.createGain()
    this.makeup.gain.value = 0
    this.limiter = this.ctx.createWaveShaper()
    this.limiter.curve = softClipCurve()
    this.limiter.oversample = 'none'
    this.makeup.connect(this.limiter)
    this.sent = this.ctx.createGain()
    this.limiter.connect(this.sent)
    this.sent.connect(this.dest)
    this.stream = this.dest.stream
    this.track = this.stream.getAudioTracks()[0]

    // Persistent chain tail: suppressors plug into `input`, the gate hangs off `shelf`.
    this.input = this.ctx.createGain()
    this.hp = this.ctx.createBiquadFilter()
    this.shelf = this.ctx.createBiquadFilter()
    this.applyFilters(0)
    this.input.connect(this.hp)
    this.hp.connect(this.shelf)

    this.ctx.onstatechange = () => this.ensureRunning()
    for (const type of ['pointerdown', 'keydown', 'visibilitychange'] as const) {
      document.addEventListener(type, this.wake, { passive: true })
    }
    setCueContext(this.ctx)
    setLocalLatencyProvider(this.latencyProvider)
    // "Instant gate" is read here, not pushed by the session (which only knows the older settings).
    let instant = settings.instantGate
    let micGain = settings.micGainDb
    let micAuto = settings.micAuto
    let onlyMe = settings.onlyMe
    this.unsubscribeSettings = settingsStore.subscribe(() => {
      const s = settingsStore.get()
      if (s.instantGate !== instant) {
        instant = s.instantGate
        this.setGateLookaheadMs(gateLookaheadMs(instant))
      }
      if (s.onlyMe !== onlyMe) {
        onlyMe = s.onlyMe
        this.postGate({ onlyMe })
      }
      if (s.micAuto !== micAuto) {
        micAuto = s.micAuto
        this.setAutoLevel(micAuto)
        // Switching Auto off keeps what it had settled on.
        if (!micAuto) this.writeGain(this.reportedGainDb)
        micGain = settingsStore.get().micGainDb
      }
      if (s.micGainDb !== micGain) {
        micGain = s.micGainDb
        if (!this.writingGain) this.setMicGainDb(micGain)
      }
    })
  }

  async start(config: MicConfig, threshold: number, voiceActivation: boolean): Promise<void> {
    const { micGainDb, micAuto, onlyMe } = settingsStore.get()
    this.reportedGainDb = micGainDb
    const gate = await createGate(this.ctx, { micGainDb, autoLevel: micAuto, autoTargetDb: AUTO_LEVEL_TARGET_DB, onlyMe })
    gate.port.onmessage = (event: MessageEvent<GateReport>) => {
      this.reportedGainDb = event.data.gainDb
      this.reportedYou = event.data.you ?? null
      this.persistAutoGain()
      this.onGate(event.data)
      for (const listener of this.listeners) listener(event.data)
    }
    this.shelf.connect(gate)
    gate.connect(this.makeup, 0, 0) // audio
    gate.connect(this.makeup.gain, 1) // gain signal
    this.gate = gate
    this.setThreshold(threshold)
    this.mode = voiceActivation ? 'voice' : 'open'
    this.postGate({ mode: this.mode, lookaheadMs: this.lookaheadMs, voiceBand: true, holdMs: 200, hysteresisDb: 4, onlyMe })
    await this.reconfigure(config)
  }

  /**
   * The smallest buffer is the default, so it must back off on a machine that cannot keep up: when the engine
   * context under-runs repeatedly (Chrome's playbackStats), the setting is turned off and the next join uses the
   * normal buffer. Checked for the first minute only.
   */
  private watchUnderruns() {
    const stats = (this.ctx as AudioContext & { playbackStats?: { underrunEvents: number } }).playbackStats
    if (!this.lowLatencyOutput || !stats) return
    let checks = 0
    const timer = window.setInterval(() => {
      if (this.closed || ++checks > 12) return window.clearInterval(timer)
      if (stats.underrunEvents < UNDERRUN_LIMIT) return
      window.clearInterval(timer)
      settingsStore.patch({ lowLatencyOutput: false })
      this.onNotice('Your audio device could not keep up with the smallest buffer. The next call will use a larger one.')
    }, 5000)
  }

  /** Rebuilds source and noise suppression; the output track is unchanged. Calls are serialised. */
  reconfigure(config: MicConfig): Promise<void> {
    const run = this.queue.then(() => this.rebuild(config))
    this.queue = run.catch(() => undefined)
    return run
  }

  // ---- gate controls -----------------------------------------------------

  /**
   * Open threshold in dB. The gate closes 4 dB lower (see setHysteresis). Moving it also makes the gate forget how
   * loud you are (Only my voice): that is the way to unstick a level it learned wrong.
   */
  setThreshold(db: number) {
    this.postGate({ threshold: db, resetYou: true })
  }

  setHysteresis(db: number) {
    this.postGate({ hysteresisDb: db })
  }

  setHoldMs(ms: number) {
    this.postGate({ holdMs: ms })
  }

  /** Detect on a 300 Hz - 3 kHz copy so club rumble and hiss do not trigger the gate. Audio is untouched. */
  setVoiceBand(on: boolean) {
    this.postGate({ voiceBand: on })
  }

  /** Legacy: true = voice activation, false = open mic. Prefer setTransmitMode. */
  setVoiceActivation(enabled: boolean) {
    this.setTransmitMode(enabled ? 'voice' : 'open')
  }

  setTransmitMode(mode: TransmitMode) {
    this.mode = mode
    this.postGate({ mode })
  }

  /** Only matters in 'ptt' mode. 5 ms fade-in, 40 ms tail. */
  setPttHeld(held: boolean) {
    this.postGate({ pttHeld: held })
  }

  // ---- mic volume ----------------------------------------------------------

  /**
   * Makeup gain in dB, 0..+24, applied after the gate. With Auto on this is only a new starting point (the club
   * check seeds it); Auto then keeps adapting from your speech.
   */
  setMicGainDb(db: number) {
    this.postGate({ micGainDb: clampMicGainDb(db) })
  }

  /** Auto level: keep your gated speech near -18 dBFS (p50). Runs in the gate worklet, on the audio thread. */
  setAutoLevel(on: boolean) {
    this.postGate({ autoLevel: on })
  }

  /**
   * Start "Only my voice" from a level the mic check measured (dBFS, the gate detector's scale), as if the gate had
   * already listened for 2 s: it does not have to relearn you while the neighbours shout. Send it after a threshold
   * change, which forgets the old level.
   */
  seedYou(db: number) {
    if (Number.isFinite(db)) this.postGate({ youDb: db })
  }

  /** How loud you are (dBFS, as the gate's level detector sees it) as of the last gate report; null while unknown. */
  youDb(): number | null {
    return this.reportedYou
  }

  /** The makeup gain in dB as of the last gate report. */
  micGainDb(): number {
    return this.reportedGainDb
  }

  /** The soft clipper (a WaveShaper with oversample 'none') that ends the chain; exposed for measurements. */
  get softClipper(): WaveShaperNode {
    return this.limiter
  }

  /** The makeup GainNode (its `gain` param is driven by the gate worklet); exposed for measurements. */
  get makeupNode(): GainNode {
    return this.makeup
  }

  /** Mute in the gate (fast fade), on everything that is sent (track and fast lane), and on the track itself. */
  setMuted(muted: boolean) {
    this.postGate({ muted })
    this.sent.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.002)
    this.track.enabled = !muted
  }

  /**
   * "Headset voice focus" for close-talk mics: ~100 Hz high-pass plus a gentle -4 dB shelf above 5.5 kHz.
   * Both are zero-latency IIR filters placed before the gate, so the level meter and calibration see them too.
   */
  setHighpass(on: boolean) {
    this.highpass = on
    this.applyFilters(0.01)
  }

  /** How long the gate delays audio in the current mode (look-ahead). 0 with "Instant gate". */
  gateLatencyMs(): number {
    return this.mode === 'voice' ? this.lookaheadMs : 0
  }

  /** Gate look-ahead in ms (voice mode). 0 = instant gate: no delay, but the first syllable may lose a few ms. */
  setGateLookaheadMs(ms: number) {
    this.lookaheadMs = Math.max(0, ms)
    this.postGate({ lookaheadMs: this.lookaheadMs })
  }

  /** Everything this engine adds to your voice, in ms: suppressor, gate look-ahead and the audio output. */
  latencyBreakdown(): { suppressionMs: number; gateMs: number; outputMs: number; totalMs: number } {
    const suppressionMs = this.suppressionLatencyMs()
    const gateMs = this.gateLatencyMs()
    const outputMs = this.outputLatencyMs()
    return { suppressionMs, gateMs, outputMs, totalMs: Math.round((suppressionMs + gateMs + outputMs) * 10) / 10 }
  }

  /** Receive every gate report (used by calibration and the mic test). Returns an unsubscribe function. */
  addGateListener(listener: (report: GateReport) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Report interval of the gate worklet in ms (default 50). Calibration uses a faster one temporarily. */
  setReportInterval(ms: number) {
    this.postGate({ reportMs: ms })
  }

  // ---- noise suppression ---------------------------------------------------

  /** Switches the suppressor and rebuilds the chain. The output track keeps playing. Falls back with a notice if a tier fails to load. */
  setSuppression(kind: SuppressionKind): Promise<void> {
    this.requested = kind
    const config = this.config
    if (!config) return Promise.resolve() // applied by start()
    return this.reconfigure({ ...config, suppression: kind })
  }

  /** The suppressor that is actually running (may differ from the requested one after a fallback). */
  suppression(): SuppressionKind {
    return this.active
  }

  /** Added delay of the current suppressor in ms (see SUPPRESSION_LATENCY_MS for how it was measured). */
  suppressionLatencyMs(): number {
    if (this.active === 'rnnoise' && this.suppressor?.stock) return STOCK_RNNOISE_LATENCY_MS
    return SUPPRESSION_LATENCY_MS[this.active]
  }

  /** ctx.baseLatency + ctx.outputLatency in ms. */
  outputLatencyMs(): number {
    const ctx = this.ctx
    return Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000 * 10) / 10
  }

  // ---- taps for the mic test ----------------------------------------------

  /** Mic signal after suppression and filters, before the gate. */
  get preGateNode(): AudioNode {
    return this.shelf
  }

  /**
   * The open mic stream and whether the browser's own noise suppression was applied to it. With `false` it is the
   * raw capture (the Voice lab records from it instead of opening the device a second time). The caller must not
   * stop it.
   */
  micTap(): { stream: MediaStream; noiseSuppression: boolean } | null {
    const stream = this.micStream
    if (!stream || stream.getAudioTracks()[0]?.readyState !== 'live') return null
    return { stream, noiseSuppression: this.micFiltered }
  }

  /**
   * The last link of the chain: the soft clipper and what is sent. The voice changer
   * (voice-fx-node.ts) is put between them while a voice other than Normal is chosen, and only then.
   */
  get tail(): { from: AudioNode; to: AudioNode } {
    return { from: this.limiter, to: this.sent }
  }

  /** What is actually sent: gate output after the makeup gain and soft clipper. Null until start(). */
  get postGateNode(): AudioNode | null {
    return this.gate ? this.limiter : null
  }

  async setOutputDevice(deviceId: string): Promise<void> {
    const ctx: SinkContext = this.ctx
    if (typeof ctx.setSinkId !== 'function') return
    await ctx.setSinkId(deviceId)
  }

  close() {
    if (this.closed) return
    this.closed = true
    for (const type of ['pointerdown', 'keydown', 'visibilitychange'] as const) {
      document.removeEventListener(type, this.wake)
    }
    this.ctx.onstatechange = null
    this.unsubscribeSettings?.()
    this.unsubscribeSettings = null
    setCueContext(null, this.ctx)
    setLocalLatencyProvider(null)
    this.listeners.clear()
    this.teardownChain()
    this.gate?.port.close()
    this.gate?.disconnect()
    this.makeup.disconnect()
    this.limiter.disconnect()
    this.sent.disconnect()
    this.track.stop()
    void this.ctx.close().catch(() => undefined)
  }

  // ---- internals -------------------------------------------------------------

  /** Auto level's learned value becomes the setting (the next call starts from it): on a change of >= 0.5 dB, at most every 1.5 s. */
  private persistAutoGain() {
    const s = settingsStore.get()
    const now = performance.now()
    if (!s.micAuto || now - this.lastGainWrite < 1500 || Math.abs(this.reportedGainDb - s.micGainDb) < 0.5) return
    this.lastGainWrite = now
    this.writeGain(this.reportedGainDb)
  }

  /** Writes micGainDb without it being pushed back to the worklet as a new seed. */
  private writeGain(db: number) {
    this.writingGain = true
    try {
      settingsStore.patch({ micGainDb: Math.round(clampMicGainDb(db) * 10) / 10 })
    } finally {
      this.writingGain = false
    }
  }

  private postGate(message: Record<string, unknown>) {
    this.gate?.port.postMessage(message)
  }

  private applyFilters(timeConstant: number) {
    const t = this.ctx.currentTime
    const set = (param: AudioParam, value: number) => {
      if (timeConstant > 0) param.setTargetAtTime(value, t, timeConstant)
      else param.value = value
    }
    this.hp.type = 'highpass'
    this.hp.Q.value = Math.SQRT1_2
    set(this.hp.frequency, this.highpass ? VOICE_FOCUS.highpassHz : VOICE_FOCUS.offHz)
    this.shelf.type = 'highshelf'
    this.shelf.frequency.value = VOICE_FOCUS.shelfHz
    set(this.shelf.gain, this.highpass ? VOICE_FOCUS.shelfDb : 0)
  }

  private ensureRunning() {
    if (this.closed) return
    if (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted') {
      void this.ctx.resume().catch(() => undefined)
    }
  }

  private teardownChain(keepMic = false) {
    if (!keepMic) {
      this.micStream?.getTracks().forEach((t) => {
        t.onended = null
        t.stop()
      })
      this.micStream = null
      this.micKey = ''
    }
    this.source?.disconnect()
    this.suppressor?.node.disconnect()
    this.suppressor?.destroy()
    this.source = this.suppressor = null
  }

  /** Our worklet for `kind` died while running: rebuild this chain with the package's worklet. */
  private suppressorFailed(kind: 'rnnoise' | 'gtcrn', failed: SuppressorNode | null) {
    if (this.closed || !failed || this.suppressor !== failed || failed.stock) return
    console.warn(`Callout ${kind} worklet stopped, switching to the package worklet.`)
    this.stockOnly.add(kind)
    const config = this.config
    if (config) void this.reconfigure(config).catch(() => undefined)
  }

  private async makeSuppressor(kind: 'rnnoise' | 'gtcrn'): Promise<SuppressorNode> {
    const holder: { current: SuppressorNode | null } = { current: null }
    const node = await createSuppressor(this.ctx, kind, {
      preferStock: this.stockOnly.has(kind),
      onFail: () => this.suppressorFailed(kind, holder.current),
    })
    holder.current = node
    return node
  }

  private async rebuild(config: MicConfig): Promise<void> {
    if (this.closed || !this.gate) return
    let want: SuppressionKind =
      config.suppression ?? this.requested ?? (config.rnnoise ? 'rnnoise' : 'browser')
    this.requested = want
    const ml = want === 'rnnoise' || want === 'gtcrn'
    if (ml && this.ctx.sampleRate !== 48000) {
      this.onNotice('AI noise suppression needs a 48 kHz audio device; using the browser filter instead.')
      want = 'browser'
    }

    let suppressor: SuppressorNode | null = null
    let kind: SuppressionKind = want
    if (want === 'gtcrn') {
      try {
        suppressor = await this.makeSuppressor('gtcrn')
      } catch {
        this.onNotice('Max noise suppression could not be loaded; using AI suppression instead.')
        kind = 'rnnoise'
      }
    }
    if (kind === 'rnnoise') {
      try {
        suppressor = await this.makeSuppressor('rnnoise')
      } catch {
        this.onNotice('AI noise suppression could not be loaded; using the browser filter instead.')
        kind = 'browser'
        suppressor = null
      }
    }
    if (this.closed || !this.gate) {
      suppressor?.destroy()
      return
    }

    // Acquire the mic first so a failure leaves the working chain untouched. Reuse the open stream when
    // nothing that matters for getUserMedia changed (switching AI tiers must not re-open the device).
    const browserNs = kind === 'browser'
    const key = [config.deviceId, config.echoCancellation, config.autoGainControl ?? false, browserNs].join('|')
    let stream = this.micStream
    const reuse = stream !== null && key === this.micKey && stream.getAudioTracks()[0]?.readyState === 'live'
    if (!reuse) {
      try {
        stream = await openMic(config, browserNs)
      } catch (err) {
        suppressor?.destroy()
        throw err
      }
    }
    if (this.closed || !this.gate || !stream) {
      suppressor?.destroy()
      if (!reuse) stream?.getTracks().forEach((t) => t.stop())
      return
    }
    this.teardownChain(reuse)

    const source = this.ctx.createMediaStreamSource(stream)
    let tail: AudioNode = source
    if (suppressor) {
      source.connect(suppressor.node)
      tail = suppressor.node
      this.suppressor = suppressor
    }
    tail.connect(this.input)
    this.micStream = stream
    this.micKey = key
    this.micFiltered = browserNs
    this.source = source
    // Another microphone is another distance and another level: the gate must learn you again.
    if (this.config && config.deviceId !== this.config.deviceId) this.postGate({ resetYou: true })
    this.config = config
    this.active = kind
    if (!reuse) {
      stream.getAudioTracks()[0].onended = () => {
        if (!this.closed && this.micStream === stream) this.onMicLost()
      }
    }
  }
}
