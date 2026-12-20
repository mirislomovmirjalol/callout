// Seats in a club: who sits next to whom, from how strongly each teammate's voice leaks into each microphone through
// the air. A neighbour's voice reaches my mic about 100 ms before the same voice arrives over the network, so the two
// loudness curves line up at that shift; the nearer the seat, the louder the leak. Every PC measures its own row
// (one leak per teammate), the rows are shared, and every PC orders the same table the same way.
// One mono mic cannot tell left from right: the row comes out mirrored half of the time ("Flip sides" fixes it).
// No imports on purpose: it runs under plain node for the tests and the bench (scripts/seat-bench.mjs).

/** Samples per frame at 48 kHz: 10.7 ms, four render quanta. */
export const FRAME = 512
export const FRAME_RATE = 48000 / FRAME
/** The network voice comes this many frames after the sound in the air, at least (21 ms) and at most (512 ms). */
export const LAG_MIN = 2
export const LAG_MAX = 48
const LAGS = LAG_MAX - LAG_MIN + 1
const RING = LAG_MAX + 1
/** A gated stream is talking above this mean square (-50 dBFS); a closed gate sends silence far below it. */
const TALK = 1e-5
/** A frame within this many dB of my usual speaking level is me; neighbours leak in 25 dB or more below it. */
const MY_VOICE_DB = 20
/** After I talk, this many frames (213 ms) still count as me: soft endings, my own voice in the room. */
const HANG = 20
/** My speaking level sinks this much per frame while I am quiet (10 dB in 5 minutes). */
const LEVEL_SINK = 10 / (300 * FRAME_RATE)
/** Evidence fades with this time constant (s), so a changed seat is picked up within minutes. */
const FORGET_S = 300
/** Other voices are checked for silence over this many frames up to now (their leak comes a little before them). */
const QUIET_FRAMES = 4

const db = (power: number) => 10 * Math.log10(Math.max(power, 1e-12))

/** What one PC measured about one teammate. */
export interface Leak {
  /** How loud the teammate's voice is in my mic through the air, against my own voice in my mic, dB (higher is
   *  nearer). Measured against my own voice, so mic sensitivity cancels, and the mean of both directions loses
   *  how loudly each of us talks. */
  db: number
  /** How well the two loudness curves line up at the best shift (correlation, 0..1). */
  fit: number
  /** How much the best shift stands out from the others (correlation above the median over all shifts). */
  peak: number
  /** Seconds of that teammate talking alone while I was quiet: the evidence. */
  secs: number
  /** The shift found: how much later the network voice comes than the sound in the air, ms. */
  lagMs: number
}

/** One PC's measurements: teammate id -> leak. */
export type Row = Record<string, Leak>

/** Running sums per shift, for one teammate. Amplitude for the correlation (robust), power for the level. */
const N = 0, AX = 1, AY = 2, AXX = 3, AYY = 4, AXY = 5, PX = 6, PY = 7, PYY = 8, PXY = 9
const STRIDE = 10

interface Mate {
  sums: Float64Array
  talk: number[]
  /** Frames of talking alone (fading) and their summed stream power. */
  alone: number
  pow: number
}

/**
 * The measuring half, one per PC. Feed it one frame at a time: the mean square of my raw microphone (before any
 * noise filter, so the leak is still there) and of each club teammate's received voice. Cheap: about 500
 * multiply-adds per teammate per frame, no audio kept.
 */
export class LeakMeter {
  private readonly mates = new Map<string, Mate>()
  private readonly mic = new Float64Array(RING)
  private readonly quiet = new Uint8Array(RING)
  private t = 0
  /** My usual speaking level in my own mic (dB). Starts unknown. */
  private level = -Infinity
  private since = 0
  private own = 0
  private ownN = 0
  private readonly keep = Math.exp(-1 / FORGET_S) // per second, applied once a second

  /** `mic` and `streams` are mean squares of one frame; `streams` holds every club teammate by id. */
  push(mic: number, streams: Record<string, number>) {
    const t = this.t++
    const micDb = db(mic)
    // My level follows the loud frames (fast at first, then slowly) and sinks slowly while I am quiet.
    if (!Number.isFinite(this.level)) this.level = micDb
    else if (micDb > this.level - 10) this.level += (micDb - this.level) * (this.ownN < 100 ? 0.2 : 0.02)
    else this.level -= LEVEL_SINK
    const me = micDb > this.level - MY_VOICE_DB
    if (me) {
      this.since = 0
      this.own += mic
      this.ownN += 1
    } else {
      this.since += 1
    }
    const slot = t % RING
    this.mic[slot] = mic
    this.quiet[slot] = this.since >= HANG ? 1 : 0

    for (const id of Object.keys(streams)) if (!this.mates.has(id)) this.mates.set(id, { sums: new Float64Array(LAGS * STRIDE), talk: [], alone: 0, pow: 0 })
    let talking = 0
    let talker = ''
    for (const [id, m] of this.mates) {
      m.talk.push((streams[id] ?? 0) > TALK ? 1 : 0)
      if (m.talk.length > QUIET_FRAMES) m.talk.shift()
      if (m.talk.some((x) => x === 1)) {
        talking += 1
        talker = id
      }
    }
    // A frame counts for a teammate when they talk alone, or when nobody talks (the "off" side of the comparison).
    for (const [id, m] of this.mates) {
      const y = streams[id] ?? 0
      const alone = talking === 1 && talker === id && y > TALK
      if (!alone && talking !== 0) continue
      if (alone) {
        m.alone += 1
        m.pow += y
      }
      const ay = Math.sqrt(y)
      const u = m.sums
      for (let k = 0; k < LAGS; k++) {
        const lag = LAG_MIN + k
        if (lag > t) break
        const s = (t - lag) % RING
        if (!this.quiet[s]) continue
        const x = this.mic[s]
        const ax = Math.sqrt(x)
        const o = k * STRIDE
        u[o + N] += 1
        u[o + AX] += ax
        u[o + AY] += ay
        u[o + AXX] += x
        u[o + AYY] += y
        u[o + AXY] += ax * ay
        u[o + PX] += x
        u[o + PY] += y
        u[o + PYY] += y * y
        u[o + PXY] += x * y
      }
    }
    // Forget slowly: once a second, everything is scaled down a little.
    if (t > 0 && t % Math.round(FRAME_RATE) === 0) {
      this.own *= this.keep
      this.ownN *= this.keep
      for (const m of this.mates.values()) {
        for (let i = 0; i < m.sums.length; i++) m.sums[i] *= this.keep
        m.alone *= this.keep
        m.pow *= this.keep
      }
    }
  }

  /** Someone left the club: drop what was measured about them. */
  forget(id: string) {
    this.mates.delete(id)
  }

  /** My row: one leak per teammate with at least `minSecs` of talking alone behind it. Empty until I have talked. */
  row(minSecs = 3): Row {
    const out: Row = {}
    if (this.ownN < 50) return out
    const ownDb = db(this.own / this.ownN)
    for (const [id, m] of this.mates) {
      const secs = m.alone / FRAME_RATE
      if (secs < minSecs) continue
      const u = m.sums
      const corr: number[] = []
      for (let k = 0; k < LAGS; k++) {
        const o = k * STRIDE
        const n = u[o + N]
        if (n < 50) {
          corr.push(0)
          continue
        }
        const cov = u[o + AXY] / n - (u[o + AX] / n) * (u[o + AY] / n)
        const vx = u[o + AXX] / n - (u[o + AX] / n) ** 2
        const vy = u[o + AYY] / n - (u[o + AY] / n) ** 2
        corr.push(vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0)
      }
      let best = 0
      for (let k = 1; k < LAGS; k++) if (corr[k] > corr[best]) best = k
      const sorted = [...corr].sort((a, b) => a - b)
      const median = sorted[sorted.length >> 1]
      const o = best * STRIDE
      const n = u[o + N]
      const cov = u[o + PXY] / n - (u[o + PX] / n) * (u[o + PY] / n)
      const vy = u[o + PYY] / n - (u[o + PY] / n) ** 2
      const slope = vy > 0 ? cov / vy : 0
      const leak = slope * (m.pow / m.alone)
      out[id] = {
        db: Math.round((leak > 0 ? db(leak) - ownDb : -99) * 10) / 10,
        fit: Math.round(corr[best] * 1000) / 1000,
        peak: Math.round((corr[best] - median) * 1000) / 1000,
        secs: Math.round(secs * 10) / 10,
        lagMs: Math.round(((LAG_MIN + best) * 1000) / FRAME_RATE),
      }
    }
    return out
  }
}

// ---------------------------------------------------------------- the ordering half

/** A leak counts once it lines up this well and clearly better than other shifts. */
export const TRUST = { fit: 0.12, peak: 0.06 }

export interface SeatOptions {
  /** Seconds of talking alone needed behind every pair (in one direction at least) before any answer. */
  minSecs: number
  /** How much better the best row must explain the table than the next best (sum of squared dB). */
  minMargin: number
  /** The fitted step from the next seat to two seats away must be at least this (dB). */
  minStep: number
  /** How strongly the per-person levels are pulled together (they mostly cancel, see Leak.db). */
  pull: number
}
export const SEAT_OPTIONS: SeatOptions = { minSecs: 8, minMargin: 8, minStep: 2, pull: 1 }

export interface Seating {
  /** The row from one end to the other, as ids. Which end is left is not known: the first id is the smaller one. */
  row: string[]
  /** How much better this row explains the table than the next best one (sum of squared dB). */
  margin: number
  /** How much fainter a voice is two seats away than at the next seat (dB), as fitted. */
  step: number
  /** Measurements used (a leak each way, or a pair where none was found). */
  pairs: number
}

const trusted = (l: Leak | undefined): l is Leak => !!l && l.fit >= TRUST.fit && l.peak >= TRUST.peak

/** Every order of `items` once, without its mirror image (the first item is smaller than the last). */
export function* orders(items: readonly string[]): Generator<string[]> {
  const n = items.length
  const a = [...items]
  const c = new Array<number>(n).fill(0)
  const emit = () => n < 2 || a[0] < a[n - 1]
  if (emit()) yield [...a]
  let i = 0
  while (i < n) {
    if (c[i] < i) {
      const j = i % 2 === 0 ? 0 : c[i]
      ;[a[j], a[i]] = [a[i], a[j]]
      if (emit()) yield [...a]
      c[i] += 1
      i = 0
    } else {
      c[i] = 0
      i += 1
    }
  }
}

/** Solves a small linear system in place (Gaussian elimination with pivoting). Null when singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) piv = r
    if (Math.abs(a[piv][col]) < 1e-12) return null
    ;[a[col], a[piv]] = [a[piv], a[col]]
    ;[b[col], b[piv]] = [b[piv], b[col]]
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col]
      for (let k = col; k < n; k++) a[r][k] -= f * a[col][k]
      b[r] -= f * b[col]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k]
    x[r] = s / a[r][r]
  }
  return x
}

/** The step from the next seat to two seats away a club room usually has (dB), as a light prior. */
const STEP_PRIOR = 4
/** The room's echo, as loud as the direct sound at this many seats (2 seats, 1.5 m: a busy room). */
const ECHO_SEATS = 2

/**
 * How much fainter a voice is `seats` seats away than at the next seat, in steps (the step from 1 to 2 seats is 1).
 * The direct sound falls 6 dB per doubling of the distance but the room's echo does not, so the first step is the
 * big one: 0, -1, -1.35, -1.51, ...
 */
export function farther(seats: number): number {
  const level = (d: number) => 10 * Math.log10(1 / (d * d) + 1 / (ECHO_SEATS * ECHO_SEATS))
  return (level(seats) - level(1)) / (level(1) - level(2))
}

/**
 * How well one order explains the measured pairs: each pair's leak = a common level + a level per person + a step
 * times how much farther they sit (see `farther`). Least squares, with the per-person levels pulled towards zero and
 * the step lightly towards the usual value, so a table with only neighbours in it still has an answer. Returns the
 * cost (squared error over the pairs plus the pulls) and the fitted step (dB, positive when farther is fainter).
 */
/**
 * One measurement: whose mic (`mic`) heard whose voice (`voice`), the leak (dB) and how much it counts. A pair where
 * no leak was found either way has `mic` null: it counts as fainter than anything found.
 */
interface Measure {
  mic: string | null
  voice: string
  other: string
  db: number
  weight: number
}

/** How loudly each person talks may differ by this much (dB) before it costs anything: it is fitted, not guessed. */
const LOUDNESS_PULL = 0.1

function fit(order: string[], measures: Measure[], pull: number): { cost: number; step: number } {
  const n = order.length
  const at = new Map(order.map((id, i) => [id, i]))
  // Unknowns: a level per person (how well their mic picks up the room) 0..n-1, how loudly each one talks
  // n..2n-1, the common level 2n, the step 2n+1. A leak heard by `mic` from `voice` = common + level(mic) +
  // level(voice) + step * farther(seats apart) + loudness(voice) - loudness(mic): my row is measured against my own
  // voice, so a loud talker leaks "more" and a quiet one hears more. Both directions of a pair tell the two apart;
  // one direction alone is corrected by what the other pairs say about how loudly each one talks.
  const size = 2 * n + 2
  const rows: Array<{ v: number[]; y: number }> = []
  for (const m of measures) {
    const k = Math.sqrt(m.weight)
    const a = at.get(m.mic ?? m.other)!
    const b = at.get(m.voice)!
    const v = new Array<number>(size).fill(0)
    v[a] += k
    v[b] += k
    if (m.mic !== null) {
      v[n + b] += k
      v[n + a] -= k
    }
    v[2 * n] = k
    v[2 * n + 1] = k * farther(Math.abs(a - b))
    rows.push({ v, y: k * m.db })
  }
  for (let i = 0; i < n; i++) {
    const v = new Array<number>(size).fill(0)
    v[i] = pull
    rows.push({ v, y: 0 })
    const u = new Array<number>(size).fill(0)
    u[n + i] = LOUDNESS_PULL
    rows.push({ v: u, y: 0 })
  }
  const prior = new Array<number>(size).fill(0)
  prior[2 * n + 1] = 0.5
  rows.push({ v: prior, y: 0.5 * STEP_PRIOR })
  const ata = Array.from({ length: size }, () => new Array<number>(size).fill(0))
  const atb = new Array<number>(size).fill(0)
  for (const { v, y } of rows) {
    for (let i = 0; i < size; i++) {
      if (v[i] === 0) continue
      atb[i] += v[i] * y
      for (let j = 0; j < size; j++) ata[i][j] += v[i] * v[j]
    }
  }
  const x = solve(ata, atb)
  if (!x) return { cost: Infinity, step: 0 }
  let cost = 0
  for (const { v, y } of rows) {
    let e = -y
    for (let i = 0; i < size; i++) e += v[i] * x[i]
    cost += e * e
  }
  return { cost, step: x[2 * n + 1] }
}

/**
 * The club's row from everybody's measurements (`rows[pc][teammate]`), or null when the table cannot tell. Every
 * trusted leak counts by its evidence. A pair with plenty of talking behind it but no leak found either way counts
 * as fainter than anything found (it sits far apart). Needs 3 to 7 people, enough talking behind every pair, and
 * each person in at least one leak that was found.
 */
export function solveSeats(ids: readonly string[], rows: Record<string, Row>, opts: SeatOptions = SEAT_OPTIONS): Seating | null {
  const n = ids.length
  if (n < 3 || n > 7) return null
  const found: Measure[] = []
  const faint: Array<[string, string]> = []
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = ids[i]
      const b = ids[j]
      const ab = rows[a]?.[b]
      const ba = rows[b]?.[a]
      // Every pair needs enough talking behind it first: an early answer from half a table is too often wrong.
      if (!(ab && ab.secs >= opts.minSecs) && !(ba && ba.secs >= opts.minSecs)) return null
      if (trusted(ab)) found.push({ mic: a, voice: b, other: a, db: ab.db, weight: Math.min(ab.secs, 30) / 40 })
      if (trusted(ba)) found.push({ mic: b, voice: a, other: b, db: ba.db, weight: Math.min(ba.secs, 30) / 40 })
      if (!trusted(ab) && !trusted(ba)) faint.push([a, b])
    }
  }
  const covered = new Set(found.flatMap((m) => [m.mic!, m.voice]))
  if (ids.some((id) => !covered.has(id))) return null
  const floor = Math.min(...found.map((m) => m.db)) - 3
  const measures = [...found, ...faint.map(([a, b]): Measure => ({ mic: null, voice: b, other: a, db: floor, weight: 0.5 }))]
  let best: { order: string[]; cost: number; step: number } | null = null
  let second = Infinity
  for (const order of orders([...ids].sort())) {
    const f = fit(order, measures, opts.pull)
    if (!best || f.cost < best.cost) {
      if (best) second = Math.min(second, best.cost)
      best = { order, ...f }
    } else {
      second = Math.min(second, f.cost)
    }
  }
  if (!best || best.step < opts.minStep) return null
  const margin = second - best.cost
  if (margin < opts.minMargin) return null
  return { row: best.order, margin: Math.round(margin * 10) / 10, step: Math.round(best.step * 10) / 10, pairs: measures.length }
}
