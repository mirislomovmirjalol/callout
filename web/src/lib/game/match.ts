// The running match: `${map}:${epoch ms it was first seen}`, remembered across reloads so clips can say which match they belong to.
import { gameStore } from './game'
import { matchStep, type MatchMemory } from '@/lib/clips/moments-core'

const KEY = 'callout.match'

function read(): MatchMemory | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return v && typeof v.id === 'string' && typeof v.map === 'string' ? { id: v.id, map: v.map, round: Number(v.round) || 0 } : null
  } catch {
    return null
  }
}

let mem: MatchMemory | null = read()
const listeners = new Set<(current: string) => void>()

/** The running match id, or '' before any game data. */
export const currentMatchId = () => mem?.id ?? ''

/** Called when a new match starts (a map change, a new game, or the first data after a reload that shows a different match). */
export function onMatchStart(fn: (current: string) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

gameStore.subscribe(() => {
  const live = gameStore.get().live
  if (!live?.map) return
  const { next, changed } = matchStep(mem, live.map, live.round, Date.now())
  if (!changed && mem && next.round === mem.round) return
  mem = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // not remembered
  }
  if (changed) listeners.forEach((fn) => fn(next.id))
})
