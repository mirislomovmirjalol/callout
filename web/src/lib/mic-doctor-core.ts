// Mic check (the mic doctor): the pure part. The check listens for at most 5 seconds while the player talks like in a
// match ("Rush B, flash long"). A soft cue plays through the headphones at the very start: it says "go" and shows how
// much of the speakers leaks into the mic. From that one stretch it tells your voice from the gaps between your words,
// measures you, the room and the voices around you, says what is wrong in one plain sentence each, and works out every
// sound setting for this room. No imports on purpose: it runs under plain node for the unit tests (web/tests).

export type IssueKind = 'muted' | 'no-signal' | 'unheard' | 'bluetooth' | 'clipping' | 'echo' | 'quiet' | 'noise' | 'loud-room'

/** Most urgent first. Muted, no signal and "did not hear you" hide the rest: nothing else can be judged without a voice. */
export const ISSUE_PRIORITY: readonly IssueKind[] = ['muted', 'no-signal', 'unheard', 'bluetooth', 'clipping', 'echo', 'quiet', 'noise', 'loud-room']
const BLOCKING: ReadonlySet<IssueKind> = new Set(['muted', 'no-signal', 'unheard'])

/** The longest the check listens. */
export const TAKE_SECONDS = 5
/** It stops sooner once it has this much of your voice ... */
export const ENOUGH_SPEECH_SECONDS = 1.5
/** ... and this much clean room between your words (to hear the neighbours) ... */
export const ENOUGH_GAP_SECONDS = 0.7
/** ... but never before this. */
export const MIN_TAKE_SECONDS = 2.5
/** Analysis windows: the gate learns your level from 50 ms windows too. */
export const WINDOW_MS = 50

/** The cue: a soft upward sweep. As loud as a teammate's voice, never full scale (leakage is linear, so this is enough). */
export const CUE_SECONDS = 0.24
export const CUE_PEAK = 0.15
const CUE_FROM_HZ = 600
const CUE_TO_HZ = 1800
/** How late the mic may hear the cue: speaker, room, mic and the audio buffers. */
export const CUE_LAG_SECONDS = 0.5

export const MIC_GAIN_MAX = 24
export const AUTO_LEVEL_TARGET_DB = -18
export const MIN_MARGIN_DB = 6

/** "You" are the windows within this much of your loudest speech. */
const YOU_BAND_DB = 9
/** Windows this close to your speech are its tails and soft syllables, not the room (before, after). */
const GUARD_BEFORE = 1
const GUARD_AFTER = 3
/** Pauses inside a phrase ("rush B, ... flash long") up to this many windows are still the phrase. */
const BRIDGE = 4
/** Voices in the gaps fill them: their quiet and loud moments stay within this of each other. Your own softer phrases
 *  come and go between silences, so they spread much wider. */
const FILLED_SPREAD_DB = 22
/** A steady noise (a fan) hardly moves. */
const STEADY_SPREAD_DB = 6
/** Voices in the gaps that are at most this far under you open a mic, so they count as neighbours. */
export const NEIGHBOUR_RANGE_DB = 25
/** Neighbours this close to you need the strongest filter as well. */
export const STRONG_FILTER_RANGE_DB = 18
/** Neighbours this close to you: no gate can tell you apart. */
export const NEAR_EQUAL_DB = 8
/** Only my voice opens for sound at most 14 dB under you (public/worklets/gate.js). The loud end of the room (p95 of
 *  the gaps, after the filter) should stay well under that: one 50 ms peak above it holds the mic open for 200 ms or
 *  more. With this much room the neighbours stay out ... */
const ONLY_ME_DB = 14
const ONLY_ME_SURE_DB = 5
/** ... and with less than this they open it often (push to talk is better). */
const ONLY_ME_HEADROOM_DB = 3
/** Speaker sound in the mic, dB re what was played: from here on Only my voice keeps it out ... */
export const LEAK_NOTICE_DB = -45
/** ... and from here on teammates would hear themselves. */
export const LEAK_ECHO_DB = -35

export interface Recording {
  sampleRate: number
  /** The raw mic, at most 5 s: the cue at the start, then the player talking like in a match. */
  take: Float32Array
  /** Sample of the take at which the cue started playing (the mic hears it a little later); null when it did not play. */
  cueAt: number | null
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
  highpass: boolean
  onlyMe: boolean
  threshold: number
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
  onlyMe?: boolean
  highpass?: boolean
}

export interface Fix {
  patch: SettingsPatch
  /** The recording no longer describes the new setup (another mic): listen again. */
  rerun: boolean
}

export interface IssueText {
  kind: IssueKind
  /** One plain sentence (an English key for t()). */
  text: string
  /** Label of the one-tap fix (a key, may hold {name}); null when only the user can fix it (the sentence says how). */
  fixLabel: string | null
  /** The device name for {name} in the label; empty means "another mic". */
  fixName?: string
  fix: Fix | null
}

export interface Plan {
  /** Gate threshold in dB that fits this room (the gate closes 4 dB lower). */
  threshold: number
  marginDb: number
  /** False when no gate can tell you from the room (too little margin, or neighbours nearly as loud as you). */
  gateOk: boolean
  /** Mic volume that puts the voice at the auto-level target. */
  gainDb: number
  /** Your level as the gate will learn it (detector, after the filter, p80 of your syllables): the gate starts from it. */
  youDb: number
  /** How far the loud end of the room (p95, after the filter) stays under the level at which Only my voice opens. */
  headroomDb: number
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
  reading: Reading
  /** Where the best few seconds of speech start, in seconds into the take. */
  sampleStart: number
}

// ---- small numeric helpers ---------------------------------------------------------------------------

export function dbOf(x: number): number {
  return x > 1e-9 ? 20 * Math.log10(x) : -180
}

const powDb = (p: number) => (p > 1e-18 ? 10 * Math.log10(p) : -180)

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

export function peakOf(samples: Float32Array): number {
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i])
    if (v > peak) peak = v
  }
  return peak
}

/** Direct-form-I biquad (RBJ cookbook), the very filters the gate worklet uses. */
interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
  x1: number
  x2: number
  y1: number
  y2: number
}

function biquad(type: 'hp' | 'lp', fc: number, sampleRate: number, q = Math.SQRT1_2): Biquad {
  const w = (2 * Math.PI * fc) / sampleRate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  const b0 = type === 'hp' ? (1 + cos) / 2 : (1 - cos) / 2
  const b1 = type === 'hp' ? -(1 + cos) : 1 - cos
  const a0 = 1 + alpha
  return { b0: b0 / a0, b1: b1 / a0, b2: b0 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 }
}

function step(f: Biquad, x: number): number {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2
  f.x2 = f.x1
  f.x1 = x
  f.y2 = f.y1
  f.y1 = y
  return y
}

// ---- the windows: the gate's own level detector, plus a few plain levels --------------------------------

/**
 * Cuts the mic into 50 ms windows and measures each the way the voice gate (public/worklets/gate.js) hears it:
 *   det   the gate detector's level: the peak of a fast power envelope (2 ms up, 15 ms down) on a 300 Hz - 3 kHz copy,
 *         exactly the value the gate compares with its threshold and learns your level from
 *   vb    the mean power on that voice band (dB): how much voice-like sound the window holds
 *   rms   the full-band level (the mic volume and auto level work on it)
 *   low   the level under 120 Hz (rumble)
 *   peak  the highest sample, and `clip` how many samples reached +-0.985
 * Fed chunk by chunk while recording (the early stop), or with the whole take.
 */
export class Meter {
  readonly sampleRate: number
  readonly size: number
  readonly det: number[] = []
  readonly vb: number[] = []
  readonly rms: number[] = []
  readonly low: number[] = []
  readonly peak: number[] = []
  readonly clip: number[] = []
  private readonly hp: Biquad
  private readonly lp: Biquad
  private readonly lo: Biquad
  private readonly attack: number
  private readonly release: number
  private env = 0
  private n = 0
  private wDet = 0
  private wVb = 0
  private wSq = 0
  private wLow = 0
  private wPeak = 0
  private wClip = 0

  constructor(sampleRate: number, windowMs = WINDOW_MS) {
    this.sampleRate = sampleRate
    this.size = Math.max(1, Math.round((sampleRate * windowMs) / 1000))
    this.hp = biquad('hp', 300, sampleRate)
    this.lp = biquad('lp', 3000, sampleRate)
    this.lo = biquad('lp', 120, sampleRate)
    this.attack = 1 - Math.exp(-1 / (sampleRate * 0.002))
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.015))
  }

  push(samples: Float32Array) {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i]
      const band = step(this.lp, step(this.hp, x))
      const sq = band * band
      this.env += (sq - this.env) * (sq > this.env ? this.attack : this.release)
      if (this.env > this.wDet) this.wDet = this.env
      this.wVb += sq
      this.wSq += x * x
      const l = step(this.lo, x)
      this.wLow += l * l
      const a = Math.abs(x)
      if (a > this.wPeak) this.wPeak = a
      if (a >= 0.985) this.wClip++
      if (++this.n === this.size) this.close()
    }
  }

  private close() {
    const n = this.n
    this.det.push(powDb(this.wDet))
    this.vb.push(powDb(this.wVb / n))
    this.rms.push(powDb(this.wSq / n))
    this.low.push(powDb(this.wLow / n))
    this.peak.push(dbOf(this.wPeak))
    this.clip.push(this.wClip)
    this.n = 0
    this.wDet = this.wVb = this.wSq = this.wLow = this.wPeak = this.wClip = 0
  }

  get windows(): number {
    return this.det.length
  }

  /** Seconds measured so far (whole windows). */
  get seconds(): number {
    return (this.det.length * this.size) / this.sampleRate
  }

  /** The gate detector's level of the last window, dBFS (the ring follows it). */
  get level(): number {
    return this.det.length ? this.det[this.det.length - 1] : -120
  }

  /**
   * Enough heard to stop early: at least 1.5 s of clearly you and 0.7 s of clean gaps, after 2.5 s. The cue's window
   * (with the longest echo delay) does not count as a gap yet: the leak is only measured afterwards.
   */
  enough(cueAt: number | null): boolean {
    if (this.seconds < MIN_TAKE_SECONDS) return false
    const sp = split(this, cueWindows(this, cueAt, CUE_LAG_SECONDS))
    return count(sp.phrases) * this.windowSeconds >= ENOUGH_SPEECH_SECONDS && count(sp.gaps) * this.windowSeconds >= ENOUGH_GAP_SECONDS
  }

  get windowSeconds(): number {
    return this.size / this.sampleRate
  }
}

export function measure(samples: Float32Array, sampleRate: number): Meter {
  const m = new Meter(sampleRate)
  m.push(samples)
  return m
}

const count = (mask: boolean[]) => mask.reduce((n, v) => n + (v ? 1 : 0), 0)
const pick = (values: number[], mask: boolean[]) => values.filter((_, i) => mask[i])

/** The windows a cue at `cueAt` (heard up to `lagS` late) can cover. */
function cueWindows(m: Meter, cueAt: number | null, lagS: number): boolean[] {
  const out = new Array<boolean>(m.windows).fill(false)
  if (cueAt === null) return out
  const from = Math.floor(cueAt / m.size)
  const to = Math.ceil((cueAt + (CUE_SECONDS + lagS) * m.sampleRate) / m.size)
  for (let i = Math.max(0, from); i < Math.min(m.windows, to); i++) out[i] = true
  return out
}

interface Split {
  you: boolean[]
  /** You plus the short pauses inside your phrases. */
  phrases: boolean[]
  gaps: boolean[]
  /** The loud end of the voice band (p95 of the windows). */
  top: number
  /** First guess of the room (p10 of the windows). */
  floor: number
}

/**
 * You and the gaps between your words. You: the windows within 9 dB of the loud end (and well over the room). Gaps:
 * the rest, minus a guard band around your speech (one window before, three after), so word tails, breaths between
 * syllables and your own soft syllables are not mistaken for the room.
 */
function split(m: Pick<Meter, 'vb' | 'det'>, skip: boolean[]): Split {
  const n = m.vb.length
  const valid = m.vb.map((_, i) => !skip[i] && m.det[i] > -110)
  const levels = pick(m.vb, valid)
  const top = percentile(levels, 0.95)
  const floor = percentile(levels, 0.1)
  const you = new Array<boolean>(n).fill(false)
  if (!levels.length) return { you, phrases: you.slice(), gaps: you.slice(), top, floor }
  const youMin = Math.max(top - YOU_BAND_DB, floor + 12)
  for (let i = 0; i < n; i++) you[i] = valid[i] && m.vb[i] >= youMin
  // A phrase: your windows, and the short pauses between them.
  const phrases = you.slice()
  let last = -1
  for (let i = 0; i < n; i++) {
    if (!you[i]) continue
    if (last >= 0 && i - last - 1 <= BRIDGE) for (let k = last + 1; k < i; k++) phrases[k] = true
    last = i
  }
  const near = phrases.slice()
  for (let i = 0; i < n; i++) {
    if (!phrases[i]) continue
    for (let k = Math.max(0, i - GUARD_BEFORE); k <= Math.min(n - 1, i + GUARD_AFTER); k++) near[k] = true
  }
  const gaps = valid.map((v, i) => v && !near[i])
  return { you, phrases, gaps, top, floor }
}

// ---- the cue and the leak --------------------------------------------------------------------------

/** The cue as played: a soft upward sweep with 30 ms ramps, at CUE_PEAK. Deterministic, so the analysis can rebuild it. */
export function cueWave(sampleRate: number): Float32Array {
  const n = Math.round(CUE_SECONDS * sampleRate)
  const out = new Float32Array(n)
  const ramp = 0.03 * sampleRate
  const k = Math.log(CUE_TO_HZ / CUE_FROM_HZ)
  let phase = 0
  for (let i = 0; i < n; i++) {
    const t = i / n
    phase += (2 * Math.PI * CUE_FROM_HZ * Math.exp(k * t)) / sampleRate
    const env = Math.min(1, i / ramp, (n - 1 - i) / ramp)
    out[i] = CUE_PEAK * Math.sin(phase) * (0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, env)))
  }
  return out
}

export interface Leak {
  /** Speaker sound in the mic, dB re what was played. */
  db: number
  /** The cue clearly stands out in the mic. */
  found: boolean
  /** How late the mic heard it, ms after it started playing. */
  lagMs: number
  /** Normalised correlation at that delay. */
  corr: number
}

/** Low-pass (two biquads at 3 kHz) and keep every `factor`th sample. */
function decimate(x: Float32Array, sampleRate: number, factor: number): Float32Array {
  if (factor <= 1) return x
  const a = biquad('lp', 3000, sampleRate)
  const b = biquad('lp', 3000, sampleRate)
  const out = new Float32Array(Math.floor(x.length / factor))
  for (let i = 0, j = 0; j < out.length; i++) {
    const y = step(b, step(a, x[i]))
    if (i % factor === 0) out[j++] = y
  }
  return out
}

/**
 * How much of the cue the mic heard: correlates the mic with the cue that was played (a matched filter, at about 8 kHz)
 * over every delay from 0 to 500 ms. The best delay gives the leak; it is "found" when that peak stands far above the
 * correlation at other delays. Null when the take is too short or no cue played.
 */
export function cueLeak(rec: Recording): Leak | null {
  const { take, sampleRate: sr, cueAt } = rec
  if (cueAt === null || cueAt < 0) return null
  const factor = Math.max(1, Math.round(sr / 8000))
  const cue = decimate(cueWave(sr), sr, factor)
  const lags = Math.floor((CUE_LAG_SECONDS * sr) / factor)
  const need = (cue.length + lags) * factor
  const lead = Math.min(cueAt, 64 * factor)
  if (cueAt + need > take.length) return null
  const mic = decimate(take.subarray(cueAt - lead, cueAt + need), sr, factor).subarray(lead / factor)
  let er = 0
  for (let i = 0; i < cue.length; i++) er += cue[i] * cue[i]
  if (er <= 0) return null
  let em = 0
  for (let i = 0; i < cue.length; i++) em += mic[i] * mic[i]
  const corr: number[] = []
  let best = 0
  let bestAbs = -1
  let bestRho = 0
  for (let lag = 0; lag <= lags; lag++) {
    if (lag > 0) {
      const out = mic[lag - 1]
      const inn = mic[lag + cue.length - 1]
      em += inn * inn - out * out
    }
    let c = 0
    for (let i = 0; i < cue.length; i++) c += mic[lag + i] * cue[i]
    const a = Math.abs(c)
    corr.push(a)
    if (a > bestAbs) {
      bestAbs = a
      best = lag
      bestRho = em > 0 ? c / Math.sqrt(er * em) : 0
    }
  }
  const median = percentile(corr, 0.5)
  const found = bestAbs > 0 && bestAbs >= 8 * median && Math.abs(bestRho) >= 0.15
  return { db: dbOf(bestAbs / er), found, lagMs: Math.round(((best * factor) / sr) * 1000), corr: Math.round(Math.abs(bestRho) * 100) / 100 }
}

// ---- what the check hears ----------------------------------------------------------------------------

export interface Reading {
  /** Seconds of your phrases, and of clean room between them. */
  speechSeconds: number
  gapSeconds: number
  /** You: median voice-band level, the gate detector's level it learns (p80), and the full-band median (mic volume). */
  youVb: number
  youDet: number
  youRms: number
  /** The room between your words: its steady floor (voice band, full band) and its loud end (voice band). */
  floorVb: number
  floorRms: number
  gapTopVb: number
  /** Share of the gaps with sound clearly over the floor. */
  activeShare: number
  /** The gaps' loud end over their floor, dB: small for a fan, medium for voices that fill the room, large for bursts. */
  spreadDb: number
  /** How far under you the voices in the gaps are, dB (NaN when nobody was heard). */
  neighboursDb: number
  /** Voices that fill the gaps, at most 25 dB under you and moving like speech. */
  neighbours: boolean
  /** Too few gaps to judge the room. */
  gapsShort: boolean
  /** Rumble: the level under 120 Hz in the gaps, dBFS. */
  rumbleDb: number
  /** Samples at the rail while you spoke. */
  clipped: number
  peak: number
  leak: Leak | null
  /** Per 50 ms window: you, gaps, and the cue's windows when the mic heard it. */
  you: boolean[]
  gaps: boolean[]
  skip: boolean[]
  meter: Meter
}

export function analyze(rec: Recording): Reading {
  const m = measure(rec.take, rec.sampleRate)
  const leak = cueLeak(rec)
  // The cue's own windows only matter when the mic heard it.
  const skip = leak?.found ? cueWindows(m, (rec.cueAt ?? 0) + Math.round((leak.lagMs / 1000) * rec.sampleRate), 0.15) : new Array<boolean>(m.windows).fill(false)
  const sp = split(m, skip)
  const ws = m.windowSeconds
  const youVb = percentile(pick(m.vb, sp.you), 0.5)
  const gapWindows = count(sp.gaps)
  const gapsShort = gapWindows < 6
  const roomMask = gapsShort ? m.vb.map((_, i) => !skip[i] && !sp.you[i]) : sp.gaps
  const gapVb = pick(m.vb, roomMask)
  const floorVb = gapVb.length ? percentile(gapVb, 0.1) : sp.floor
  const gapTopVb = gapVb.length ? percentile(gapVb, 0.9) : sp.floor
  // Sound in the gaps that is loud enough to matter: at most 25 dB under you.
  const active = Number.isFinite(youVb) ? gapVb.filter((v) => v >= youVb - NEIGHBOUR_RANGE_DB) : []
  const activeShare = gapVb.length ? active.length / gapVb.length : 0
  const neighboursDb = active.length >= 3 && Number.isFinite(youVb) ? percentile(active, 0.75) - youVb : NaN
  const spreadDb = gapTopVb - floorVb
  // Voices around you keep the gaps busy and filled. A fan is too steady, your own softer phrases too bursty.
  const neighbours =
    !gapsShort &&
    activeShare >= 0.35 &&
    spreadDb > STEADY_SPREAD_DB &&
    spreadDb <= FILLED_SPREAD_DB &&
    neighboursDb >= -NEIGHBOUR_RANGE_DB &&
    youVb + neighboursDb >= -75
  const clipped = pick(m.clip, m.vb.map((_, i) => !skip[i])).reduce((a, b) => a + b, 0)
  return {
    speechSeconds: count(sp.phrases) * ws,
    gapSeconds: gapWindows * ws,
    youVb,
    youDet: percentile(pick(m.det, sp.you), 0.8),
    youRms: percentile(pick(m.rms, sp.you), 0.5),
    floorVb,
    floorRms: percentile(pick(m.rms, roomMask), 0.1),
    gapTopVb,
    activeShare,
    spreadDb,
    neighboursDb,
    neighbours,
    gapsShort,
    rumbleDb: percentile(pick(m.low, roomMask), 0.5),
    clipped,
    peak: peakOf(rec.take),
    leak,
    you: sp.you,
    gaps: sp.gaps,
    skip,
    meter: m,
  }
}

/** Steady noise between your words (a fan, an air conditioner) that a noise filter should take out. */
function steadyNoise(r: Reading): { noisy: boolean; loud: boolean } {
  const snr = r.youVb - r.floorVb
  const noisy = !r.neighbours && Number.isFinite(snr) && snr < 35 && (r.floorVb >= -62 || r.floorRms >= -52)
  // The AI filter takes out steady noise well; only noise nearly as loud as you needs the strongest one.
  return { noisy, loud: noisy && snr < 10 }
}

// ---- the gate and the mic volume that fit this room ---------------------------------------------------------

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

const grid = (from: number, to: number, stepHz: number) => Array.from({ length: Math.floor((to - from) / stepHz) + 1 }, (_, i) => from + i * stepHz)
// Dense enough that a voice's harmonics (spaced 100 to 250 Hz) always land inside the Hann window's main lobe.
const MID_BAND = grid(300, 3000, 60)
const HIGH_BAND = grid(4800, 7200, 120)

/**
 * How much of the speech lives above 4.5 kHz compared with the middle, in dB (normally about -10 to -25).
 * A headset in call mode sends 8 or 16 kHz audio: nearly nothing up there (below -40). NaN when there was no
 * speech to look at or the capture rate is too low to have those bands. `active` marks the speech in `frameMs` frames.
 */
export function highBandDb(samples: Float32Array, sampleRate: number, active: boolean[], frameMs = 20): number {
  if (sampleRate < 16000) return NaN
  const size = 1024
  const hop = Math.round((sampleRate * frameMs) / 1000)
  const span = Math.max(1, Math.round(size / hop))
  let mid = 0
  let high = 0
  let used = 0
  for (let f = 0; f < active.length; f += span) {
    // Several frames make one analysis window; use it when most of them carry speech.
    let on = 0
    for (let k = 0; k < span && f + k < active.length; k++) if (active[f + k]) on++
    const at = f * hop
    if (on * 2 <= span || at + size > samples.length) continue
    for (const hz of MID_BAND) mid += tonePower(samples, at, size, hz, sampleRate)
    for (const hz of HIGH_BAND) high += tonePower(samples, at, size, hz, sampleRate)
    used++
  }
  if (used < 4 || mid <= 0) return NaN
  return 10 * Math.log10(Math.max(high / HIGH_BAND.length, 1e-30) / (mid / MID_BAND.length))
}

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

export const looksLikeHeadset = (label: string) => HEADSET.test(label)

function otherDevice(ctx: DoctorContext, skip?: (label: string) => boolean): Device | undefined {
  return ctx.devices.find(
    (d) => d.id !== 'default' && d.id !== 'communications' && d.id !== ctx.micId && !LOOPBACK.test(d.label) && !(skip && skip(d.label)),
  )
}

const strongerSuppression = (s: Suppression): Suppression | null => (s === 'off' || s === 'browser' ? 'rnnoise' : s === 'rnnoise' ? 'gtcrn' : null)

/** The words and the fix for one issue. One sentence, no jargon. Texts and labels are English keys for t(). */
export function describe(kind: IssueKind, ctx: DoctorContext, plan: Plan): IssueText {
  switch (kind) {
    case 'muted': {
      const other = otherDevice(ctx)
      return {
        kind,
        text: 'The mic is muted by your system or a switch on it, so nothing comes in.',
        fixLabel: other ? 'Try {name}' : null,
        fixName: other?.label ?? '',
        fix: other ? { patch: { micId: other.id }, rerun: true } : null,
      }
    }
    case 'no-signal': {
      const other = otherDevice(ctx)
      return {
        kind,
        text: LOOPBACK.test(ctx.trackLabel) ? 'This input records the computer, not your voice.' : 'Almost nothing came in while you spoke, so this may be the wrong mic.',
        fixLabel: other ? 'Try {name}' : ctx.micId ? 'Use the default mic' : null,
        fixName: other?.label ?? '',
        fix: other ? { patch: { micId: other.id }, rerun: true } : ctx.micId ? { patch: { micId: '' }, rerun: true } : null,
      }
    }
    case 'unheard':
      return { kind, text: "Didn't catch your voice. Talk like in a match while it listens.", fixLabel: null, fix: null }
    case 'bluetooth': {
      const other = otherDevice(ctx, looksLikeHeadset)
      return {
        kind,
        text: 'Your headset is in low-quality call mode, which makes your voice thin.',
        fixLabel: other ? 'Use {name}' : null,
        fixName: other?.label ?? '',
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
        ? { kind, text: 'Your mic hears your speakers or headphones, so teammates may hear themselves. Turn the volume down a little.', fixLabel: null, fix: null }
        : { kind, text: 'Your mic hears your speakers or headphones, so teammates may hear themselves.', fixLabel: 'Turn on echo cancellation', fix: { patch: { echoCancellation: true }, rerun: false } }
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
            fix: { patch: { transmitMode: 'voice', threshold: plan.threshold, onlyMe: true }, rerun: false },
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

/** 20 ms frames inside your speech windows (what highBandDb wants). */
function speechFrames(r: Reading, sampleRate: number): boolean[] {
  const m = r.meter
  const frame = Math.round(sampleRate * 0.02)
  const n = Math.floor((m.windows * m.size) / frame)
  return Array.from({ length: n }, (_, f) => r.you[Math.floor((f * frame + frame / 2) / m.size)] === true)
}

/**
 * What is wrong, and the gate and mic volume that fit. `processed` is the same take after the noise filter and voice
 * focus the check is about to use (no gate), lined up with the raw take: the gate listens there, so it is placed from
 * there. Without it the raw take is used.
 */
export function diagnose(ctx: DoctorContext, rec: Recording, processed?: Float32Array, reading: Reading = analyze(rec)): Diagnosis {
  const r = reading
  const m = r.meter
  const peak = r.peak

  // The gate: from the gate detector's own levels, after the filter when we have it.
  const pm = processed && processed.length >= rec.take.length * 0.9 ? measure(processed, rec.sampleRate) : m
  const len = Math.min(pm.windows, m.windows)
  const youMask = r.you.slice(0, len)
  const roomMask = (r.gapsShort ? m.vb.map((_, i) => !r.skip[i] && !r.you[i]) : r.gaps).slice(0, len)
  const voiceDet = percentile(pick(pm.det.slice(0, len), youMask), 0.5)
  const roomDets = pick(pm.det.slice(0, len), roomMask)
  const roomDet = percentile(roomDets, 0.95)
  // Would Only my voice keep the neighbours out? Its own rule, on the take after the filter: open for sound at most
  // 14 dB under your level (which it learns at about the p80 of your syllables, and is seeded with after the check).
  const youLearned = percentile(pick(pm.det.slice(0, len), youMask), 0.8)
  const headroomDb = youLearned - ONLY_ME_DB - (Number.isFinite(roomDet) ? roomDet : -80)
  const nearEqual = r.neighbours && (r.neighboursDb >= -NEAR_EQUAL_DB || headroomDb < ONLY_ME_HEADROOM_DB)
  const suggestion = suggestThreshold({ p95: Number.isFinite(roomDet) ? roomDet : -80 }, { p50: Number.isFinite(voiceDet) ? voiceDet : -40 })
  const plan: Plan = {
    threshold: suggestion.threshold,
    marginDb: suggestion.marginDb,
    gateOk: suggestion.ok && !nearEqual,
    gainDb: Number.isFinite(r.youRms) ? suggestGainDb(r.youRms) : 0,
    youDb: Math.round(youLearned * 10) / 10,
    headroomDb: Math.round(headroomDb * 10) / 10,
  }
  const levels: Levels = { floorDb: r.floorRms, speechDb: r.youRms, snrDb: r.youRms - r.floorRms, peak }

  // Best few seconds of speech to play back later.
  let sampleStart = 0
  {
    const win = Math.round(3 / m.windowSeconds)
    let best = -1
    for (let at = 0; at + win <= m.windows; at++) {
      let n = 0
      for (let i = at; i < at + win; i++) if (r.you[i]) n++
      if (n > best) {
        best = n
        sampleStart = at * m.windowSeconds
      }
    }
  }

  const found = new Set<IssueKind>()
  const digitalSilence = peak < 2e-5 || (ctx.trackMuted && peak < 5e-4)
  if (digitalSilence) found.add('muted')
  else if (peak < 0.002 || LOOPBACK.test(ctx.trackLabel)) found.add('no-signal')
  else if (r.speechSeconds < 0.4 || !Number.isFinite(r.youVb) || r.youVb - r.floorVb < 10) found.add('unheard')

  if (!found.size) {
    const high = highBandDb(rec.take, rec.sampleRate, speechFrames(r, rec.sampleRate))
    const narrowRate = ctx.captureRate > 0 && ctx.captureRate <= 16000
    if (HEADSET.test(ctx.trackLabel) && (narrowRate || high < -40)) found.add('bluetooth')

    const youPeak = percentile(pick(m.peak, r.you), 0.95)
    if (r.clipped >= 5 || (ctx.micGainDb > 0.5 && !ctx.micAuto && youPeak + ctx.micGainDb >= dbOf(1.3))) found.add('clipping')

    if (r.leak?.found && r.leak.db >= LEAK_ECHO_DB) found.add('echo')

    const loud = percentile(pick(m.rms, r.you), 0.8)
    const sent = loud + (ctx.micAuto ? Math.min(MIC_GAIN_MAX, Math.max(0, AUTO_LEVEL_TARGET_DB - r.youRms)) : ctx.micGainDb)
    if (!found.has('clipping') && sent < -34) found.add('quiet')

    if (steadyNoise(r).noisy) found.add('noise')
    else if (ctx.transmitMode !== 'ptt' && r.neighbours) found.add('loud-room')
  }

  const issues = ISSUE_PRIORITY.filter((k) => found.has(k)).map((k) => describe(k, ctx, plan))
  return { issues, plan, levels, reading: r, sampleStart }
}

// ---- the settings for this room ----------------------------------------------------------------------

export type RoomKind = 'quiet' | 'noisy' | 'loud'

export interface Choice {
  room: RoomKind
  suppression: Suppression
  onlyMe: boolean
  highpass: boolean
  echoCancellation: boolean
}

/**
 * The noise filter, Only my voice, voice focus and echo cancellation for what was heard. Decided before the gate,
 * because the gate is placed from the take after this filter.
 *   - The strongest filter (GTCRN, 12.6 ms more delay than the AI filter) only for neighbours within 18 dB of you or
 *     loud steady noise. Other noise gets the AI filter. A quiet room keeps what you use, but never the strongest.
 *   - Only my voice when it hears neighbours or your speakers in the mic, off in a quiet room (it costs quiet callouts).
 *   - Echo cancellation is only ever switched on: with it on the leak is measured after it, and a cue that did not
 *     play looks like headphones.
 */
export function decide(ctx: DoctorContext, r: Reading): Choice {
  const noise = steadyNoise(r)
  const leak = r.leak?.found ? r.leak.db : -Infinity
  const room: RoomKind = r.neighbours ? 'loud' : noise.noisy ? 'noisy' : 'quiet'
  let suppression: Suppression
  if ((r.neighbours && r.neighboursDb >= -STRONG_FILTER_RANGE_DB) || noise.loud) suppression = 'gtcrn'
  else if (r.neighbours || noise.noisy) suppression = 'rnnoise'
  else suppression = ctx.suppression === 'gtcrn' ? 'rnnoise' : ctx.suppression
  const rumble = r.rumbleDb >= -60 && r.rumbleDb - r.floorVb >= 6
  return {
    room,
    suppression,
    onlyMe: r.neighbours || leak >= LEAK_NOTICE_DB,
    highpass: rumble || ctx.highpass,
    echoCancellation: ctx.echoCancellation || leak >= LEAK_ECHO_DB,
  }
}

export interface Tuning {
  /** Nothing to go on (muted, no signal, did not hear you): nothing is changed. */
  ok: boolean
  room: RoomKind
  /** Every sound setting for this room. How you talk (voice, push to talk) and which mic are never changed here. */
  patch: Required<Omit<SettingsPatch, 'micId' | 'transmitMode'>>
  /** The one line for the player (an English key for t()). */
  line: string
  /** What the new settings cannot fix, most urgent first, worded for the settings after the change. */
  issues: IssueText[]
}

const LINES: Record<RoomKind, string> = {
  quiet: 'Tuned for a quiet room.',
  noisy: 'Tuned for a noisy room: the filter takes out the steady noise.',
  loud: "Tuned for a loud room: neighbours won't open your mic.",
}

/**
 * Every setting from one check, plus what is still wrong. The gate goes between the room and you; with Only my voice
 * on it stays at least 16 dB under your level, so the gate's own "14 dB under you" rule decides. Auto level is on and
 * starts at the volume that fits your voice (at 0 dB when the mic itself clips: Callout cannot undo that).
 */
export function tune(ctx: DoctorContext, d: Diagnosis): Tuning {
  const r = d.reading
  const c = decide(ctx, r)
  const blocked = d.issues.filter((i) => BLOCKING.has(i.kind))
  const rawClip = r.clipped >= 5
  // The gate sits between the room and you, but low enough that a softer callout (or the mic turned down after a
  // "too loud") still opens it: in a quiet room it never needs to be above -40. With Only my voice it stays 16 dB
  // under you, so the gate's own "14 dB under you" rule decides.
  const you = Number.isFinite(r.youDet) ? r.youDet : -30
  let threshold = d.plan.threshold
  if (c.onlyMe) threshold = Math.min(threshold, you - 16, -38)
  else threshold = Math.min(threshold, you - 10, -40)
  threshold = Math.round(Math.max(c.onlyMe ? -55 : -60, threshold))
  const patch: Tuning['patch'] = {
    suppression: c.suppression,
    onlyMe: c.onlyMe,
    highpass: c.highpass,
    echoCancellation: c.echoCancellation,
    threshold,
    micAuto: true,
    micGainDb: rawClip ? 0 : d.plan.gainDb,
  }
  if (blocked.length) {
    return { ok: false, room: c.room, patch: { ...patch, ...keep(ctx) }, line: blocked[0].text, issues: blocked }
  }
  const after: DoctorContext = { ...ctx, ...patch }
  const issues: IssueText[] = []
  for (const issue of d.issues) {
    switch (issue.kind) {
      case 'bluetooth':
        issues.push(describe('bluetooth', after, d.plan))
        break
      case 'clipping':
        // The mic itself clips: only its own volume helps. Clipping from our boost is gone with the new volume.
        if (rawClip) issues.push(describe('clipping', { ...after, micAuto: false, micGainDb: 0 }, d.plan))
        break
      case 'echo':
        if (ctx.echoCancellation) issues.push(describe('echo', after, d.plan))
        break
      case 'quiet':
        if (patch.micGainDb >= MIC_GAIN_MAX - 0.5) issues.push(describe('quiet', after, d.plan))
        break
      case 'noise':
        if (r.youVb - r.floorVb < 10) issues.push(describe('noise', after, d.plan))
        break
      case 'loud-room':
        if (!d.plan.gateOk && ctx.transmitMode === 'voice') issues.push(describe('loud-room', after, d.plan))
        break
    }
  }
  let line = LINES[c.room]
  if (c.room === 'loud' && (ctx.transmitMode !== 'voice' || !d.plan.gateOk || d.plan.headroomDb < ONLY_ME_SURE_DB)) {
    line = 'Tuned for a loud room: the filter keeps neighbours down.'
  }
  return { ok: true, room: c.room, patch, line, issues }
}

/** The settings as they are: what an empty change looks like. */
function keep(ctx: DoctorContext): Tuning['patch'] {
  return {
    suppression: ctx.suppression,
    onlyMe: ctx.onlyMe,
    highpass: ctx.highpass,
    echoCancellation: ctx.echoCancellation,
    threshold: ctx.threshold,
    micAuto: ctx.micAuto,
    micGainDb: ctx.micGainDb,
  }
}

// ---- what changed ----------------------------------------------------------------------------------

/** One short line about a change: an English key for t() and what fills it. */
export interface Line {
  text: string
  vars?: Record<string, string>
}

const SUPPRESSION_NAME: Record<Suppression, string> = { off: 'off', browser: 'browser filter', rnnoise: 'AI filter', gtcrn: 'strongest filter' }
const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(n % 1 ? 1 : 0)}`

export interface SettingsView {
  micId: string
  micGainDb: number
  micAuto: boolean
  suppression: Suppression
  echoCancellation: boolean
  transmitMode: TransmitMode
  threshold: number
  onlyMe?: boolean
  highpass?: boolean
}

/** The changes a check made, as short lines for the player to read. `name` and `db` fill the keys. */
export function describeChanges(before: SettingsView, after: SettingsView, devices: Device[] = []): Line[] {
  const out: Line[] = []
  if (before.micId !== after.micId) out.push({ text: 'Mic: {name}', vars: { name: devices.find((d) => d.id === after.micId)?.label || 'system default' } })
  if (before.micAuto !== after.micAuto && after.micAuto) out.push({ text: 'Auto level on' })
  if (Math.abs(before.micGainDb - after.micGainDb) >= 0.5) out.push({ text: 'Mic volume {db} dB', vars: { db: signed(after.micGainDb) } })
  if (before.suppression !== after.suppression) out.push({ text: `Noise: ${SUPPRESSION_NAME[after.suppression]}` })
  if (before.onlyMe !== undefined && after.onlyMe !== undefined && before.onlyMe !== after.onlyMe) out.push({ text: after.onlyMe ? 'Only my voice on' : 'Only my voice off' })
  if (before.highpass !== undefined && after.highpass !== undefined && before.highpass !== after.highpass) out.push({ text: after.highpass ? 'Voice focus on' : 'Voice focus off' })
  if (before.echoCancellation !== after.echoCancellation && after.echoCancellation) out.push({ text: 'Echo cancellation on' })
  if (before.transmitMode !== after.transmitMode) out.push({ text: after.transmitMode === 'ptt' ? 'Push to talk' : after.transmitMode === 'voice' ? 'Voice gate' : 'Open mic' })
  if (after.transmitMode === 'voice' && Math.abs(before.threshold - after.threshold) >= 1) out.push({ text: 'Gate {db} dB', vars: { db: signed(after.threshold) } })
  return out
}

/** A change line in English (tests, logs). */
export const lineText = (l: Line) => l.text.replace(/\{(\w+)\}/g, (m, k: string) => l.vars?.[k] ?? m)
