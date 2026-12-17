import { createStore, useStore } from './store'
import type { GameBomb, GameMe, GamePos } from './game-types'
import { BOMB_SECONDS } from './bomb-core'
import { clockStep, detectThrow, NO_CLOCK, T as NADE_T, type Nade } from './nades-core'

/** Game events from the account socket (`{ t: 'game', ev, ... }`), sent by the server from CS2's state integration. */
export type GameLive = GameMe & { ev: 'live' }
export interface GameDeath { ev: 'death'; round: number; map: string; at: number }
export interface GameKill { ev: 'kill'; round: number; roundKills: number; headshot: boolean }
export interface GameRound { ev: 'round'; round: number; winner: string; won: boolean; roundKills: number }
export interface GameMap { ev: 'map'; map: string; phase: string }
export type GameEvent = GameDeath | GameKill | GameRound | GameMap

interface GameState {
  /** The last `live` message. */
  live: GameLive | null
  /** My newest position and where I have been in the last 10 s (newest last). */
  pos: GamePos | null
  trail: GamePos[]
  /** Where I died this round. */
  diedAt: GamePos | null
  bomb: GameBomb | null
  /** The last event that is not `live`. */
  last: GameEvent | null
  /** When (ms, this device) the last message of any kind arrived. */
  seenAt: number
  /** The map of the last known state, kept for naming clips. */
  map: string
  /** My grenades thrown this round (see nades-core.ts). Times are local ms. */
  nades: Nade[]
  /** The round clock's memory (local ms): see nades-core.ts. */
  roundStartedAt: number | null
  freezeStartedAt: number | null
  lastFreezeMs: number | null
}

export const gameStore = createStore<GameState>({ live: null, pos: null, trail: [], diedAt: null, bomb: null, last: null, seenAt: 0, map: '', nades: [], ...NO_CLOCK })

export const TRAIL_MS = 10_000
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
    const { tScore, ...rest } = m
    const live = { ...(rest as unknown as GameLive), t: Number(tScore ?? 0), grenades: Array.isArray(m.grenades) ? (m.grenades as string[]) : [], wins: Array.isArray(m.wins) ? (m.wins as ('CT' | 'T')[]) : [], mode: typeof m.mode === 'string' ? m.mode : '', history: Array.isArray(m.history) ? (m.history as string[]) : [] }
    const prev = gameStore.get()
    // A new round or map clears what belonged to the last one.
    const fresh = !prev.live || prev.live.round !== live.round || prev.live.map !== live.map
    const clock = clockStep({ roundStartedAt: prev.roundStartedAt, freezeStartedAt: prev.freezeStartedAt, lastFreezeMs: prev.lastFreezeMs }, prev.live, live, seenAt)
    // A grenade left my hand: remember where I stood (my newest position).
    const kind = detectThrow(prev.live, live)
    const p = prev.pos
    const nades = fresh ? [] : kind && p ? [...prev.nades, { id: `${live.round}-${seenAt}`, kind, x: p.x, y: p.y, yaw: p.yaw, at: seenAt }].slice(-NADE_T.maxNades) : prev.nades
    gameStore.patch({
      live,
      seenAt,
      map: live.map || prev.map,
      nades,
      ...clock,
      ...(fresh ? { trail: [], diedAt: null, bomb: null } : {}),
    })
    return
  }
  if (m.ev === 'pos') {
    const p: GamePos = { x: Number(m.x), y: Number(m.y), z: Number(m.z), yaw: Number(m.yaw), at: Number(m.at) || seenAt }
    if (![p.x, p.y, p.z, p.yaw].every(Number.isFinite)) return
    const prev = gameStore.get()
    const cut = p.at - TRAIL_MS
    gameStore.patch({ pos: p, trail: [...prev.trail.filter((q) => q.at >= cut), p], seenAt })
    return
  }
  if (m.ev === 'bomb') {
    const state = m.state
    if (state !== 'planted' && state !== 'defused' && state !== 'exploded') return
    const prev = gameStore.get().bomb
    const plantedAt = state === 'planted' || !prev ? seenAt : prev.plantedAt
    gameStore.patch({ bomb: { state, plantedAt, blowsAt: plantedAt + BOMB_SECONDS * 1000 }, seenAt })
    return
  }
  if (m.ev === 'hello') {
    gameStore.patch({ seenAt })
    return
  }
  if (m.ev !== 'death' && m.ev !== 'kill' && m.ev !== 'round' && m.ev !== 'map') return
  const ev = m as unknown as GameEvent
  const { pos, trail } = gameStore.get()
  gameStore.patch({ ...(ev.ev === 'death' ? { diedAt: pos ?? trail[trail.length - 1] ?? null } : {}), last: ev, seenAt, map: 'map' in ev && ev.map ? ev.map : gameStore.get().map })
  for (const fn of [...listeners]) {
    try {
      fn(ev)
    } catch {
      // one bad listener must not stop the others
    }
  }
}
