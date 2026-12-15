// Voice positions: the pure part. Teammates sit slightly left or right, never hard to one side. No imports on
// purpose: it runs under plain node for the tests.

/** Nobody sits further out than this (35 % of the way to one ear). Both the automatic spread and the user's choice. */
export const POSITION_MAX = 0.35

/** Positions only matter when there is somebody to tell apart: more than 2 people in the channel, me included. */
export const POSITION_MIN_PEOPLE = 3

export const clampPosition = (p: number): number => (Number.isFinite(p) ? Math.min(POSITION_MAX, Math.max(-POSITION_MAX, p)) : 0)

export function positionsActive(enabled: boolean, othersInChannel: number, force = false): boolean {
  return enabled && (force ? othersInChannel >= 1 : othersInChannel + 1 >= POSITION_MIN_PEOPLE)
}

export interface Teammate {
  id: string
  name: string
}

/**
 * Where everybody sits. People are ordered by name (so the same person lands on the same side whenever the
 * group is the same), spread evenly from left to right, and whoever has a saved spot keeps it.
 */
export function layout(people: Teammate[], saved: Record<string, number> = {}): Record<string, number> {
  const order = [...people].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1))
  const n = order.length
  const out: Record<string, number> = {}
  order.forEach((p, i) => {
    const auto = n < 2 ? 0 : -POSITION_MAX + (2 * POSITION_MAX * i) / (n - 1)
    const own = saved[p.name]
    out[p.id] = clampPosition(typeof own === 'number' ? own : auto)
  })
  return out
}

/**
 * Left and right gain for a position in -1..1 (negative is left). The ear on the far side gets quieter and the
 * near ear stays at full level, so a voice in the middle is exactly as loud as without positions and nobody
 * jumps in volume when positions are switched on or when people come and go.
 */
export function balance(pan: number): { left: number; right: number } {
  const p = Math.min(1, Math.max(-1, pan))
  return p >= 0 ? { left: 1 - p, right: 1 } : { left: 1, right: 1 + p }
}
