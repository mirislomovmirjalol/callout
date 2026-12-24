/**
 * The mic check, the live part: one take of at most 5 seconds while you talk like in a match, with a soft cue through
 * your headphones at the start. The pure analysis (mic-doctor-core.ts) picks every sound setting for the room; they
 * are applied at once, kept as the sound place for this network, and can be undone.
 *
 * It reuses the Voice lab's recorder, offline renderer and output context. The take lives in memory only: it is
 * never written to disk and never leaves the page. Run from Settings, the call's mic is held back meanwhile; run by
 * itself in a call, it is not (it must never stop you talking).
 */
import { setNetChecked } from '@/hooks/use-onboarding'
import { softClipCurve } from './audio'
import {
  Meter,
  TAKE_SECONDS,
  analyze,
  cueWave,
  decide,
  describeChanges,
  diagnose,
  tune,
  type Device,
  type DoctorContext,
  type IssueText,
  type Line,
  type Recording,
  type RoomKind,
  type SettingsView,
  type Tuning,
} from './mic-doctor-core'
import { t } from '@/lib/i18n'
import { placesStore, saveCheckedPlace } from './places'
import { getEngine, sessionStore } from '@/lib/call/session'
import { settingsStore, updateSettings, type Settings } from '@/lib/app/settings'
import { createStore } from '@/lib/app/store'
import { cancelRecording, forgetClip, makeClip, prepareLabContext, recordClip, renderVariant, suppressionToKind, LabError, type Variant } from './voicelab'

export type DoctorPhase = 'idle' | 'tap' | 'opening' | 'listening' | 'checking' | 'result' | 'error'

export interface DoctorState {
  phase: DoctorPhase
  /** Started by itself in a call (the room's card), not from Settings. */
  auto: boolean
  /** Live level of the raw mic as the gate hears it, dBFS. */
  level: number
  /** Share of the longest take heard so far (0..1). */
  progress: number
  tuning: Tuning | null
  /** What the check changed, as short lines (keys for t()). */
  changes: Line[]
  /** The settings from before the check can be put back. */
  canUndo: boolean
  undone: boolean
  playing: boolean
  /** An English key for t(). */
  error: string
  /** From the start to the result, ms. */
  ms: number
}

const initial: DoctorState = { phase: 'idle', auto: false, level: -120, progress: 0, tuning: null, changes: [], canUndo: false, undone: false, playing: false, error: '', ms: 0 }

export const doctorStore = createStore<DoctorState>(initial)

const SAMPLE_SECONDS = 3.5
/** The cue starts this long after the first sound comes in. */
const CUE_DELAY = 0.03

interface Take {
  rec: Recording
  ctx: DoctorContext
  sampleStart: number
}

let take: Take | null = null
let run = 0
let playing: { source: AudioBufferSourceNode; gain: GainNode; shaper: WaveShaperNode } | null = null
let held = false
let undo: (() => void) | null = null

const patch = (p: Partial<DoctorState>) => doctorStore.patch(p)

// From Settings the call's mic is held back for the take, so nobody on the call hears the test.
function holdBack(on: boolean) {
  const engine = getEngine()
  if (on && engine) {
    engine.setMuted(true)
    held = true
  } else if (!on && held) {
    held = false
    const { muted, deafened } = sessionStore.get()
    getEngine()?.setMuted(muted || deafened)
  }
}

function view(s: Settings): SettingsView {
  return {
    micId: s.micId,
    micGainDb: s.micGainDb,
    micAuto: s.micAuto,
    suppression: s.suppression,
    echoCancellation: s.echoCancellation,
    transmitMode: s.transmitMode,
    threshold: s.threshold,
    onlyMe: s.onlyMe,
    highpass: s.highpass,
  }
}

async function listDevices(): Promise<Device[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label }))
  } catch {
    return []
  }
}

function context(track: { label: string; muted: boolean; sampleRate: number }, devices: Device[]): DoctorContext {
  const s = settingsStore.get()
  return {
    micGainDb: s.micGainDb,
    micAuto: s.micAuto,
    echoCancellation: s.echoCancellation,
    suppression: s.suppression,
    transmitMode: s.transmitMode,
    highpass: s.highpass,
    onlyMe: s.onlyMe,
    threshold: s.threshold,
    micId: s.micId,
    trackMuted: track.muted,
    trackLabel: track.label,
    captureRate: track.sampleRate,
    devices,
  }
}

/** The soft cue through the headphones or speakers. Returns the context frame it starts at. */
function playCue(ctx: AudioContext): number {
  const wave = cueWave(ctx.sampleRate)
  const buffer = new AudioBuffer({ length: wave.length, sampleRate: ctx.sampleRate, numberOfChannels: 1 })
  buffer.copyToChannel(wave as Float32Array<ArrayBuffer>, 0)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  const when = ctx.currentTime + CUE_DELAY
  source.onended = () => source.disconnect()
  source.start(when)
  return Math.round(when * ctx.sampleRate)
}

/** Chrome lets the context run after the Join tap; iPhone Safari wants a tap of its own. */
async function running(ctx: AudioContext, ms: number): Promise<boolean> {
  if (ctx.state === 'running') return true
  await new Promise<void>((resolve) => {
    const done = () => {
      window.clearTimeout(timer)
      ctx.removeEventListener('statechange', done)
      resolve()
    }
    const timer = window.setTimeout(done, ms)
    ctx.addEventListener('statechange', done)
  })
  return (ctx.state as AudioContextState) === 'running'
}

/** The take through the filter the check picked and voice focus (no gate), lined up with the raw take. */
async function processedWith(rec: Recording, suppression: Settings['suppression'], highpass: boolean): Promise<Float32Array | undefined> {
  const kind = suppressionToKind(suppression)
  const variant: Variant = { kind: kind === 'browser' ? 'raw' : kind, filter: highpass, gate: false }
  const clip = makeClip(rec.take, rec.sampleRate, true, 'Mic check')
  try {
    return (await renderVariant(clip, variant)).getChannelData(0)
  } catch {
    return undefined
  } finally {
    forgetClip(clip.id)
  }
}

function errorKey(err: unknown): string {
  if (err instanceof LabError) return err.message
  return 'The check could not run. Another app may be using the microphone.'
}

/**
 * Listens for at most 5 s and sets everything for the room. From a tap, call it synchronously in the click (it starts
 * the audio context before its first await) and say `tapped`. With `auto` (the room's card) it never holds the call's
 * mic back, and when the browser will not play sound without a tap it stops at the "tap" phase.
 */
export async function startDoctor(opts: { auto?: boolean; tapped?: boolean } = {}): Promise<void> {
  const auto = opts.auto === true
  stopSample()
  cancelRecording()
  holdBack(false)
  const token = ++run
  const t0 = performance.now()
  const ctx = prepareLabContext()
  undo = null
  take = null
  patch({ ...initial, phase: 'opening', auto })
  if (!(await running(ctx, auto && !opts.tapped ? 400 : 1500))) {
    if (token === run) patch({ phase: 'tap' })
    return
  }
  if (token !== run) return
  if (!auto) holdBack(true)

  const meter = new Meter(ctx.sampleRate)
  const cue = !sessionStore.get().deafened
  let startFrame = -1
  let cueAt: number | null = null
  try {
    const devices = listDevices()
    const clip = await recordClip({
      ms: TAKE_SECONDS * 1000,
      keepSilent: true,
      transient: true,
      browserCopy: false,
      onChunk: (samples, frame) => {
        if (token !== run) return
        if (startFrame < 0) {
          startFrame = frame
          if (cue) cueAt = playCue(ctx) - frame
          patch({ phase: 'listening' })
        }
        meter.push(samples)
        patch({ level: meter.level, progress: Math.min(1, meter.seconds / TAKE_SECONDS) })
      },
      stopWhen: () => token !== run || meter.enough(cueAt),
    })
    if (token !== run) return
    holdBack(false)
    patch({ phase: 'checking', progress: 1 })
    const rec: Recording = { sampleRate: clip.sampleRate, take: clip.raw, cueAt }
    const dctx = context(clip.track ?? { label: '', muted: false, sampleRate: 0 }, await devices)
    const reading = analyze(rec)
    const choice = decide(dctx, reading)
    const processed = await processedWith(rec, choice.suppression, choice.highpass)
    if (token !== run) return
    const d = diagnose(dctx, rec, processed, reading)
    take = { rec, ctx: dctx, sampleStart: d.sampleStart }
    const tuning = tune(dctx, d)
    let changes: Line[] = []
    if (tuning.ok) {
      const before = settingsStore.get()
      updateSettings(tuning.patch)
      // The gate starts from your level as the check heard it, instead of learning it while the neighbours talk.
      if (tuning.patch.onlyMe) getEngine()?.seedYou(d.plan.youDb)
      changes = describeChanges(view(before), view(settingsStore.get()), dctx.devices)
      const restore: Partial<Settings> = {}
      for (const k of Object.keys(tuning.patch) as Array<keyof Tuning['patch']>) (restore as Record<string, unknown>)[k] = before[k]
      const unsave = saveCheckedPlace(t(PLACE_NAME[tuning.room], { date: shortDate() }))
      undo = () => {
        updateSettings(restore)
        unsave?.()
      }
      setNetChecked(placesStore.get().here)
    }
    patch({ phase: 'result', tuning, changes, canUndo: undo !== null, ms: Math.round(performance.now() - t0) })
  } catch (err) {
    if (token !== run) return
    holdBack(false)
    patch({ phase: 'error', error: errorKey(err) })
  }
}

const PLACE_NAME: Record<RoomKind, string> = {
  quiet: 'Quiet room {date}',
  noisy: 'Noisy room {date}',
  loud: 'Loud room {date}',
}

function shortDate(): string {
  try {
    return new Date().toLocaleDateString(document.documentElement.lang || undefined, { day: 'numeric', month: 'short' })
  } catch {
    return new Date().toISOString().slice(5, 10)
  }
}

/** Puts back the settings (and the sound place) from before the check. */
export function undoCheck() {
  const u = undo
  undo = null
  if (!u) return
  stopSample()
  u()
  patch({ canUndo: false, undone: true, changes: [] })
}

/** A one-tap fix for something the check could not set (another mic, push to talk). Another mic means a new take. */
export function applyIssueFix(issue: IssueText) {
  if (!issue.fix) return
  updateSettings(issue.fix.patch as Partial<Settings>)
  if (issue.fix.rerun) void startDoctor({ auto: doctorStore.get().auto, tapped: true })
  else {
    const tuning = doctorStore.get().tuning
    if (tuning) patch({ tuning: { ...tuning, issues: tuning.issues.filter((i) => i !== issue) } })
  }
}

/** The best few seconds of the take, through the noise filter, voice focus, gate and mic volume in use now. */
export async function playSample(): Promise<void> {
  const tk = take
  if (!tk) return
  stopSample()
  const ctx = prepareLabContext()
  const sr = tk.rec.sampleRate
  const from = Math.round(tk.sampleStart * sr)
  const piece = makeClip(tk.rec.take.slice(from, from + Math.round(SAMPLE_SECONDS * sr)), sr, true, 'Mic check')
  try {
    const s = settingsStore.get()
    const kind = suppressionToKind(s.suppression)
    const buffer = await renderVariant(piece, { kind: kind === 'browser' ? 'raw' : kind, filter: s.highpass, gate: s.transmitMode === 'voice' })
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = Math.pow(10, s.micGainDb / 20)
    // What is sent goes through the same soft clipper, so loud peaks sound as your teammates hear them.
    const shaper = ctx.createWaveShaper()
    shaper.curve = softClipCurve()
    shaper.oversample = 'none'
    const scale = ctx.createGain()
    scale.gain.value = 0.9
    source.connect(gain)
    gain.connect(shaper)
    shaper.connect(scale)
    scale.connect(ctx.destination)
    const handle = { source, gain, shaper }
    source.onended = () => {
      if (playing === handle) {
        playing = null
        patch({ playing: false })
      }
      scale.disconnect()
    }
    source.start()
    playing = handle
    patch({ playing: true })
  } catch {
    patch({ playing: false })
  } finally {
    forgetClip(piece.id)
  }
}

function stopSample() {
  const p = playing
  playing = null
  if (p) {
    p.source.onended = null
    try {
      p.source.stop()
    } catch {
      /* already stopped */
    }
    p.gain.disconnect()
    p.shaper.disconnect()
  }
  if (doctorStore.get().playing) patch({ playing: false })
}

/** Skip or close: it will not start by itself on this network again. */
export function skipCheck() {
  setNetChecked(placesStore.get().here)
  cancelDoctor()
}

/** Leaving: stop listening, give the call its mic back, forget the take. Settings already applied stay. */
export function cancelDoctor() {
  run += 1
  cancelRecording()
  stopSample()
  holdBack(false)
  take = null
  undo = null
  doctorStore.set(initial)
}
