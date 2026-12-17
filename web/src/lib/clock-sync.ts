// Clock offsets between two devices from one-way messages. Each message gives `local receive time - sender time`
// = true offset + network delay. The delay is never negative, so the smallest sample of the last minute is the best
// estimate (the fastest message). A window, not all time, so a clock that drifts or jumps is followed.
export interface OffsetFilter {
  /** Adds a sample (ms) taken at local time `now`; returns the current estimate. */
  add(sample: number, now: number): number
  /** The current estimate, or null before the first sample. */
  get(): number | null
}

export function offsetFilter(windowMs = 60_000): OffsetFilter {
  let samples: { v: number; at: number }[] = []
  let best: number | null = null
  return {
    add(v, now) {
      if (!Number.isFinite(v)) return best ?? 0
      samples = samples.filter((s) => now - s.at < windowMs && s.v < v) // older or larger ones can never be the minimum again
      samples.push({ v, at: now })
      best = Math.min(...samples.map((s) => s.v))
      return best
    },
    get: () => best,
  }
}
