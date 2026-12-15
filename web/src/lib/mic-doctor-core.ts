// Mic doctor: the pure part. The doctor listens for about 10 seconds (silence, then speech, then a short probe
// through the speakers), is handed those samples, and says what is wrong in one plain sentence each, with the
// one-tap fix when the app can do it. It also works out the gate and mic volume that fit this room.
// No imports on purpose: it runs under plain node for the unit tests (web/tests).

export type IssueKind = 'muted' | 'no-signal' | 'bluetooth' | 'clipping' | 'echo' | 'quiet' | 'noise' | 'loud-room'

/** Most urgent first. Muted and no-signal hide the rest: nothing else can be judged without a signal. */
export const ISSUE_PRIORITY: readonly IssueKind[] = ['muted', 'no-signal', 'bluetooth', 'clipping', 'echo', 'quiet', 'noise', 'loud-room']

export const QUIET_SECONDS = 3
export const SPEECH_SECONDS = 5
export const PROBE_SECONDS = 2
/** The probe: three short tones with gaps, played through the speakers. [start, end] in seconds from the probe start. */
export const PROBE_PULSES: ReadonlyArray<readonly [number, number]> = [
  [0.2, 0.5],
  [0.8, 1.1],
  [1.4, 1.7],
]

export const MIC_GAIN_MAX = 24
export const AUTO_LEVEL_TARGET_DB = -18
export const MIN_MARGIN_DB = 6

export interface Recording {
  sampleRate: number
  /** The first seconds: the user is quiet. */
  quiet: Float32Array
  /** The next seconds: the user speaks. */
  speech: Float32Array
  /** The speakers played PROBE_PULSES during this stretch; null when the probe was skipped. */
  probe: Float32Array | null
}

/** The same two stretches after the current noise filter and voice focus (no gate), to place the gate. */
export interface Processed {
  quiet: Float32Array
  speech: Float32Array
}

export interface Device {
  id: string
  label: string
}

export type Suppression = 'off' | 'browser' | 'rnnoise' | 'gtcrn'
export type TransmitMode = 'voice' | 'ptt' | 'open'

export interface DoctorContext {
  micGainDb: number
  micAuto: boolean
  echoCancellation: boolean
  suppression: Suppression
  transmitMode: TransmitMode
  micId: string
  /** The browser reports the track as muted (usually the OS or a hardware switch). */
  trackMuted: boolean
  trackLabel: string
  /** Capture sample rate the browser reports, 0 when unknown. */
  captureRate: number
  /** Audio inputs the browser lists. */
  devices: Device[]
}

export interface SettingsPatch {
  micId?: string
  micAuto?: boolean
  micGainDb?: number
  suppression?: Suppression
  echoCancellation?: boolean
  transmitMode?: TransmitMode
  threshold?: number
}

export interface Fix {
  patch: SettingsPatch
  /** The recording no longer describes the new setup (another mic): listen again. */
  rerun: boolean
}

export interface IssueText {
  kind: IssueKind
  /** One plain sentence. */
  text: string
  /** Label of the one-tap fix; null when only the user can fix it (the sentence says how). */
  fixLabel: string | null
  fix: Fix | null
}

export interface Plan {
  /** Gate threshold in dB that fits this room (the gate closes 4 dB lower). */
  threshold: number
  marginDb: number
  /** False when the margin is under 6 dB: a gate cannot tell you from the room. */
  gateOk: boolean
  /** Mic volume that puts the voice at the auto-level target. */
  gainDb: number
}

export interface Levels {
  floorDb: number
  speechDb: number
  snrDb: number
  peak: number
}

export interface Diagnosis {
  issues: IssueText[]
  plan: Plan
  levels: Levels
  /** Where the best few seconds of speech start, in seconds into the speech stretch. */
  sampleStart: number
}

// ---- small numeric helpers ---------------------------------------------------------------------------

export function dbOf(x: number): number {
  return x > 1e-9 ? 20 * Math.log10(x) : -180
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return NaN
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))]
}

/** Pearson correlation of two series; NaN when either is flat. */
export function pearson(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length)
  if (n < 3) return NaN
  let sx = 0
  let sy = 0
  for (let i = 0; i < n; i++) {
    sx += x[i]
    sy += y[i]
  }
  const mx = sx / n
  const my = sy / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    const a = x[i] - mx
    const b = y[i] - my
    sxx += a * a
    syy += b * b
    sxy += a * b
  }
  if (sxx < 1e-12 || syy < 1e-12) return NaN
  return sxy / Math.sqrt(sxx * syy)
}

export interface Frames {
  frameMs: number
  peakDb: number[]
  rmsDb: number[]
  /** Samples at or beyond +-0.985 in each frame. */
  clipped: number[]
}

export function frames(samples: Float32Array, sampleRate: number, frameMs = 20): Frames {
  const size = Math.max(1, Math.round((sampleRate * frameMs) / 1000))
  const peakDb: number[] = []
  const rmsDb: number[] = []
  const clipped: number[] = []
  for (let at = 0; at + size <= samples.length; at += size) {
    let peak = 0
    let sq = 0
    let clip = 0
    for (let i = at; i < at + size; i++) {
      const v = Math.abs(samples[i])
      if (v > peak) peak = v
      if (v >= 0.985) clip++
      sq += v * v
    }
    peakDb.push(dbOf(peak))
    rmsDb.push(dbOf(Math.sqrt(sq / size)))
    clipped.push(clip)
  }
  return { frameMs, peakDb, rmsDb, clipped }
}

export function peakOf(samples: Float32Array): number {
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i])
    if (v > peak) peak = v
  }
  return peak
}

/** Power at one frequency (Goertzel). */
function tonePower(samples: Float32Array, from: number, length: number, hz: number, sampleRate: number): number {
  const w = (2 * Math.PI * hz) / sampleRate
  const coeff = 2 * Math.cos(w)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < length; i++) {
    // Hann window, so a loud low note does not leak into the high bands.
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1))
    const s0 = samples[from + i] * win + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  return (s1 * s1 + s2 * s2 - coeff * s1 * s2) / (length * length)
}

const grid = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)
// Dense enough that a voice's harmonics (spaced 100 to 250 Hz) always land inside the Hann window's main lobe.
const MID_BAND = grid(300, 3000, 60)
const HIGH_BAND = grid(4800, 7200, 120)

/**
 * How much of the speech lives above 4.5 kHz compared with the middle, in dB (normally about -10 to -25).
 * A headset in call mode sends 8 or 16 kHz audio: nearly nothing up there (below -40). NaN when there was no
 * speech to look at or the capture rate is too low to have those bands.
 */
export function highBandDb(samples: Float32Array, sampleRate: number, active: boolean[], frameMs = 20): number {
  if (sampleRate < 16000) return NaN
  const size = 1024
  const step = Math.round((sampleRate * frameMs) / 1000)
  let mid = 0
  let high = 0
  let used = 0
  for (let f = 0; f < active.length; f += 8) {
    // Several frames make one analysis window; use it when most of them carry speech.
    let on = 0
    for (let k = 0; k < 8 && f + k < active.length; k++) if (active[f + k]) on++
    const at = f * step
    if (on < 5 || at + size > samples.length) continue
    for (const hz of MID_BAND) mid += tonePower(samples, at, size, hz, sampleRate)
    for (const hz of HIGH_BAND) high += tonePower(samples, at, size, hz, sampleRate)
    used++
  }
  if (used < 4 || mid <= 0) return NaN
  return 10 * Math.log10(Math.max(high / HIGH_BAND.length, 1e-30) / (mid / MID_BAND.length))
}

export interface EchoScore {
  corr: number
  lagMs: number
  /** How much louder the mic is while the probe plays than between the tones, dB. */
  riseDb: number
}

/**
 * Does the mic follow the probe? The probe is three tones with gaps; the mic may hear them 0 to 400 ms late
 * (speaker to room to mic plus the audio buffers). Compares the mic's loudness with the on/off pattern.
 */
export function probeScore(probe: Float32Array, sampleRate: number, pulses: ReadonlyArray<readonly [number, number]> = PROBE_PULSES): EchoScore | null {
  const fr = frames(probe, sampleRate, 20)
  const n = fr.rmsDb.length
  if (n < 80) return null
  const frameS = fr.frameMs / 1000
  let best: EchoScore | null = null
  for (let lagFrames = 0; lagFrames <= 20; lagFrames++) {
    const template: number[] = []
    const mic: number[] = []
    for (let i = 0; i < n - lagFrames; i++) {
      const t = i * frameS
      template.push(pulses.some(([a, b]) => t >= a && t < b) ? 1 : 0)
      mic.push(Math.max(-90, fr.rmsDb[i + lagFrames]))
    }
    const corr = pearson(template, mic)
    if (Number.isNaN(corr)) continue
    const on: number[] = []
    const off: number[] = []
    for (let i = 0; i < template.length; i++) (template[i] ? on : off).push(mic[i])
    if (!on.length || !off.length) continue
    const riseDb = on.reduce((a, b) => a + b, 0) / on.length - off.reduce((a, b) => a + b, 0) / off.length
    if (!best || corr > best.corr) best = { corr, lagMs: lagFrames * fr.frameMs, riseDb }
  }
  return best
}

// ---- the gate and the mic volume that fit this room ---------------------------------------------------------

export interface ThresholdSuggestion {
  threshold: number
  marginDb: number
  ok: boolean
}

/**
 * Threshold about 40% of the way from the room's loud end (p95) to your voice (p50), never less than 6 dB above
 * the room. When the margin is under 6 dB the gate cannot separate you from the room and `ok` is false.
 */
export function suggestThreshold(silence: { p95: number }, voice: { p50: number }): ThresholdSuggestion {
  const margin = voice.p50 - silence.p95
  let threshold = silence.p95 + Math.max(MIN_MARGIN_DB, 0.4 * margin)
  const ok = margin >= MIN_MARGIN_DB
  if (!ok) threshold = Math.min(threshold, voice.p50 - 1)
  threshold = Math.min(-10, Math.max(-80, threshold))
  return { threshold: Math.round(threshold * 10) / 10, marginDb: Math.round(margin * 10) / 10, ok }
}

/** Mic volume that puts a voice at the auto-level target. Never attenuates, never above +24 dB. */
export function suggestGainDb(voiceDb: number): number {
  return Math.round(Math.min(MIC_GAIN_MAX, Math.max(0, AUTO_LEVEL_TARGET_DB - voiceDb)) * 2) / 2
}

// ---- what to say and what to do --------------------------------------------------------------------

const LOOPBACK = /stereo mix|loopback|monitor of|what u hear|what you hear|cable output|blackhole|soundflower|voicemeeter|virtual/i
const HEADSET = /hands-?free|headset|bluetooth|airpods|buds|\bhfp\b|wh-1000|wf-1000|bose|jabra|beats|pods/i

export const looksLikeLoopback = (label: string) => LOOPBACK.test(label)
export const looksLikeHeadset = (label: string) => HEADSET.test(label)

function otherDevice(ctx: DoctorContext, skip?: (label: string) => boolean): Device | undefined {
  return ctx.devices.find(
    (d) => d.id !== 'default' && d.id !== 'communications' && d.id !== ctx.micId && !LOOPBACK.test(d.label) && !(skip && skip(d.label)),
  )
}

const strongerSuppression = (s: Suppression): Suppression | null => (s === 'off' || s === 'browser' ? 'rnnoise' : s === 'rnnoise' ? 'gtcrn' : null)

/** The words and the fix for one issue. One sentence, no jargon. */
export function describe(kind: IssueKind, ctx: DoctorContext, plan: Plan): IssueText {
  switch (kind) {
    case 'muted': {
      const other = otherDevice(ctx)
      return {
        kind,
        text: 'The mic is muted by your system or a switch on it, so nothing comes in.',
        fixLabel: other ? `Try ${other.label || 'another mic'}` : null,
        fix: other ? { patch: { micId: other.id }, rerun: true } : null,
      }
    }
    case 'no-signal': {
      const other = otherDevice(ctx)
      return {
        kind,
        text: LOOPBACK.test(ctx.trackLabel) ? 'This input records the computer, not your voice.' : 'Almost nothing came in while you spoke, so this may be the wrong mic.',
        fixLabel: other ? `Try ${other.label || 'another mic'}` : ctx.micId ? 'Use the default mic' : null,
        fix: other ? { patch: { micId: other.id }, rerun: true } : ctx.micId ? { patch: { micId: '' }, rerun: true } : null,
      }
    }
    case 'bluetooth': {
      const other = otherDevice(ctx, looksLikeHeadset)
      return {
        kind,
        text: 'Your headset is in low-quality call mode, which makes your voice thin.',
        fixLabel: other ? `Use ${other.label || 'another mic'}` : null,
        fix: other ? { patch: { micId: other.id }, rerun: true } : null,
      }
    }
    case 'clipping': {
      if (ctx.micGainDb > 0.5 || ctx.micAuto) {
        return {
          kind,
          text: 'Your voice is too loud and cracks.',
          fixLabel: 'Lower the mic volume',
          fix: { patch: { micAuto: false, micGainDb: Math.max(0, Math.round((ctx.micGainDb - 6) * 2) / 2) }, rerun: false },
        }
      }
      return { kind, text: 'Your voice is too loud and cracks. Lower the microphone volume in your system sound settings.', fixLabel: null, fix: null }
    }
    case 'echo':
      return ctx.echoCancellation
        ? { kind, text: 'Your mic hears your speakers, so teammates may hear themselves. Headphones fix it.', fixLabel: null, fix: null }
        : { kind, text: 'Your mic hears your speakers, so teammates may hear themselves.', fixLabel: 'Turn on echo cancellation', fix: { patch: { echoCancellation: true }, rerun: false } }
    case 'quiet':
      if (ctx.micAuto && ctx.micGainDb >= MIC_GAIN_MAX - 0.5) {
        return { kind, text: 'Your mic is too quiet. Raise the microphone volume in your system sound settings or move it closer.', fixLabel: null, fix: null }
      }
      return {
        kind,
        text: 'Your mic is too quiet, so teammates struggle to hear you.',
        fixLabel: 'Raise the mic volume',
        fix: { patch: { micAuto: true, micGainDb: plan.gainDb }, rerun: false },
      }
    case 'noise': {
      const stronger = strongerSuppression(ctx.suppression)
      return stronger
        ? {
            kind,
            text: 'A steady noise, like a fan, is behind your voice.',
            fixLabel: stronger === 'gtcrn' ? 'Use the strongest noise filter' : 'Turn on the noise filter',
            fix: { patch: { suppression: stronger }, rerun: false },
          }
        : { kind, text: 'A steady noise, like a fan, is behind your voice. Move the mic away from it.', fixLabel: null, fix: null }
    }
    case 'loud-room':
      return plan.gateOk
        ? {
            kind,
            text: 'The room is loud, so the mic could open for the people around you.',
            fixLabel: 'Set the gate for this room',
            fix: { patch: { transmitMode: 'voice', threshold: plan.threshold }, rerun: false },
          }
        : {
            kind,
            text: 'The people around you are nearly as loud as you, so a gate cannot tell you apart.',
            fixLabel: 'Use push to talk',
            fix: { patch: { transmitMode: 'ptt' }, rerun: false },
          }
  }
}

/** Every one-tap fix of these issues as one change. The most urgent issue wins when two touch the same setting. */
export function combineFixes(issues: IssueText[]): Fix | null {
  const patch: SettingsPatch = {}
  let rerun = false
  let any = false
  for (const issue of issues) {
    if (!issue.fix) continue
    any = true
    for (const [key, value] of Object.entries(issue.fix.patch)) if (!(key in patch)) (patch as Record<string, unknown>)[key] = value
    rerun ||= issue.fix.rerun
  }
  return any ? { patch, rerun } : null
}

// ---- the diagnosis -----------------------------------------------------------------------------------

/** Speech frames: the loud part of the speech stretch, relative to the loudest part and to the room. */
function activeFrames(rmsDb: number[], floorHigh: number): boolean[] {
  const top = percentile(rmsDb, 0.95)
  const limit = Math.max(top - 20, floorHigh + 6)
  return rmsDb.map((v) => v >= limit)
}

export function diagnose(ctx: DoctorContext, rec: Recording, processed?: Processed): Diagnosis {
  const q = frames(rec.quiet, rec.sampleRate)
  const s = frames(rec.speech, rec.sampleRate)
  const qPeak = peakOf(rec.quiet)
  const sPeak = peakOf(rec.speech)
  const peak = Math.max(qPeak, sPeak)

  const floor = percentile(q.rmsDb, 0.5)
  const floorLow = percentile(q.rmsDb, 0.1)
  const floorHigh = percentile(q.rmsDb, 0.9)
  const spread = floorHigh - floorLow
  const active = activeFrames(s.rmsDb, floorHigh)
  const activeRms = s.rmsDb.filter((_, i) => active[i])
  const speechLevel = percentile(activeRms, 0.5)
  const speechLoud = percentile(activeRms, 0.8)
  const rose = activeRms.length >= 5 && percentile(s.rmsDb, 0.95) - floor >= 10

  // The gate and the volume that fit: measured after the current filter when we have it.
  const pq = processed ? frames(processed.quiet, rec.sampleRate) : q
  const ps = processed ? frames(processed.speech, rec.sampleRate) : s
  const pActive = processed ? activeFrames(ps.rmsDb, percentile(pq.rmsDb, 0.9)) : active
  const voicePeaks = ps.peakDb.filter((_, i) => pActive[i])
  const suggestion = suggestThreshold({ p95: percentile(pq.peakDb, 0.95) }, { p50: percentile(voicePeaks, 0.5) })
  const rawVoice = speechLevel
  const plan: Plan = {
    threshold: suggestion.threshold,
    marginDb: suggestion.marginDb,
    gateOk: suggestion.ok,
    gainDb: Number.isFinite(rawVoice) ? suggestGainDb(rawVoice) : 0,
  }
  const levels: Levels = { floorDb: floor, speechDb: speechLevel, snrDb: speechLevel - floor, peak }

  // Best few seconds of speech to play back later.
  let sampleStart = 0
  {
    const win = Math.round(3000 / s.frameMs)
    let best = -Infinity
    for (let at = 0; at + win <= s.rmsDb.length; at += 5) {
      let sum = 0
      for (let i = at; i < at + win; i++) if (active[i]) sum += s.rmsDb[i]
      if (sum > best) {
        best = sum
        sampleStart = (at * s.frameMs) / 1000
      }
    }
  }

  const found = new Set<IssueKind>()
  const digitalSilence = peak < 2e-5 || (ctx.trackMuted && peak < 5e-4)
  if (digitalSilence) found.add('muted')
  else if (peak < 0.002 || !rose || LOOPBACK.test(ctx.trackLabel)) found.add('no-signal')

  if (!found.size) {
    const high = highBandDb(rec.speech, rec.sampleRate, active)
    const narrowRate = ctx.captureRate > 0 && ctx.captureRate <= 16000
    if (HEADSET.test(ctx.trackLabel) && (narrowRate || high < -40)) found.add('bluetooth')

    const rawClip = s.clipped.reduce((a, b) => a + b, 0) >= 5
    if (rawClip || (ctx.micGainDb > 0.5 && !ctx.micAuto && sPeak * Math.pow(10, ctx.micGainDb / 20) >= 1.3)) found.add('clipping')

    if (rec.probe) {
      const echo = probeScore(rec.probe, rec.sampleRate)
      if (echo && echo.corr >= 0.6 && echo.riseDb >= 8) found.add('echo')
    }

    const sent = speechLoud + (ctx.micAuto ? Math.min(MIC_GAIN_MAX, Math.max(0, AUTO_LEVEL_TARGET_DB - speechLevel)) : ctx.micGainDb)
    if (!found.has('clipping') && sent < -34) found.add('quiet')

    const snr = speechLevel - floor
    if (floor >= -52 && spread <= 5 && snr < 35) found.add('noise')
    else if (ctx.transmitMode !== 'ptt' && (floorHigh >= -40 || (spread > 5 && floor >= -52) || !suggestion.ok)) found.add('loud-room')
  }

  const issues = ISSUE_PRIORITY.filter((k) => found.has(k)).map((k) => describe(k, ctx, plan))
  return { issues, plan, levels, sampleStart }
}

// ---- what changed ----------------------------------------------------------------------------------

const SUPPRESSION_NAME: Record<Suppression, string> = { off: 'off', browser: 'browser filter', rnnoise: 'AI filter', gtcrn: 'strongest filter' }
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(n % 1 ? 1 : 0)} dB`

export interface SettingsView {
  micId: string
  micGainDb: number
  micAuto: boolean
  suppression: Suppression
  echoCancellation: boolean
  transmitMode: TransmitMode
  threshold: number
}

/** The changes the doctor made, as short lines for the player to read. */
export function describeChanges(before: SettingsView, after: SettingsView, devices: Device[] = []): string[] {
  const out: string[] = []
  if (before.micId !== after.micId) out.push(`Mic: ${devices.find((d) => d.id === after.micId)?.label || 'system default'}`)
  if (before.micAuto !== after.micAuto && after.micAuto) out.push('Auto level on')
  if (Math.abs(before.micGainDb - after.micGainDb) >= 0.5) out.push(`Mic volume ${signed(after.micGainDb)}`)
  if (before.suppression !== after.suppression) out.push(`Noise: ${SUPPRESSION_NAME[after.suppression]}`)
  if (before.echoCancellation !== after.echoCancellation && after.echoCancellation) out.push('Echo cancellation on')
  if (before.transmitMode !== after.transmitMode) out.push(after.transmitMode === 'ptt' ? 'Push to talk' : after.transmitMode === 'voice' ? 'Voice gate' : 'Open mic')
  if (after.transmitMode === 'voice' && Math.abs(before.threshold - after.threshold) >= 1) out.push(`Gate ${signed(after.threshold).replace(' dB', '')} dB`)
  return out
}
