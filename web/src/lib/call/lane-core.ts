// When a voice should play from the fast lane (lane.ts) and when from the normal path. Pure: no browser APIs.

/** What the receiving worklet says every 250 ms. */
export interface LaneReport {
  /** Packets that arrived. */
  got: number
  /** Times the sound ran out. */
  under: number
  lost: number
  /** Sound waiting to be played, ms (average). */
  depthMs: number
}

/** One packet: 256 samples at 48 kHz. */
export const LANE_FRAME_MS = 256 / 48
/** Clean reports in a row before the lane may play: 2 s. */
export const CLEAN_REPORTS = 8
/** Bad reports among the last 20 (5 s) that end it. */
const MAX_BAD = 3
/** The lane must be this much faster to be worth a switch, and this much slower to be left again. */
export const WORTH_MS = 5
const FIRST_REST_MS = 10_000
const LONGEST_REST_MS = 160_000

export class LaneJudge {
  using = false
  private clean = 0
  private recent: boolean[] = []
  private restUntil = 0
  private rest = FIRST_REST_MS

  /**
   * `laneMs` and `normalMs` are the two paths' delays on this PC, counted the same way; null while unknown.
   * Returns true to start playing the lane, false to go back, null to stay.
   */
  report(r: LaneReport, laneMs: number | null, normalMs: number | null, now: number): boolean | null {
    const bad = r.got === 0 || r.under > 0 || r.lost > 0
    this.clean = bad ? 0 : this.clean + 1
    this.recent = [...this.recent.slice(-19), bad]
    if (this.using) {
      const broken = r.got === 0 || this.recent.filter(Boolean).length > MAX_BAD
      const slower = laneMs !== null && normalMs !== null && laneMs > normalMs + WORTH_MS
      if (!broken && !slower) return null
      this.fail(now)
      return false
    }
    if (this.clean < CLEAN_REPORTS || now < this.restUntil) return null
    if (laneMs === null || normalMs === null || laneMs > normalMs - WORTH_MS) return null
    this.using = true
    this.recent = []
    return true
  }

  /** The lane stopped working: rest before the next try, longer each time. */
  fail(now: number) {
    this.using = false
    this.clean = 0
    this.recent = []
    this.restUntil = now + this.rest
    this.rest = Math.min(LONGEST_REST_MS, this.rest * 2)
  }
}
