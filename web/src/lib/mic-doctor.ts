/**
 * Mic doctor, the live part: listens for about 10 seconds (quiet, speech, a probe through the speakers), hands the
 * samples to the pure diagnosis, applies the one-tap fixes and plays the result back.
 *
 * It reuses the Voice lab's recorder, offline renderer and output context. The take lives in memory only: it is
 * never written to disk and never leaves the page, and while a call is running the call's mic is held back so
 * nobody hears the test.
 */
import { softClipCurve } from './audio'
import {
  PROBE_PULSES,
  PROBE_SECONDS,
  QUIET_SECONDS,
  SPEECH_SECONDS,
  combineFixes,
  describeChanges,
  diagnose,
  type Device,
  type Diagnosis,
  type DoctorContext,
  type Processed,
  type Recording,
  type SettingsView,
} from './mic-doctor-core'
import { getEngine, sessionStore } from './session'
import { settingsStore, updateSettings, type Settings } from './settings'
import { createStore } from './store'
import { cancelRecording, currentVariant, forgetClip, makeClip, prepareLabContext, recordClip, renderVariant, LabError, type LabClip, type Variant } from './voicelab'

export type DoctorPhase = 'idle' | 'opening' | 'quiet' | 'speech' | 'probe' | 'analyzing' | 'result' | 'working' | 'error'

export interface DoctorState {
  phase: DoctorPhase
  /** Seconds left in the current stretch. */
  remaining: number
  /** Live level of the raw mic, dBFS. */
  level: number
  diagnosis: Diagnosis | null
  /** What the fixes changed, as short lines. */
  changes: string[]
  /** The fixes were applied and the sample played at least once. */
  done: boolean
  playing: boolean
  error: string
}

const initial: DoctorState = { phase: 'idle', remaining: 0, level: -120, diagnosis: null, changes: [], done: false, playing: false, error: '' }

export const doctorStore = createStore<DoctorState>(initial)

const TOTAL_SECONDS = QUIET_SECONDS + SPEECH_SECONDS + PROBE_SECONDS
const SAMPLE_SECONDS = 3.5

interface Take {
  sampleRate: number
  quiet: Float32Array
  speech: Float32Array
  probe: Float32Array
  track: NonNullable<LabClip['track']>
  devices: Device[]
}

let take: Take | null = null
let run = 0
let playing: { source: AudioBufferSourceNode; gain: GainNode; shaper: WaveShaperNode } | null = null
let held = false

const patch = (p: Partial<DoctorState>) => doctorStore.patch(p)

// The call's mic is held back for the test, so nobody on the call hears it.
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
  return { micId: s.micId, micGainDb: s.micGainDb, micAuto: s.micAuto, suppression: s.suppression, echoCancellation: s.echoCancellation, transmitMode: s.transmitMode, threshold: s.threshold }
}

async function listDevices(): Promise<Device[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label }))
  } catch {
    return []
  }
}

function context(t: Take): DoctorContext {
  const s = settingsStore.get()
  return {
    micGainDb: s.micGainDb,
    micAuto: s.micAuto,
    echoCancellation: s.echoCancellation,
    suppression: s.suppression,
    transmitMode: s.transmitMode,
    micId: s.micId,
    trackMuted: t.track.muted,
    trackLabel: t.track.label,
    captureRate: t.track.sampleRate,
    devices: t.devices,
  }
}

function recording(t: Take): Recording {
  return { sampleRate: t.sampleRate, quiet: t.quiet, speech: t.speech, probe: t.probe }
}

/** The browser's own filter only exists while capturing, so the offline copy uses the raw take instead. */
function variantNow(gate: boolean): Variant {
  const v = currentVariant()
  return { ...v, kind: v.kind === 'browser' ? 'raw' : v.kind, gate }
}

/** The two stretches through the filter and voice focus the player uses now (no gate), to place the gate. */
async function processedNow(t: Take): Promise<Processed | undefined> {
  const q = makeClip(t.quiet, t.sampleRate, true)
  const s = makeClip(t.speech, t.sampleRate, true)
  try {
    const v = variantNow(false)
    const [pq, ps] = await Promise.all([renderVariant(q, v), renderVariant(s, v)])
    return { quiet: pq.getChannelData(0), speech: ps.getChannelData(0) }
  } catch {
    return undefined
  } finally {
    forgetClip(q.id)
    forgetClip(s.id)
  }
}

/** Three soft tones through the speakers. If the mic hears them, it hears the speakers. */
function playProbe(ctx: AudioContext) {
  const t0 = ctx.currentTime + 0.02
  const master = ctx.createGain()
  master.gain.value = 0.16
  master.connect(ctx.destination)
  for (const [a, b] of PROBE_PULSES) {
    for (const hz of [900, 1500]) {
      const osc = ctx.createOscillator()
      const env = ctx.createGain()
      osc.frequency.value = hz
      env.gain.setValueAtTime(0.0001, t0 + a)
      env.gain.exponentialRampToValueAtTime(0.5, t0 + a + 0.02)
      env.gain.setValueAtTime(0.5, t0 + b - 0.03)
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + b)
      osc.connect(env)
      env.connect(master)
      osc.start(t0 + a)
      osc.stop(t0 + b + 0.02)
    }
  }
  window.setTimeout(() => master.disconnect(), (PROBE_SECONDS + 0.5) * 1000)
}

function errorText(err: unknown): string {
  if (err instanceof LabError) return err.message
  return 'The check could not run. Another app may be using the microphone.'
}

/** Call from a click: it creates the audio context before its first await. */
export async function startDoctor(): Promise<void> {
  stopSample()
  cancelRecording()
  const token = ++run
  const ctx = prepareLabContext()
  patch({ phase: 'opening', remaining: QUIET_SECONDS, level: -120, diagnosis: null, changes: [], done: false, error: '' })
  holdBack(true)
  let probed = false
  try {
    const clip = await recordClip({
      ms: TOTAL_SECONDS * 1000,
      keepSilent: true,
      transient: true,
      onLevel: (db) => {
        if (token === run) patch({ level: db })
      },
      onSeconds: (sec) => {
        if (token !== run) return
        if (sec >= QUIET_SECONDS + SPEECH_SECONDS) {
          if (!probed) {
            probed = true
            playProbe(ctx)
          }
          patch({ phase: 'probe', remaining: Math.max(0, Math.ceil(TOTAL_SECONDS - sec)) })
        } else if (sec >= QUIET_SECONDS) patch({ phase: 'speech', remaining: Math.ceil(QUIET_SECONDS + SPEECH_SECONDS - sec) })
        else patch({ phase: 'quiet', remaining: Math.max(1, Math.ceil(QUIET_SECONDS - sec)) })
      },
    })
    if (token !== run) return
    holdBack(false)
    patch({ phase: 'analyzing' })
    const sr = clip.sampleRate
    const cut = (from: number, to: number) => clip.raw.slice(Math.round(from * sr), Math.round(to * sr))
    take = {
      sampleRate: sr,
      quiet: cut(0.2, QUIET_SECONDS),
      speech: cut(QUIET_SECONDS + 0.3, QUIET_SECONDS + SPEECH_SECONDS),
      probe: cut(QUIET_SECONDS + SPEECH_SECONDS, TOTAL_SECONDS),
      track: clip.track ?? { label: '', muted: false, sampleRate: 0 },
      devices: await listDevices(),
    }
    const processed = await processedNow(take)
    if (token !== run) return
    patch({ phase: 'result', diagnosis: diagnose(context(take), recording(take), processed), remaining: 0 })
  } catch (err) {
    if (token !== run) return
    holdBack(false)
    patch({ phase: 'error', error: errorText(err) })
  }
}

/**
 * Applies every one-tap fix, then places the gate and the mic volume for this room and plays the best few
 * seconds of the speech back through what is set now. A fix that changes the mic starts a new check instead.
 */
export async function fixAndListen(): Promise<void> {
  const t = take
  const d = doctorStore.get().diagnosis
  if (!t || !d) return
  stopSample()
  const token = run
  const ctx = prepareLabContext()
  void ctx
  patch({ phase: 'working' })
  const before = view(settingsStore.get())
  const fix = combineFixes(d.issues)
  if (fix) {
    updateSettings(fix.patch as Partial<Settings>)
    if (fix.rerun) {
      await startDoctor()
      return
    }
  }
  const processed = await processedNow(t)
  if (token !== run) return
  const next = diagnose(context(t), recording(t), processed)
  const s = settingsStore.get()
  const settle: Partial<Settings> = {}
  if (fix?.patch.micGainDb === undefined && Math.abs(next.plan.gainDb - s.micGainDb) >= 0.5) settle.micGainDb = next.plan.gainDb
  if (s.transmitMode === 'voice' && next.plan.gateOk) settle.threshold = next.plan.threshold
  if (Object.keys(settle).length) updateSettings(settle)
  const changes = describeChanges(before, view(settingsStore.get()), t.devices)
  // What is still wrong after the fixes (advice only, or something the sample will show).
  patch({ phase: 'result', diagnosis: { ...next, issues: next.issues }, changes, done: true })
  await playSample()
}

/** The best few seconds of speech, through the noise filter, voice focus, gate and mic volume in use now. */
export async function playSample(): Promise<void> {
  const t = take
  const d = doctorStore.get().diagnosis
  if (!t || !d) return
  stopSample()
  const ctx = prepareLabContext()
  const sr = t.sampleRate
  const from = Math.round(d.sampleStart * sr)
  const piece = makeClip(t.speech.slice(from, from + Math.round(SAMPLE_SECONDS * sr)), sr, true)
  try {
    const s = settingsStore.get()
    const buffer = await renderVariant(piece, variantNow(s.transmitMode === 'voice'))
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

/** Leaving the step: stop everything, give the call its mic back, forget the take. */
export function cancelDoctor() {
  run += 1
  cancelRecording()
  stopSample()
  holdBack(false)
  take = null
  doctorStore.set(initial)
}
