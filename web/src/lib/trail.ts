// A round-long trail kept thin: a new point only when the player moved a bit or some time passed.
import type { GamePos } from './game-types.ts'

export const TRAIL_STEP = 32 // game units
export const TRAIL_GAP_MS = 1500
export const TRAIL_MAX = 400

/**
 * The trail with `p` added. The last point is always the newest position: while `p` is close (in space and time)
 * to the point before it, it replaces the last point instead of being added.
 */
export function pushTrail(trail: GamePos[], p: GamePos): GamePos[] {
  const n = trail.length
  if (n >= 2) {
    const a = trail[n - 2]
    if (Math.hypot(p.x - a.x, p.y - a.y) < TRAIL_STEP && p.at - a.at < TRAIL_GAP_MS) return [...trail.slice(0, n - 1), p]
  }
  const next = [...trail, p]
  return next.length > TRAIL_MAX ? next.slice(next.length - TRAIL_MAX) : next
}

/** For the wire to the phone: whole numbers. */
export const roundPos = (p: GamePos): GamePos => ({ x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z), yaw: Math.round(p.yaw), at: p.at })

/**
 * The trail as sent to the phone, which gets the whole deck state in one frame (the server's cap is 64 KiB):
 * the last 10 s as they are (the death replay needs them), the rest of the round thinned evenly to fit `max` points.
 */
export function wireTrail(trail: GamePos[], max = 90): GamePos[] {
  const n = trail.length
  if (n <= max) return trail.map(roundPos)
  const lastAt = trail[n - 1].at
  let cut = n
  while (cut > 0 && trail[cut - 1].at >= lastAt - 10_000 && n - cut < Math.floor(max / 2)) cut--
  const recent = trail.slice(cut)
  const room = max - recent.length
  const old = trail.slice(0, cut)
  const step = old.length / Math.max(1, room)
  const thin: GamePos[] = []
  for (let i = 0; i < room && Math.floor(i * step) < old.length; i++) thin.push(old[Math.floor(i * step)])
  return [...thin, ...recent].map(roundPos)
}
