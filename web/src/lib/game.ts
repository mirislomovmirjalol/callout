import { createStore, useStore } from './store'
import type { GameBomb, GameMe, GamePos } from './game-types'
import { BOMB_SECONDS } from './bomb-core'
import { pushTrail } from './trail'
import { offsetFilter } from './clock-sync'

const serverOffset = offsetFilter()
import { clockStep, nadeKind, NO_CLOCK, T as NADE_T, type Nade } from './nades-core'

/** Game events from the account socket (`{ t: 'game', ev, ... }`), sent by the server from CS2's state integration. */
export type GameLive = GameMe & { ev: 'live' }
export interface GameDeath { ev: 'death'; round: number; map: string; at: number; localAt?: number }
export interface GameKill { ev: 'kill'; round: number; roundKills: number; headshot: boolean }
export interface GameRound { ev: 'round'; round: number; winner: string; won: boolean; roundKills: number }
export interface GameMap { ev: 'map'; map: string; phase: string }
export type GameEvent = GameDeath | GameKill | GameRound | GameMap

interface GameState {
  /** The last `live` message. */
  live: GameLive | null
  /** My newest position and where I have been this round, thinned (newest last). */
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

export const useGame = <T>(select: (s: GameState) => T) => useStore(gameStore, select)

const listeners = new Set<(ev: GameEvent) => void>()
/** Calls `fn` for every death, kill, round and map event. Returns the way to stop. */
export function onGame(fn: (ev: GameEvent) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Called by the account socket for every `{ t: 'game' }` message. */
export function handleGame(m: { [k: string]: unknown }) {
  // When it happened, in this PC's clock: the server's time of the game's post, shifted by the server-to-PC offset
  // (the fastest message of the last minute). A message that sat in a queue still gets its true time.
  const now = Date.now()
  const seenAt = typeof m.at === 'number' && m.at > 0 ? Math.min(now, m.at + serverOffset.add(now - m.at, now)) : now
  if (m.ev === 'live') {
    // The server names the T score tScore: `t` is the message type.
    const { tScore, ...rest } = m
    const live = { ...(rest as unknown as GameLive), t: Number(tScore ?? 0), grenades: Array.isArray(m.grenades) ? (m.grenades as string[]) : [], wins: Array.isArray(m.wins) ? (m.wins as ('CT' | 'T')[]) : [], mode: typeof m.mode === 'string' ? m.mode : '', history: Array.isArray(m.history) ? (m.history as string[]) : [] }
    const prev = gameStore.get()
    // A new round or map clears what belonged to the last one.
    const fresh = !prev.live || prev.live.round !== live.round || prev.live.map !== live.map
    const clock = clockStep({ roundStartedAt: prev.roundStartedAt, freezeStartedAt: prev.freezeStartedAt, lastFreezeMs: prev.lastFreezeMs }, prev.live, live, seenAt)
    // Throws come as their own `nade` event from the server, which sees every update from the game.
    const nades = fresh ? [] : prev.nades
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
    // Stamped with this PC's clock (like teammates' samples and nades), never the server's: the PC clock can be off.
    const p: GamePos = { x: Number(m.x), y: Number(m.y), z: Number(m.z), yaw: Number(m.yaw), at: seenAt }
    if (![p.x, p.y, p.z, p.yaw].every(Number.isFinite)) return
    const prev = gameStore.get()
    gameStore.patch({ pos: p, trail: pushTrail(prev.trail, p), seenAt })
    return
  }
  if (m.ev === 'bomb') {
    const state = m.state
    if (state !== 'planted' && state !== 'defused' && state !== 'exploded') return
    const prev = gameStore.get().bomb
    // A repeated "planted" (the server restarted mid-round) keeps the first plant time.
    const plantedAt = !prev || (state === 'planted' && prev.state !== 'planted') ? seenAt : prev.plantedAt
    gameStore.patch({ bomb: { state, plantedAt, blowsAt: plantedAt + BOMB_SECONDS * 1000 }, seenAt })
    return
  }
  if (m.ev === 'nade') {
    const kind = nadeKind(String(m.kind ?? ''))
    const g = gameStore.get()
    if (!kind || !g.live || Number(m.round) !== g.live.round) return
    // Where I stood when it left my hand (my newest position), at the moment this PC heard it.
    const p = g.pos ?? g.trail[g.trail.length - 1]
    const nade: Nade = { id: `${g.live.round}-${seenAt}`, kind, x: p?.x ?? 0, y: p?.y ?? 0, yaw: p?.yaw ?? 0, at: seenAt }
    gameStore.patch({ nades: [...g.nades, nade].slice(-NADE_T.maxNades), seenAt })
    return
  }
  if (m.ev === 'hello') {
    gameStore.patch({ seenAt })
    return
  }
  if (m.ev !== 'death' && m.ev !== 'kill' && m.ev !== 'round' && m.ev !== 'map') return
  // `localAt`: when it happened in this PC's clock (from the server's time of the game's post).
  const ev = { ...m, localAt: seenAt } as unknown as GameEvent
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
