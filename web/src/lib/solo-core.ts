// Solo mode's room: private, random, one per browser (kept so a reload pairs the phone with the same room again).
const KEY = 'callout.solo'
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'

export const isSoloSpace = (space: string) => space.startsWith('solo-')

function random(n: number): string {
  const b = new Uint8Array(n)
  crypto.getRandomValues(b)
  return [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('')
}

/** The room and its password: nobody can guess the name, and nobody who did could get in. */
export function soloRoom(): { space: string; password: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { space?: unknown; password?: unknown } | null
    if (raw && typeof raw.space === 'string' && isSoloSpace(raw.space) && typeof raw.password === 'string') return { space: raw.space, password: raw.password }
  } catch {
    // a bad value: make a new room
  }
  const room = { space: `solo-${random(14)}`, password: random(20) }
  try {
    localStorage.setItem(KEY, JSON.stringify(room))
  } catch {
    // not kept: a reload makes a new room and the phone scans again
  }
  return room
}
