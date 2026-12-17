// A round-long trail kept thin: a new point only when the player moved a bit or some time passed.
import type { GamePos } from './game-types'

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
