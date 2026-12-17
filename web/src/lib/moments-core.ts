// Moments: match ids, which clips go when a match ends, and how the list is grouped (no browser APIs), shared by the app and the tests.

export interface MatchMemory {
  id: string
  map: string
  round: number
}

/** The match this game data belongs to. A new match starts when the map changes or the round number goes back down (gameover, then a new game). */
export function matchStep(prev: MatchMemory | null, map: string, round: number, now: number): { next: MatchMemory; changed: boolean } {
  if (prev && prev.map === map && round >= prev.round) return { next: { ...prev, round }, changed: false }
  return { next: { id: `${map}:${now}`, map, round }, changed: true }
}

export interface Keepable {
  id: string
  saved?: boolean
  match?: string
  parent?: string
}

/**
 * The clips to delete when `current` is the running match: unsaved clips of another match.
 * An angle (it has a `parent`) goes or stays with its parent. Saved clips and clips without a match never go.
 */
export function staleIds(clips: readonly Keepable[], current: string): string[] {
  const byId = new Map(clips.map((c) => [c.id, c]))
  const own = (c: Keepable) => !c.saved && !!c.match && c.match !== current
  return clips.filter((c) => (c.parent && byId.has(c.parent) ? own(byId.get(c.parent)!) : own(c))).map((c) => c.id)
}

export interface Listed extends Keepable {
  at: number
  map: string
}

export interface MomentGroup<T extends Listed> {
  match: string
  map: string
  at: number
  /** Top-level clips of this match, newest first. */
  items: T[]
}

/** Clips without a parent, grouped by match, newest group first. Angles are found with `anglesOf`. */
export function groupByMatch<T extends Listed>(clips: readonly T[]): MomentGroup<T>[] {
  const groups = new Map<string, MomentGroup<T>>()
  for (const c of clips) {
    if (c.parent) continue
    const key = c.match || `old:${c.map}`
    const g = groups.get(key) ?? { match: key, map: c.map, at: 0, items: [] }
    g.items.push(c)
    g.at = Math.max(g.at, c.at)
    groups.set(key, g)
  }
  const out = [...groups.values()]
  out.forEach((g) => g.items.sort((a, b) => b.at - a.at))
  return out.sort((a, b) => b.at - a.at)
}

export const anglesOf = <T extends { parent?: string }>(clips: readonly T[], id: string): T[] => clips.filter((c) => c.parent === id)

export const mapName = (map: string) => {
  const n = map.replace(/^de_|^cs_|^ar_/, '')
  return n ? n[0].toUpperCase() + n.slice(1) : 'Unknown map'
}

/** 8400 -> "8 s". */
export const lengthText = (ms: number) => `${Math.max(1, Math.round(ms / 1000))} s`
