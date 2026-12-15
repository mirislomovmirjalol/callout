// Mic doctor: the pure part. It sees one small "frame" of numbers every 50 ms (levels only, never audio), keeps
// a few seconds of them, decides which problems are true right now and which single one may be shown.
// No imports on purpose, so it runs under plain node for the unit tests (e2e/features-unit.mjs).

export type IssueKind = 'device-gone' | 'device-wrong' | 'silent' | 'clipping' | 'echo' | 'quiet' | 'noisy'

/** Most urgent first: when several are true, the first one wins and the rest wait. */
export const ISSUE_PRIORITY: readonly IssueKind[] = ['device-gone', 'silent', 'device-wrong', 'clipping', 'echo', 'quiet', 'noisy']

export const FRAME_MS = 50
const KEEP_FRAMES = 600 // 30 s

export interface Frame {
  /** performance.now() in ms. */
  t: number
  /** Peak of the raw mic in this frame, 0..1 (can pass 1 in float). */
  peak: number
  /** RMS of the raw mic, dBFS. */
  rmsDb: number
  /** Samples at or beyond +-0.985. */
  clipped: number
  /** RMS of the mic after noise suppression (before the gate), dBFS. */
  procDb: number
  /** The gate says I am speaking (voice gate open, PTT or open mic with signal). */
  speaking: boolean
  /** RMS of each remote voice as it plays, dBFS, by peer id. */
  remote: Record<string, number>
}

export interface Device {
  id: string
  label: string
}

export interface DoctorContext {
  micGainDb: number
  micAuto: boolean
  echoCancellation: boolean
  suppression: 'off' | 'browser' | 'rnnoise' | 'gtcrn'
  micId: string
  /** The raw mic track is live. */
  trackLive: boolean
  /** The browser reports the track as muted (usually the OS or a hardware switch). */
  trackMuted: boolean
  trackLabel: string
  /** Audio inputs the browser lists (empty until known). */
  devices: Device[]
  /** peer id -> display name */
  names: Record<string, string>
}

export const MIC_GAIN_MAX = 24

export type Fix =
  | { type: 'settings'; patch: Record<string, unknown> }
  | { type: 'snooze' }
  | { type: 'restart-mic' }

export interface IssueText {
  kind: IssueKind
  title: string
  detail: string
  /** Label of the one-click fix; null when only the user can fix it (then `detail` says how). */
  fixLabel: string | null
  fix: Fix | null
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

/** Pearson correlation of two equal-length series; NaN when either is flat. */
export function pearson(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length)
  if (n < 3) return NaN
  let sx = 0, sy = 0
  for (let i = 0; i < n; i++) (sx += x[i]), (sy += y[i])
  const mx = sx / n, my = sy / n
  let sxx = 0, syy = 0, sxy = 0
  for (let i = 0; i < n; i++) {
    const a = x[i] - mx, b = y[i] - my
    sxx += a * a
    syy += b * b
    sxy += a * b
  }
  if (sxx < 1e-9 || syy < 1e-9) return NaN
  return sxy / Math.sqrt(sxx * syy)
}

export interface EchoScore {
  corr: number
  lagMs: number
  /** How much louder my mic is while they talk than while they are silent, dB. */
  riseDb: number
  /** Frames where they were talking and I was not. */
  activeFrames: number
}

/**
 * Does my mic follow their voice? `remote` and `mic` are dB series of equal length (one value per frame);
 * `mine[i]` marks frames where I was speaking myself (dropped: that is not echo). The mic is allowed to lag the
 * remote by 100..600 ms (speaker to room to mic). Returns null when there is too little to judge.
 */
export function echoScore(remote: number[], mic: number[], mine: boolean[], frameMs = FRAME_MS): EchoScore | null {
  const minLag = Math.round(100 / frameMs)
  const maxLag = Math.round(600 / frameMs)
  let best: EchoScore | null = null
  for (let lag = minLag; lag <= maxLag; lag++) {
    const r: number[] = []
    const m: number[] = []
    for (let i = lag; i < mic.length; i++) {
      if (mine[i] || mine[i - lag]) continue
      r.push(Math.max(-70, remote[i - lag]))
      m.push(Math.max(-90, mic[i]))
    }
    const active = r.filter((v) => v > -52).length
    if (r.length < 60 || active < 24) return null
    const corr = pearson(r, m)
    if (Number.isNaN(corr)) continue
    const on: number[] = []
    const off: number[] = []
    for (let i = 0; i < r.length; i++) (r[i] > -52 ? on : off).push(m[i])
    if (!on.length || !off.length) continue
    const riseDb = on.reduce((a, b) => a + b, 0) / on.length - off.reduce((a, b) => a + b, 0) / off.length
    if (!best || corr > best.corr) best = { corr, lagMs: lag * frameMs, riseDb, activeFrames: active }
  }
  return best
}

// ---- the analyzer ------------------------------------------------------------------------------------

export type Truth = 'raise' | 'hold'

export interface Finding {
  truth: Truth
  /** Peer ids involved (echo). */
  who?: string[]
}

export class DoctorAnalyzer {
  private frames: Frame[] = []

  push(frame: Frame) {
    this.frames.push(frame)
    if (this.frames.length > KEEP_FRAMES) this.frames.splice(0, this.frames.length - KEEP_FRAMES)
  }

  /** After a fix: old frames describe the old situation. */
  reset() {
    this.frames = []
  }

  size() {
    return this.frames.length
  }

  private last(ms: number): Frame[] {
    const n = Math.ceil(ms / FRAME_MS)
    return n >= this.frames.length ? this.frames : this.frames.slice(this.frames.length - n)
  }

  /** Which problems are true right now, each as 'raise' (clearly) or 'hold' (still, but less clearly: hysteresis). */
  assess(ctx: DoctorContext): Map<IssueKind, Finding> {
    const out = new Map<IssueKind, Finding>()
    const gainLin = Math.pow(10, ctx.micGainDb / 20)

    // Devices. Judged from the context, not from audio.
    if (!ctx.trackLive) out.set('device-gone', { truth: 'raise' })
    else if (ctx.micId && ctx.devices.length && !ctx.devices.some((d) => d.id === ctx.micId)) out.set('device-gone', { truth: 'raise' })
    else if (LOOPBACK.test(ctx.trackLabel)) out.set('device-wrong', { truth: 'raise' })

    if (this.frames.length < 40) return out // two seconds of data before judging levels

    // Digital silence for 5 s: the OS or a hardware switch has the mic muted.
    const five = this.last(5000)
    if (five.length >= 90) {
      const top = Math.max(...five.map((f) => f.peak))
      if (ctx.trackLive && (top < 2e-5 || (ctx.trackMuted && top < 5e-4))) out.set('silent', { truth: 'raise' })
      else if (ctx.trackLive && top < 5e-4 && !out.has('silent')) out.set('silent', { truth: 'hold' })
    }

    // Clipping or too loud: raw samples at the rails, or the makeup gain pushing peaks into the soft clipper.
    const six = this.last(6000)
    const hot = six.filter((f) => f.clipped >= 2 || f.peak * gainLin >= 1.25).length
    if (hot >= 6) out.set('clipping', { truth: 'raise' })
    else if (hot >= 2) out.set('clipping', { truth: 'hold' })

    // Speech frames: the gate is open, or the mic is clearly above the quiet stretches.
    const twenty = this.last(20000)
    const floorRaw = percentile(twenty.map((f) => f.rmsDb), 0.1)
    const speech = twenty.filter((f) => f.speaking || f.rmsDb > floorRaw + 14)
    const sent = speech.filter((f) => f.rmsDb > -70).map((f) => f.rmsDb + ctx.micGainDb)
    if (sent.length >= 40) {
      const level = percentile(sent, 0.8)
      if (level < -40) out.set('quiet', { truth: 'raise' })
      else if (level < -35) out.set('quiet', { truth: 'hold' })
    }

    // Noisy room: after the suppressor, the stretches between words are not much quieter than the words.
    if (twenty.length >= 200) {
      const floor = percentile(twenty.map((f) => f.procDb), 0.1)
      const procSpeech = twenty.filter((f) => f.speaking).map((f) => f.procDb)
      if (procSpeech.length >= 20) {
        const snr = percentile(procSpeech, 0.8) - floor
        if (floor > -40 || snr < 14) out.set('noisy', { truth: 'raise' })
        else if (floor > -44 || snr < 18) out.set('noisy', { truth: 'hold' })
      }
    }

    // Echo: per remote voice, does my mic follow it?
    const ids = new Set<string>()
    for (const f of this.frames.slice(-240)) for (const id of Object.keys(f.remote)) ids.add(id)
    const window = this.frames.slice(-240)
    const mic = window.map((f) => f.rmsDb)
    const mine = window.map((f) => f.speaking)
    const raise: string[] = []
    const hold: string[] = []
    for (const id of ids) {
      const score = echoScore(window.map((f) => f.remote[id] ?? -120), mic, mine)
      if (!score) continue
      if (score.corr >= 0.6 && score.riseDb >= 6) raise.push(id)
      else if (score.corr >= 0.45 && score.riseDb >= 4) hold.push(id)
    }
    if (raise.length) out.set('echo', { truth: 'raise', who: raise })
    else if (hold.length) out.set('echo', { truth: 'hold', who: hold })
    return out
  }
}

const LOOPBACK = /stereo mix|loopback|monitor of|what u hear|what you hear|cable output|blackhole|soundflower|voicemeeter|virtual/i

// ---- what to say and what to do --------------------------------------------------------------------

function otherDevice(ctx: DoctorContext): Device | undefined {
  return ctx.devices.find((d) => d.id !== 'default' && d.id !== ctx.micId && d.id !== 'communications' && !LOOPBACK.test(d.label))
}

function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'Someone'
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** The words and the fix for one issue, in plain language. */
export function describe(kind: IssueKind, ctx: DoctorContext, who: string[] = []): IssueText {
  switch (kind) {
    case 'device-gone':
      return ctx.micId
        ? {
            kind,
            title: 'Your microphone is gone',
            detail: 'The selected mic was unplugged or turned off, so nobody can hear you.',
            fixLabel: 'Use the default mic',
            fix: { type: 'settings', patch: { micId: '' } },
          }
        : {
            kind,
            title: 'Your microphone stopped',
            detail: 'The mic stopped sending sound. Another app may have taken it.',
            fixLabel: 'Restart the mic',
            fix: { type: 'restart-mic' },
          }
    case 'silent': {
      const other = otherDevice(ctx)
      return other
        ? {
            kind,
            title: 'Your mic is silent',
            detail: 'Nothing is coming in. It may be muted in Windows sound settings, or this is the wrong mic.',
            fixLabel: `Try ${other.label || 'another mic'}`,
            fix: { type: 'settings', patch: { micId: other.id } },
          }
        : {
            kind,
            title: 'Your mic is silent',
            detail: 'Nothing is coming in. Unmute the microphone in your system sound settings, or check the cable.',
            fixLabel: null,
            fix: null,
          }
    }
    case 'device-wrong': {
      const other = otherDevice(ctx)
      return {
        kind,
        title: 'This is not a real microphone',
        detail: `"${ctx.trackLabel}" records the computer's own sound, not your voice.`,
        fixLabel: other ? `Use ${other.label || 'another mic'}` : 'Use the default mic',
        fix: { type: 'settings', patch: { micId: other?.id ?? '' } },
      }
    }
    case 'clipping':
      if (ctx.micGainDb > 0.5 || ctx.micAuto) {
        return {
          kind,
          title: 'Your mic is too loud',
          detail: 'Your voice is distorting. Lower the mic volume so teammates hear you clearly.',
          fixLabel: 'Lower the mic volume',
          fix: { type: 'settings', patch: { micAuto: false, micGainDb: Math.max(0, Math.round((ctx.micGainDb - 6) * 10) / 10) } },
        }
      }
      return {
        kind,
        title: 'Your mic is too loud',
        detail: 'Your voice is distorting before it even reaches Callout. Turn the microphone volume down in your system sound settings, or move the mic away from your mouth.',
        fixLabel: null,
        fix: null,
      }
    case 'quiet':
      if (!ctx.micAuto) {
        return {
          kind,
          title: 'Your mic is too quiet',
          detail: 'Teammates will struggle to hear you. Auto level can raise it for you.',
          fixLabel: 'Turn on Auto level',
          fix: { type: 'settings', patch: { micAuto: true, micGainDb: Math.min(MIC_GAIN_MAX, ctx.micGainDb + 6) } },
        }
      }
      if (ctx.micGainDb < MIC_GAIN_MAX - 0.5) {
        return {
          kind,
          title: 'Your mic is too quiet',
          detail: 'Teammates will struggle to hear you.',
          fixLabel: 'Raise the mic volume',
          fix: { type: 'settings', patch: { micGainDb: Math.min(MIC_GAIN_MAX, ctx.micGainDb + 9) } },
        }
      }
      return {
        kind,
        title: 'Your mic is too quiet',
        detail: 'Callout is already at full boost. Raise the microphone volume in your system sound settings, or move the mic closer.',
        fixLabel: null,
        fix: null,
      }
    case 'noisy':
      return {
        kind,
        title: 'Your room is loud',
        detail: 'Background noise is getting through. The stronger filter removes more of it.',
        fixLabel: 'Use the stronger noise filter',
        fix: { type: 'settings', patch: { suppression: 'gtcrn' } },
      }
    case 'echo': {
      const names = list(who)
      const plural = who.length > 1
      return ctx.echoCancellation
        ? {
            kind,
            title: `${names} can hear ${plural ? 'themselves' : 'themselves'} back`,
            detail: 'Your mic is picking up your speakers. Headphones fix it for good.',
            fixLabel: 'I will use headphones',
            fix: { type: 'snooze' },
          }
        : {
            kind,
            title: `${names} can hear ${plural ? 'themselves' : 'themselves'} back`,
            detail: 'Your mic is picking up your speakers. Echo cancellation can stop it. Headphones fix it for good.',
            fixLabel: 'Turn on echo cancellation',
            fix: { type: 'settings', patch: { echoCancellation: true } },
          }
    }
  }
}

// ---- deciding what is shown -------------------------------------------------------------------------

/** How long a problem has to stay true before it is raised, ms. */
export const RAISE_AFTER_MS: Record<IssueKind, number> = {
  'device-gone': 1500,
  silent: 1000, // the analyzer already needed 5 s of silence
  'device-wrong': 2000,
  clipping: 3000,
  echo: 4000,
  quiet: 6000,
  noisy: 8000,
}

/** How long it has to be gone before it is cleared, ms. */
export const CLEAR_AFTER_MS: Record<IssueKind, number> = {
  'device-gone': 2000,
  silent: 3000,
  'device-wrong': 3000,
  clipping: 8000,
  echo: 8000,
  quiet: 10000,
  noisy: 12000,
}

/** The user has to be quiet this long before the shown issue may change: never in the middle of a sentence. */
export const PAUSE_BEFORE_CHANGE_MS = 1200

export const SNOOZE_AFTER_FIX_MS = 120_000

/**
 * One issue at a time, with debounce (raise after N seconds of "true"), hysteresis (a 'hold' keeps what is shown
 * but never starts it) and a pause rule (appear, change and disappear only between sentences).
 * Fixing is immediate: the user just acted, so that is not an interruption.
 */
export class IssueArbiter {
  private shown: IssueKind | null = null
  private since = new Map<IssueKind, number>() // first time it was continuously 'raise'
  private lastTrue = new Map<IssueKind, number>() // last time it was raise or hold
  private snoozedUntil = new Map<IssueKind, number>()
  private lastSpeechAt = -Infinity

  current(): IssueKind | null {
    return this.shown
  }

  snooze(kind: IssueKind, now: number, ms = SNOOZE_AFTER_FIX_MS) {
    this.snoozedUntil.set(kind, now + ms)
    this.since.delete(kind)
    this.lastTrue.delete(kind)
    if (this.shown === kind) this.shown = null
  }

  /** The user closed it for good (the caller stores that). */
  suppress(kind: IssueKind, now: number) {
    this.snooze(kind, now, Infinity)
  }

  update(now: number, found: Map<IssueKind, Finding>, speakingNow: boolean, disabled: ReadonlySet<IssueKind> = new Set()): IssueKind | null {
    if (speakingNow) this.lastSpeechAt = now
    for (const kind of ISSUE_PRIORITY) {
      const f = found.get(kind)
      const blocked = disabled.has(kind) || (this.snoozedUntil.get(kind) ?? 0) > now
      if (!f || blocked) {
        this.since.delete(kind)
        continue
      }
      this.lastTrue.set(kind, now)
      if (f.truth === 'raise') {
        if (!this.since.has(kind)) this.since.set(kind, now)
      } else {
        this.since.delete(kind)
      }
    }

    // What should be shown if we were allowed to change it right now.
    let wanted: IssueKind | null = null
    for (const kind of ISSUE_PRIORITY) {
      const raisedFor = this.since.has(kind) ? now - (this.since.get(kind) as number) : -1
      if (raisedFor >= RAISE_AFTER_MS[kind]) {
        wanted = kind
        break
      }
    }
    // What is shown stays while it is still true (hysteresis) unless something more urgent qualified.
    const cur = this.shown
    if (cur) {
      const gone = now - (this.lastTrue.get(cur) ?? -Infinity) >= CLEAR_AFTER_MS[cur] || disabled.has(cur)
      const keep = !gone && (wanted === null || ISSUE_PRIORITY.indexOf(cur) <= ISSUE_PRIORITY.indexOf(wanted))
      if (keep) wanted = cur
      else if (gone && wanted === null) wanted = null
    }

    if (wanted !== cur) {
      const paused = !speakingNow && now - this.lastSpeechAt >= PAUSE_BEFORE_CHANGE_MS
      if (paused) this.shown = wanted
    }
    return this.shown
  }
}
