/**
 * Voice lab: record your raw mic once, then replay the same take through each processing option to compare them
 * by ear, and hear yourself live through the real chain.
 *
 * Nothing here is sent anywhere and nothing is stored: recordings are Float32Arrays in memory (3 at most) and
 * are gone on reload.
 *
 * Recording opens its OWN capture streams (or borrows the call engine's open mic stream read-only), never
 * touches the call engine's nodes, and uses its own AudioContext, so a running call is not interrupted.
 *
 * Replay: the take is rendered once per option in an OfflineAudioContext through the very same worklets and
 * filters the live engine uses (raw -> RNNoise/GTCRN -> voice filter -> gate), shifted back by each option's
 * delay so every option lines up with the raw take. A chip then plays the finished buffer, which is why
 * switching between options is instant and can continue from the same position.
 */
import { isSoloSpace } from '@/lib/phone/solo-core'
import {
  AudioEngine,
  SUPPRESSION_LATENCY_MS,
  SUPPRESSION_SAMPLES,
  addModuleOnce,
  configureVoiceFocus,
  createGate,
  createSuppressor,
  gateLookaheadMs,
  openMic,
  voiceGateOptions,
  type MicConfig,
  type SuppressionKind,
} from './audio'
import { pttStore } from './ptt'
import { getEngine, sessionStore } from '@/lib/call/session'
import { settingsStore, type Settings } from '@/lib/app/settings'
import { createStore } from '@/lib/app/store'

// ---- what can be compared ---------------------------------------------------------------------------------------

export type LabKind = 'raw' | 'browser' | 'rnnoise' | 'gtcrn'

export const LAB_KINDS: ReadonlyArray<{ kind: LabKind; label: string }> = [
  { kind: 'raw', label: 'Raw' },
  { kind: 'browser', label: 'Browser filter' },
  { kind: 'rnnoise', label: 'AI (RNNoise)' },
  { kind: 'gtcrn', label: 'Max (GTCRN)' },
]

export const MAX_CLIPS = 3
export const RECORD_MS = 5000

export interface Variant {
  kind: LabKind
  /** Headset voice focus (high-pass + shelf). */
  filter: boolean
  /** The voice gate, at the threshold from settings. */
  gate: boolean
}

const kindToSuppression = (kind: LabKind): SuppressionKind => (kind === 'raw' ? 'off' : kind)
export const suppressionToKind = (s: SuppressionKind): LabKind => (s === 'off' ? 'raw' : s)

/** The processing you use now, as a lab variant. */
export function currentVariant(s: Settings = settingsStore.get()): Variant {
  return { kind: suppressionToKind(s.suppression), filter: s.highpass, gate: s.transmitMode === 'voice' }
}

/** Added delay of a variant in ms. The browser's own filter runs in capture and cannot be measured: 0. */
export function variantLatency(variant: Variant, instantGate: boolean) {
  const suppressionMs = variant.kind === 'rnnoise' || variant.kind === 'gtcrn' ? SUPPRESSION_LATENCY_MS[variant.kind] : 0
  const gateMs = variant.gate ? gateLookaheadMs(instantGate) : 0
  return { suppressionMs, gateMs, totalMs: Math.round((suppressionMs + gateMs) * 10) / 10 }
}

/** Make a variant the real setting. Gate on means the voice gate; off means open mic (push-to-talk stays). */
export function applyVariant(variant: Variant): Partial<Settings> {
  const s = settingsStore.get()
  let transmitMode = s.transmitMode
  if (variant.gate && transmitMode !== 'voice') transmitMode = 'voice'
  else if (!variant.gate && transmitMode === 'voice') transmitMode = 'open'
  return { suppression: kindToSuppression(variant.kind), highpass: variant.filter, transmitMode }
}

// ---- recordings --------------------------------------------------------------------------------------------------

export interface LabClip {
  id: number
  label: string
  sampleRate: number
  /** Raw mic: no suppression of ours, the browser's own filter off, your echo-cancellation choice. */
  raw: Float32Array
  /** The same moment with the browser's noise suppression on (second capture), or null if unavailable. */
  browser: Float32Array | null
  seconds: number
  echoCancellation: boolean
  /** What the browser says about the mic track the take came from (the mic doctor reads it). */
  track?: { label: string; muted: boolean; sampleRate: number }
  /** The lab context's frame of the first sample (the mic check lines its cue up with it). */
  startFrame?: number
}

export interface LabState {
  clips: LabClip[]
  selectedId: number | null
  /** User choices; null follows the current settings. */
  kind: LabKind | null
  filter: boolean | null
  gate: boolean | null
}

export const labStore = createStore<LabState>({ clips: [], selectedId: null, kind: null, filter: null, gate: null })

let nextId = 1

export function selectClip(id: number) {
  stopPlayback()
  labStore.patch({ selectedId: id })
}

export function renameClip(id: number, label: string) {
  labStore.set((s) => ({ ...s, clips: s.clips.map((c) => (c.id === id ? { ...c, label } : c)) }))
}

export function removeClip(id: number) {
  stopPlayback()
  clearCache(id)
  labStore.set((s) => {
    const clips = s.clips.filter((c) => c.id !== id)
    return { ...s, clips, selectedId: s.selectedId === id ? (clips[clips.length - 1]?.id ?? null) : s.selectedId }
  })
}

function addClip(clip: LabClip) {
  labStore.set((s) => {
    const clips = [...s.clips, clip]
    while (clips.length > MAX_CLIPS) clearCache(clips.shift()!.id)
    return { ...s, clips, selectedId: clip.id }
  })
}

/** A take that is not in the Voice lab's list (the mic doctor's pieces). Release it with `forgetClip`. */
export function makeClip(raw: Float32Array, sampleRate: number, echoCancellation: boolean, label = 'Mic doctor'): LabClip {
  return { id: nextId++, label, sampleRate, raw, browser: null, seconds: raw.length / sampleRate, echoCancellation }
}

export function forgetClip(id: number) {
  clearCache(id)
}

function defaultLabel(): string {
  const used = new Set(labStore.get().clips.map((c) => c.label))
  for (let n = 1; ; n++) if (!used.has(`Take ${n}`)) return `Take ${n}`
}

// ---- the lab's own audio context -----------------------------------------------------------------------------------

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }

let labCtx: AudioContext | null = null

/** Call synchronously from a click so the context may start. */
export function prepareLabContext(): AudioContext {
  if (!labCtx || labCtx.state === 'closed') {
    labCtx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    const outputId = settingsStore.get().outputId
    const ctx: SinkContext = labCtx
    if (outputId && typeof ctx.setSinkId === 'function') void ctx.setSinkId(outputId).catch(() => undefined)
  }
  void labCtx.resume().catch(() => undefined)
  return labCtx
}

/** Stop everything and free the lab's audio context. Recordings stay. */
export function releaseLab() {
  stopPlayback(true)
  recordAbort?.abort()
  const ctx = labCtx
  labCtx = null
  if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined)
}

// ---- recording -----------------------------------------------------------------------------------------------------

export class LabError extends Error {
  readonly code: 'denied' | 'nomic' | 'silent' | 'failed' | 'aborted'
  constructor(code: LabError['code'], message: string) {
    super(message)
    this.code = code
  }
}

let recordAbort: AbortController | null = null

function micConfig(s: Settings): MicConfig {
  return {
    deviceId: s.micId,
    rnnoise: false,
    echoCancellation: s.echoCancellation,
    autoGainControl: false,
  }
}

function toLabError(err: unknown): LabError {
  if (err instanceof LabError) return err
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new LabError('denied', 'Microphone access is blocked. Allow it in your browser’s site settings, then try again.')
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new LabError('nomic', 'No microphone found. Plug one in and try again.')
  }
  return new LabError('failed', 'The recording failed. Another app may be using the microphone.')
}

const dbOf = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -120)

export interface RecordOptions {
  ms?: number
  /** Level of the raw mic in dBFS, about 20 times a second. */
  onLevel?: (db: number) => void
  /** Seconds recorded so far, with every chunk. */
  onSeconds?: (seconds: number) => void
  /** Keep a silent take instead of failing (the mic doctor wants to tell silence from a wrong device itself). */
  keepSilent?: boolean
  /** Do not add the take to the Voice lab's list. */
  transient?: boolean
  /** Also record the browser's own noise filter (a second capture of the mic). Default true. */
  browserCopy?: boolean
  /** Every chunk of the raw mic as it arrives, with the lab context's frame of its first sample. */
  onChunk?: (samples: Float32Array, frame: number) => void
  /** Checked after every chunk: true ends the take early, keeping what was recorded. */
  stopWhen?: () => boolean
}

/**
 * Records the raw mic for `ms` (and, at the same moment, a copy with the browser's noise suppression on).
 * Must be called from a click (it creates the lab's audio context before its first await).
 */
export async function recordClip(opts: RecordOptions = {}): Promise<LabClip> {
  const ms = opts.ms ?? RECORD_MS
  const ctx = prepareLabContext()
  recordAbort?.abort()
  const abort = (recordAbort = new AbortController())
  const settings = settingsStore.get()
  const config = micConfig(settings)
  const own: MediaStream[] = []
  const nodes: AudioNode[] = []
  let recorder: AudioWorkletNode | null = null
  try {
    // The call's mic stream is borrowed (read-only) so a call never has to share its device.
    const tap = getEngine()?.micTap() ?? null
    let rawStream: MediaStream | null = tap && !tap.noiseSuppression ? tap.stream : null
    let browserStream: MediaStream | null = tap?.noiseSuppression ? tap.stream : null
    if (!rawStream) {
      rawStream = await openMic(config, false)
      own.push(rawStream)
    }
    if (!browserStream && opts.browserCopy !== false) {
      try {
        const s = await openMic(config, true)
        own.push(s)
        browserStream = s
      } catch {
        browserStream = null
      }
    }
    // Chrome may hand back the same processing for both captures; then there is nothing to compare.
    if (browserStream && browserStream.getAudioTracks()[0]?.getSettings().noiseSuppression !== true) {
      const i = own.indexOf(browserStream)
      if (i >= 0) {
        own[i].getTracks().forEach((t) => t.stop())
        own.splice(i, 1)
      }
      browserStream = null
    }
    if (abort.signal.aborted) throw new LabError('aborted', 'Cancelled')

    await addModuleOnce(ctx, '/worklets/recorder.js')
    const sampleRate = ctx.sampleRate
    const total = Math.round((ms / 1000) * sampleRate)
    const merger = ctx.createChannelMerger(2)
    const mute = ctx.createGain()
    mute.gain.value = 0
    recorder = new AudioWorkletNode(ctx, 'callout-recorder', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      processorOptions: { channels: 2 },
    })
    const rawSource = ctx.createMediaStreamSource(rawStream)
    rawSource.connect(merger, 0, 0)
    nodes.push(rawSource, merger, mute, recorder)
    if (browserStream) {
      const browserSource = ctx.createMediaStreamSource(browserStream)
      browserSource.connect(merger, 0, 1)
      nodes.push(browserSource)
    }
    merger.connect(recorder)
    recorder.connect(mute)
    mute.connect(ctx.destination)

    const raw = new Float32Array(total)
    const browser = browserStream ? new Float32Array(total) : null
    let got = 0
    let startFrame = -1
    let stopSent = false
    await new Promise<void>((resolve, reject) => {
      const stall = window.setInterval(() => {
        if (abort.signal.aborted) fail(new LabError('aborted', 'Cancelled'))
      }, 100)
      const guard = window.setTimeout(() => fail(new LabError('failed', 'The recording failed. Try again.')), ms + 4000)
      const finish = () => {
        window.clearInterval(stall)
        window.clearTimeout(guard)
      }
      const fail = (err: LabError) => {
        finish()
        reject(err)
      }
      recorder!.port.onmessage = (event: MessageEvent<{ channels?: Float32Array[]; frame?: number; done?: boolean }>) => {
        const data = event.data
        if (data.done) {
          finish()
          resolve()
          return
        }
        const ch = data.channels
        if (!ch || got >= total) return
        if (startFrame < 0) startFrame = data.frame ?? 0
        const n = Math.min(ch[0].length, total - got)
        raw.set(ch[0].subarray(0, n), got)
        if (browser && ch[1]) browser.set(ch[1].subarray(0, n), got)
        got += n
        let sq = 0
        for (let i = 0; i < n; i++) sq += ch[0][i] * ch[0][i]
        const rms = Math.sqrt(sq / Math.max(1, n))
        opts.onLevel?.(dbOf(rms))
        opts.onSeconds?.(got / sampleRate)
        opts.onChunk?.(raw.subarray(got - n, got), data.frame ?? 0)
        if ((got >= total || opts.stopWhen?.()) && !stopSent) {
          stopSent = true
          recorder!.port.postMessage('stop')
        }
      }
    })
    if (abort.signal.aborted) throw new LabError('aborted', 'Cancelled')
    // Ended early: keep what came in.
    const take = got < total ? raw.slice(0, got) : raw
    let peak = 0
    for (let i = 0; i < take.length; i++) peak = Math.max(peak, Math.abs(take[i]))
    if (peak < 0.002 && !opts.keepSilent) throw new LabError('silent', 'No sound was picked up. Check that the right microphone is selected and not muted.')
    const clip: LabClip = {
      id: nextId++,
      label: defaultLabel(),
      sampleRate,
      raw: take,
      browser: browser && got < total ? browser.slice(0, got) : browser,
      seconds: take.length / sampleRate,
      echoCancellation: settings.echoCancellation,
      startFrame: Math.max(0, startFrame),
    }
    const track = rawStream.getAudioTracks()[0]
    if (track) clip.track = { label: track.label, muted: track.muted, sampleRate: track.getSettings().sampleRate ?? 0 }
    if (!opts.transient) addClip(clip)
    return clip
  } catch (err) {
    throw toLabError(err)
  } finally {
    if (recorder) recorder.port.onmessage = null
    for (const node of nodes) node.disconnect()
    for (const stream of own) stream.getTracks().forEach((t) => t.stop())
    if (recordAbort === abort) recordAbort = null
  }
}

export function cancelRecording() {
  recordAbort?.abort()
}

// ---- rendering (the real worklets, offline) -----------------------------------------------------------------------

const renderCache = new Map<string, AudioBuffer>()
const CACHE_LIMIT = 40

function clearCache(clipId?: number) {
  if (clipId === undefined) return renderCache.clear()
  for (const key of [...renderCache.keys()]) if (key.startsWith(`${clipId}|`)) renderCache.delete(key)
}

function remember(key: string, buffer: AudioBuffer): AudioBuffer {
  renderCache.set(key, buffer)
  while (renderCache.size > CACHE_LIMIT) renderCache.delete(renderCache.keys().next().value as string)
  return buffer
}

function toBuffer(samples: Float32Array, sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: samples.length, sampleRate, numberOfChannels: 1 })
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
  return buffer
}

/** Everything after `skip` samples of a rendered buffer: removes the chain's delay so options line up. */
function trimmed(rendered: AudioBuffer, skip: number, length: number): AudioBuffer {
  const out = new AudioBuffer({ length, sampleRate: rendered.sampleRate, numberOfChannels: 1 })
  out.copyToChannel(rendered.getChannelData(0).subarray(skip, skip + length) as Float32Array<ArrayBuffer>, 0)
  return out
}

async function renderSuppressed(clip: LabClip, kind: 'rnnoise' | 'gtcrn'): Promise<AudioBuffer> {
  const key = `${clip.id}|s|${kind}`
  const hit = renderCache.get(key)
  if (hit) return hit
  const delay = SUPPRESSION_SAMPLES[kind]
  const n = clip.raw.length
  const ctx = new OfflineAudioContext(1, n + delay, clip.sampleRate)
  const suppressor = await createSuppressor(ctx, kind)
  const src = ctx.createBufferSource()
  src.buffer = toBuffer(clip.raw, clip.sampleRate)
  src.connect(suppressor.node)
  suppressor.node.connect(ctx.destination)
  src.start()
  const rendered = await ctx.startRendering()
  suppressor.destroy()
  return remember(key, trimmed(rendered, delay, n))
}

/** The take through one variant, aligned with the raw take (so A/B switching lines up). */
export async function renderVariant(clip: LabClip, variant: Variant): Promise<AudioBuffer> {
  const s = settingsStore.get()
  const look = gateLookaheadMs(s.instantGate)
  // In a call, the engine already knows how loud you are: the render starts from that (to the nearest dB, so the cache holds).
  const youDb = variant.gate && s.onlyMe ? getEngine()?.youDb() ?? null : null
  const seed = youDb === null ? null : Math.round(youDb)
  const key = `${clip.id}|v|${variant.kind}|${+variant.filter}|${+variant.gate}|${variant.gate ? `${s.threshold}|${look}|${+s.onlyMe}|${seed ?? ''}` : ''}`
  const hit = renderCache.get(key)
  if (hit) return hit

  let base: AudioBuffer
  if (variant.kind === 'rnnoise' || variant.kind === 'gtcrn') base = await renderSuppressed(clip, variant.kind)
  else if (variant.kind === 'browser') {
    if (!clip.browser) throw new LabError('failed', 'The browser filter is only available live.')
    base = toBuffer(clip.browser, clip.sampleRate)
  } else base = toBuffer(clip.raw, clip.sampleRate)
  if (!variant.filter && !variant.gate) return remember(key, base)

  const n = base.length
  const skip = variant.gate ? Math.round((look / 1000) * clip.sampleRate) : 0
  const ctx = new OfflineAudioContext(1, n + skip, clip.sampleRate)
  const src = ctx.createBufferSource()
  src.buffer = base
  let tail: AudioNode = src
  if (variant.filter) {
    const hp = ctx.createBiquadFilter()
    const shelf = ctx.createBiquadFilter()
    configureVoiceFocus(hp, shelf, true)
    tail.connect(hp)
    hp.connect(shelf)
    tail = shelf
  }
  if (variant.gate) {
    const gate = await createGate(ctx, { ...voiceGateOptions(s.threshold, s.instantGate, s.onlyMe), ...(seed === null ? {} : { youDb: seed }) })
    tail.connect(gate)
    tail = gate
  }
  tail.connect(ctx.destination)
  src.start()
  const rendered = await ctx.startRendering()
  return remember(key, skip > 0 ? trimmed(rendered, skip, n) : rendered)
}

// ---- playback ------------------------------------------------------------------------------------------------------

interface Playing {
  clipId: number
  key: string
  source: AudioBufferSourceNode
  gain: GainNode
  /** ctx.currentTime when position `offset` was heard. */
  startedAt: number
  offset: number
  duration: number
}

let playing: Playing | null = null
const FADE = 0.015

export const playerStore = createStore<{ rendering: boolean; playingKey: string | null; error: string }>({
  rendering: false,
  playingKey: null,
  error: '',
})

export const variantKey = (v: Variant) => `${v.kind}|${+v.filter}|${+v.gate}`

/** 0..1 through the take that is playing, or 0. */
export function playbackProgress(): number {
  const p = playing
  if (!p || !labCtx) return 0
  return Math.min(1, Math.max(0, (p.offset + labCtx.currentTime - p.startedAt) / p.duration))
}

function fadeOut(p: Playing, ctx: AudioContext) {
  const now = ctx.currentTime
  p.gain.gain.cancelScheduledValues(now)
  p.gain.gain.setValueAtTime(p.gain.gain.value, now)
  p.gain.gain.linearRampToValueAtTime(0, now + FADE)
  p.source.onended = null
  try {
    p.source.stop(now + FADE + 0.005)
  } catch {
    /* already stopped */
  }
  window.setTimeout(() => p.gain.disconnect(), (FADE + 0.05) * 1000)
}

export function stopPlayback(silent = false) {
  const p = playing
  playing = null
  if (p && labCtx) fadeOut(p, labCtx)
  if (!silent) playerStore.patch({ playingKey: null })
}

/**
 * Plays a variant of the clip. If another variant of the same clip is already playing it continues from the
 * same position (instant A/B). Call from a click.
 */
export async function playVariant(clip: LabClip, variant: Variant): Promise<void> {
  const ctx = prepareLabContext()
  const key = variantKey(variant)
  let buffer: AudioBuffer
  playerStore.patch({ rendering: true, error: '' })
  try {
    buffer = await renderVariant(clip, variant)
  } catch (err) {
    console.warn('Voice lab: could not render', variant, err)
    playerStore.patch({ rendering: false, error: err instanceof LabError ? err.message : 'Could not prepare that option.' })
    return
  }
  playerStore.patch({ rendering: false })
  if (!labCtx || labCtx !== ctx) return // the section was closed while rendering

  let offset = 0
  const previous = playing
  if (previous && previous.clipId === clip.id) {
    const at = previous.offset + ctx.currentTime - previous.startedAt
    if (at < previous.duration - 0.05) offset = at
  }
  if (previous) fadeOut(previous, ctx)

  const source = ctx.createBufferSource()
  source.buffer = buffer
  const gain = ctx.createGain()
  const now = ctx.currentTime
  gain.gain.setValueAtTime(0, now)
  gain.gain.linearRampToValueAtTime(1, now + FADE)
  source.connect(gain)
  gain.connect(ctx.destination)
  const next: Playing = { clipId: clip.id, key, source, gain, startedAt: now, offset, duration: buffer.duration }
  source.onended = () => {
    if (playing === next) {
      playing = null
      playerStore.patch({ playingKey: null })
    }
    gain.disconnect()
  }
  source.start(now, offset)
  playing = next
  playerStore.patch({ playingKey: key })
}

// ---- hear yourself: the live chain ---------------------------------------------------------------------------------

export class LabBusyError extends Error {}

export interface MonitorLease {
  engine: AudioEngine
  /** True when this is the call's own engine (never closed by us). */
  borrowed: boolean
  release: () => void
}

/**
 * The engine for "Hear yourself". In a space it is the call's own engine (so you hear exactly what is being
 * sent, with the real gate). In the lobby it is a throwaway engine configured like the call would be: same
 * suppression, voice focus, gate mode and threshold. Create it inside a click.
 */
export async function acquireMonitorEngine(onLevel: (db: number) => void): Promise<MonitorLease> {
  // Solo (lib/phone/solo.ts) has a session but no mic: the lab makes its own engine, as outside a call.
  if (sessionStore.get().phase !== 'lobby' && !isSoloSpace(sessionStore.get().space)) {
    const live = getEngine()
    if (!live?.postGateNode) throw new LabBusyError('The call is still connecting.')
    const unsubscribe = live.addGateListener((r) => onLevel(r.level))
    return { engine: live, borrowed: true, release: unsubscribe }
  }

  const s = settingsStore.get()
  const engine = new AudioEngine()
  engine.onGate = (r) => onLevel(r.level)
  const config = (st: Settings): MicConfig => ({
    deviceId: st.micId,
    rnnoise: st.suppression === 'rnnoise' || st.suppression === 'gtcrn',
    suppression: st.suppression,
    echoCancellation: st.echoCancellation,
  })
  const applyMode = (st: Settings) => {
    engine.setTransmitMode(st.transmitMode)
    engine.setPttHeld(st.transmitMode === 'ptt' && pttStore.get().held)
  }
  try {
    await engine.start(config(s), s.threshold, s.transmitMode !== 'open')
    engine.setHighpass(s.highpass)
    applyMode(s)
  } catch (err) {
    engine.close()
    throw err
  }

  // Follow settings changes made while it is open ("Use this", the Noise section is not visible but be safe).
  let before = s
  const unsubSettings = settingsStore.subscribe(() => {
    const next = settingsStore.get()
    const prev = before
    before = next
    if (next.threshold !== prev.threshold) engine.setThreshold(next.threshold)
    if (next.highpass !== prev.highpass) engine.setHighpass(next.highpass)
    if (next.transmitMode !== prev.transmitMode) applyMode(next)
    if (next.suppression !== prev.suppression || next.micId !== prev.micId || next.echoCancellation !== prev.echoCancellation) {
      void engine.reconfigure(config(next)).catch(() => undefined)
    }
  })
  const unsubPtt = pttStore.subscribe(() => {
    if (settingsStore.get().transmitMode === 'ptt') engine.setPttHeld(pttStore.get().held)
  })
  return {
    engine,
    borrowed: false,
    release: () => {
      unsubSettings()
      unsubPtt()
      engine.close()
    },
  }
}
