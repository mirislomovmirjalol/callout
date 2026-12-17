import { createStore, useStore } from './store'

/** Game events from the account socket (`{ t: 'game', ev, ... }`), sent by the server from CS2's state integration. */
export interface GameLive {
  ev: 'live'
  map: string
  phase: string
  round: number
  ct: number
  t: number
  health: number
  armor: number
  money: number
  roundKills: number
  alive: boolean
}
export interface GameDeath { ev: 'death'; round: number; map: string; at: number }
export interface GameKill { ev: 'kill'; round: number; roundKills: number; headshot: boolean }
export interface GameRound { ev: 'round'; round: number; winner: string; won: boolean; roundKills: number }
export interface GameMap { ev: 'map'; map: string; phase: string }
export type GameEvent = GameDeath | GameKill | GameRound | GameMap

interface GameState {
  /** The last `live` message. */
  live: GameLive | null
  /** The last event that is not `live`. */
  last: GameEvent | null
  /** When (ms, this device) the last message of any kind arrived. */
  seenAt: number
  /** The map of the last known state, kept for naming clips. */
  map: string
}

export const gameStore = createStore<GameState>({ live: null, last: null, seenAt: 0, map: '' })
export const useGame = <T>(select: (s: GameState) => T) => useStore(gameStore, select)

const listeners = new Set<(ev: GameEvent) => void>()
/** Calls `fn` for every death, kill, round and map event. Returns the way to stop. */
export function onGame(fn: (ev: GameEvent) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Called by the account socket for every `{ t: 'game' }` message. */
export function handleGame(m: { [k: string]: unknown }) {
  const seenAt = Date.now()
  if (m.ev === 'live') {
    // The server names the T score tScore: `t` is the message type.
    const live = { ...(m as unknown as GameLive), t: Number(m.tScore ?? 0) }
    gameStore.patch({ live, seenAt, map: live.map || gameStore.get().map })
    return
  }
  if (m.ev === 'hello') {
    gameStore.patch({ seenAt })
    return
  }
  if (m.ev !== 'death' && m.ev !== 'kill' && m.ev !== 'round' && m.ev !== 'map') return
  const ev = m as unknown as GameEvent
  gameStore.patch({ last: ev, seenAt, map: 'map' in ev && ev.map ? ev.map : gameStore.get().map })
  for (const fn of [...listeners]) {
    try {
      fn(ev)
    } catch {
      // one bad listener must not stop the others
    }
  }
}
