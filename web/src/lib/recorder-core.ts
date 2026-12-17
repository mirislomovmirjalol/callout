// Ring buffer and clip rules for the recorder (no browser APIs), shared by the app and the tests.

export const RING_SECONDS = 32
export const GOP_SECONDS = 1

/** One encoded piece of video. `ts` and `dur` are microseconds. `cfg` ties it to the encoder setup it came from. */
export interface Piece {
  ts: number
  dur: number
  key: boolean
  cfg: number
}

const US = 1_000_000

/**
 * How many pieces to drop from the front: whole GOPs only, and only while the next keyframe still leaves
 * `keepSeconds` of footage before `nowUs`. Returns 0 when nothing can go yet.
 */
export function trimCount(pieces: readonly Piece[], nowUs: number, keepSeconds = RING_SECONDS): number {
  const limit = nowUs - keepSeconds * US
  let cut = 0
  for (let i = 1; i < pieces.length; i++) {
    if (!pieces[i].key) continue
    if (pieces[i].ts > limit) break
    cut = i
  }
  return cut
}

/** The index to start a clip from: the last keyframe at or before `fromUs` (else the first keyframe). -1 if none. */
export function startIndex(pieces: readonly Piece[], fromUs: number): number {
  let best = -1
  for (let i = 0; i < pieces.length; i++) {
    if (!pieces[i].key) continue
    if (pieces[i].ts <= fromUs) best = i
    else {
      if (best < 0) best = i
      break
    }
  }
  return best
}

/** Less footage than this is not worth a clip. */
export const MIN_CLIP_SECONDS = 2

/** How much footage the pieces cover, in microseconds. */
export const spanUs = (pieces: readonly Piece[]) => (pieces.length ? pieces[pieces.length - 1].ts + pieces[pieces.length - 1].dur - pieces[0].ts : 0)

/** The pieces `[start, end)` of one clip: from the keyframe before `now - seconds`, to the end, within one encoder setup. Null with under 2 s of footage. */
export function clipRange(pieces: readonly Piece[], seconds: number): { start: number; end: number } | null {
  if (!pieces.length || spanUs(pieces) < MIN_CLIP_SECONDS * US) return null
  const last = pieces[pieces.length - 1]
  const start = startIndex(pieces, last.ts - seconds * US)
  if (start < 0) return null
  let end = start + 1
  while (end < pieces.length && pieces[end].cfg === pieces[start].cfg) end++
  if (spanUs(pieces.slice(start, end)) < MIN_CLIP_SECONDS * US) return null
  return { start, end }
}

/** Like `clipRange`, for a past window: it ended `endAgoMs` ago and was `ms` long. Starts at the keyframe before it. */
export function windowRange(pieces: readonly Piece[], endAgoMs: number, ms: number): { start: number; end: number } | null {
  if (!pieces.length) return null
  const last = pieces[pieces.length - 1]
  const endTs = last.ts + last.dur - endAgoMs * 1000
  const start = startIndex(pieces, endTs - ms * 1000)
  if (start < 0 || pieces[start].ts >= endTs) return null
  let end = start + 1
  while (end < pieces.length && pieces[end].cfg === pieces[start].cfg && pieces[end].ts < endTs) end++
  if (spanUs(pieces.slice(start, end)) < 1_000_000) return null
  return { start, end }
}

/** How the encoder is set up. The second one is the fallback: software, 720p30, lower bitrate. */
export interface EncProfile {
  hw: 'prefer-hardware' | 'prefer-software'
  bitrate: number
  fps: number
  maxW: number
  maxH: number
}
export const PROFILES: readonly EncProfile[] = [
  { hw: 'prefer-hardware', bitrate: 3_500_000, fps: 30, maxW: Infinity, maxH: Infinity },
  { hw: 'prefer-software', bitrate: 2_000_000, fps: 30, maxW: 1280, maxH: 720 },
]

/** The next profile to try after `i` failed, or -1 when there is none (show the error). */
export const nextProfile = (i: number) => (i + 1 < PROFILES.length ? i + 1 : -1)

/** Fit w x h inside max, keep the shape, never upscale, even numbers (H.264 needs them). */
export function fitSize(w: number, h: number, maxW: number, maxH: number): { w: number; h: number } {
  const k = Math.min(1, maxW / w, maxH / h)
  const even = (n: number) => Math.max(2, Math.floor((n * k) / 2) * 2)
  return { w: even(w), h: even(h) }
}

/** Do we need a keyframe for this frame? Every second, and always the first. */
export const wantKeyframe = (tsUs: number, lastKeyUs: number | null) => lastKeyUs === null || tsUs - lastKeyUs >= GOP_SECONDS * US

/** Drop this frame instead of encoding it: the encoder is behind. */
export const shouldDrop = (queueSize: number) => queueSize > 2

export type ClipKind = 'death' | 'moment' | 'manual'
export interface ClipPlan {
  kind: ClipKind
  seconds: number
  after: number
  title: string
}

export type AutoEvent =
  | { ev: 'death'; round: number }
  | { ev: 'round'; round: number; won: boolean; roundKills: number }

const plural = (n: number) => `${n} kill${n === 1 ? '' : 's'}`

/** The automatic rules: what to clip for a game event, if anything. */
export function autoPlan(e: AutoEvent): ClipPlan | null {
  if (e.ev === 'death') return { kind: 'death', seconds: 8, after: 1, title: `How you died, round ${e.round}` }
  if (e.ev === 'round' && ((e.won && e.roundKills >= 2) || e.roundKills >= 3)) {
    return { kind: 'moment', seconds: 25, after: 1, title: `${plural(e.roundKills)}, round ${e.round}` }
  }
  return null
}
