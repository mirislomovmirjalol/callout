// The bomb clock (no browser APIs): 40 s from the plant, and the two moments a defuser must start by.

export const BOMB_SECONDS = 40
/** Defuse takes 10 s without a kit and 5 s with one: start at or before these many seconds left. */
const DEFUSE_NO_KIT = 10
const DEFUSE_KIT = 5

export type BombCall = 'ok' | 'start-kit' | 'start-no-kit' | 'too-late'

/** Seconds left on the bomb, never below 0. */
export function secondsLeft(blowsAt: number, now: number): number {
  return Math.max(0, (blowsAt - now) / 1000)
}

/**
 * What to tell the defuser. Between 10 s and 5 s left a kit can still make it ("kit: start now") and a
 * no-kit defuse has to begin by 10 s; below 5 s nothing makes it.
 */
export function defuseCall(left: number, kit: boolean): BombCall {
  const need = kit ? DEFUSE_KIT : DEFUSE_NO_KIT
  if (left < need) return 'too-late'
  if (left <= need + 1) return kit ? 'start-kit' : 'start-no-kit'
  return 'ok'
}
