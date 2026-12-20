// Voice positions: the pure part. A teammate's voice comes from where they sit: club neighbours from their real
// side, everyone else spread in front of you. No imports on purpose: it runs under plain node for the tests.

/**
 * A position runs from -1 (right beside you on the left, 90 degrees) through 0 (straight ahead) to 1 (right beside
 * you on the right). Both the automatic layout and a dragged spot use this scale.
 */
export const POSITION_MAX = 1

export const clampPosition = (p: number): number => (Number.isFinite(p) ? Math.min(POSITION_MAX, Math.max(-POSITION_MAX, p)) : 0)

/** Until 2026-12 the strip ended at 35 % of a pan. A spot dragged then keeps its place on screen on the full strip. */
export const fromOldStrip = (p: number): number => clampPosition(Math.round((p / 0.35) * 100) / 100)

/**
 * Positions work with anyone else in the channel, also 1:1. They need two ears: a mono output (one speaker, a
 * headset in call mode) would only hear the far ear's delay as a comb filter.
 */
export function positionsActive(enabled: boolean, othersInChannel: number, stereo = true): boolean {
  return enabled && stereo && othersInChannel >= 1
}

// ---------------------------------------------------------------- the ear model

/**
 * Interaural time difference for a voice right beside you, in seconds. A head is about 17 cm wide, so sound from
 * the side reaches the far ear about 0.6 ms later (Woodworth). This delay is what makes a voice sit outside the
 * head instead of only leaning to one headphone.
 */
export const ITD_MAX_S = 0.0006
/** Head shadow on the far ear at 90 degrees: a cut of the highs above about SHADOW_HZ (dB)... */
export const SHADOW_SHELF_DB = -10
/** ...plus a small cut of everything (dB), so the far ear stays clearly audible: it never sounds like a dead headphone. */
export const SHADOW_BROAD_DB = -4
/** The head starts to block sound where it is about half a wavelength wide: around 1.6 kHz. */
export const SHADOW_HZ = 1600

/** What one ear gets: a delay (s), a level (linear) and a high-shelf (dB, 0 is flat). */
export interface Ear {
  delay: number
  gain: number
  shelfDb: number
}

const FLAT: Ear = { delay: 0, gain: 1, shelfDb: 0 }

/**
 * Both ears for a position. The near ear is untouched (no delay, no filter, full level), so a voice is never later
 * or quieter in the ear it comes from than without positions, and the middle is exactly the untouched voice. The far
 * ear is late by the Woodworth time difference and darker and a little quieter by the head shadow, both growing with
 * the angle.
 */
export function ears(position: number): { left: Ear; right: Ear } {
  const p = clampPosition(position)
  if (p === 0) return { left: { ...FLAT }, right: { ...FLAT } }
  const angle = (Math.abs(p) * Math.PI) / 2
  const s = Math.sin(angle)
  const far: Ear = {
    delay: (ITD_MAX_S * (angle + s)) / (Math.PI / 2 + 1),
    gain: 10 ** ((SHADOW_BROAD_DB * s) / 20),
    shelfDb: SHADOW_SHELF_DB * s,
  }
  return p < 0 ? { left: { ...FLAT }, right: far } : { left: far, right: { ...FLAT } }
}

// ---------------------------------------------------------------- where everybody sits

export type Side = 'left' | 'right'

export interface Teammate {
  id: string
  name: string
  /** On my local network, so in the same club: the call between us never leaves the building (stats.ts, `lan`). */
  lan?: boolean
}

/** Where the n-th club neighbour on one side sits (rank 1 is right next to you, at 90 degrees). */
export function clubSpot(rank: number): number {
  return Math.max(0.55, 1 - 0.15 * (Math.max(1, rank) - 1))
}

/**
 * Half the width of the spread for people who are not in the room with you: nothing to place for one (the middle),
 * then wide enough to tell voices apart. Next to club neighbours it stays nearer the middle, so a voice from the side
 * always means somebody really sitting there.
 */
export function remoteWidth(count: number, clubToo: boolean): number {
  if (count < 2) return 0
  const w = count === 2 ? 0.5 : 0.6
  return clubToo ? Math.min(w, 0.4) : w
}

/** The same order on every PC: by name, then by the server's id (names may repeat). */
export function byName(a: Teammate, b: Teammate): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export interface Choices {
  /** Dragged spots by name, -1..1. They win over everything. */
  saved?: Record<string, number>
  /** "X is on my left / right" by name. Used while X is in the club with me. */
  sides?: Record<string, Side>
  /**
   * The club's row from left to right as ids, me included, when the seat finder knows it (seats-core.ts). Used only
   * when it holds exactly the people in the club now; else the row is by name, which every PC computes the same way.
   */
  row?: readonly string[] | null
}

export interface Placement {
  /** Position by id. */
  pos: Record<string, number>
  /** The side of everyone in the club with me, by id. */
  sides: Record<string, Side>
  /** How the club row was found: by sound, by name (a guess), or null when nobody is in the club with me. */
  source: 'sound' | 'names' | null
}

/** The row to use: the seat finder's when it fits the club exactly, else everybody by name. */
export function clubRow(club: readonly Teammate[], me: Teammate, row?: readonly string[] | null): { row: string[]; source: 'sound' | 'names' } {
  const ids = new Set([me.id, ...club.map((p) => p.id)])
  if (row && row.length === ids.size && row.every((id) => ids.has(id))) return { row: [...row], source: 'sound' }
  return { row: [...club, me].sort(byName).map((p) => p.id), source: 'names' }
}

/**
 * A row heard by sound may be mirrored (one mic cannot tell left from right): turn it if that agrees better with the
 * sides I tapped, so one tap, or "Flip sides", puts the whole row the right way round. With nothing tapped it keeps
 * the way round the row by name had (the same on every PC), so a row found mid-match moves as few voices across as
 * it can.
 */
function orient(row: string[], me: Teammate, club: readonly Teammate[], sides: Record<string, Side> = {}): string[] {
  const mine = row.indexOf(me.id)
  let vote = 0
  for (const p of club) {
    const side = sides[p.name]
    if (side) vote += (side === 'left') === (row.indexOf(p.id) < mine) ? 1 : -1
  }
  if (vote === 0) {
    const named = new Map([...club, me].sort(byName).map((p, i) => [p.id, i]))
    for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) vote += named.get(row[i])! < named.get(row[j])! ? 1 : -1
  }
  return vote < 0 ? [...row].reverse() : row
}

/**
 * Where everybody in my channel sits.
 *  - In the club with me: on their side of the row (or the side I tapped for them), the nearest one right beside me.
 *  - Elsewhere: spread in front, by name, so the same group sounds the same every time.
 *  - A dragged spot wins over both.
 * Every PC in the club uses the same row, so if Bobur hears me on his left, I hear him on my right.
 */
export function placeAll(people: readonly Teammate[], me: Teammate, choices: Choices = {}): Placement {
  const pos: Record<string, number> = {}
  const sides: Record<string, Side> = {}
  const club = people.filter((p) => p.lan)
  const away = people.filter((p) => !p.lan).sort(byName)
  let source: Placement['source'] = null

  if (club.length) {
    const found = clubRow(club, me, choices.row)
    source = found.source
    const row = source === 'sound' ? orient(found.row, me, club, choices.sides) : found.row
    const at = new Map(row.map((id, i) => [id, i]))
    const mine = at.get(me.id) ?? 0
    const gap = (p: Teammate) => Math.abs((at.get(p.id) ?? mine) - mine)
    const left: Teammate[] = []
    const right: Teammate[] = []
    for (const p of club) {
      const side = choices.sides?.[p.name] ?? ((at.get(p.id) ?? mine) < mine ? 'left' : 'right')
      sides[p.id] = side
      ;(side === 'left' ? left : right).push(p)
    }
    for (const [list, sign] of [[left, -1], [right, 1]] as const) {
      list.sort((a, b) => gap(a) - gap(b) || byName(a, b))
      list.forEach((p, i) => (pos[p.id] = sign * clubSpot(i + 1)))
    }
  }

  const w = remoteWidth(away.length, club.length > 0)
  away.forEach((p, i) => (pos[p.id] = away.length < 2 ? 0 : -w + (2 * w * i) / (away.length - 1)))

  for (const p of people) {
    const own = choices.saved?.[p.name]
    if (typeof own === 'number') pos[p.id] = clampPosition(own)
  }
  return { pos, sides, source }
}

/** "Flip sides": everybody in the club moves to the other side, remembered by name. */
export function flipSides(placement: Placement, people: readonly Teammate[], sides: Record<string, Side> = {}): Record<string, Side> {
  const next = { ...sides }
  for (const p of people) {
    const side = placement.sides[p.id]
    if (side) next[p.name] = side === 'left' ? 'right' : 'left'
  }
  return next
}
