/** Multi-angle clips, pure parts. */

/** The ring buffer keeps ~32 s; a window that reaches back past this cannot be cut any more. */
export const RING_LIMIT_MS = 30_000
/** Raw bytes per part: 30 000 bytes is 40 000 base64 characters (40 KB), under the 64 KiB frame cap. */
export const PART_BYTES = 30_000
/** Biggest view we send. */
export const MAX_VIEW_BYTES = 12 * 1024 * 1024

/** What to ask teammates for: the clip covers the `ms` before `at` (when it was saved); both as durations relative to `now`. Null when too old. */
export function angleWindow(at: number, ms: number, now: number): { endAgoMs: number; ms: number } | null {
  const endAgoMs = Math.max(0, Math.round(now - at))
  if (!(ms > 0) || endAgoMs + ms > RING_LIMIT_MS) return null
  return { endAgoMs, ms: Math.round(ms) }
}

/** Where the part boundaries of `size` bytes fall. */
export const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_BYTES))
