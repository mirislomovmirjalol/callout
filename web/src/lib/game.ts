import { createStore } from './store'
import type { GameBomb, GameMe, GamePos } from './game-types'
import { BOMB_SECONDS } from './bomb-core'
import { pushTrail } from './trail'
import { offsetFilter } from './clock-sync'

const serverOffset = offsetFilter()
import { clockStep, nadeKind, NO_CLOCK, T as NADE_T, type ClockTrack, type Countdown, type Nade } from './nades-core'

/** What this PC measured about the servers it plays on, per game mode: the round length and the bomb timer (ms). */
const learnKey = (what: 'round' | 'c4', mode: string) => `callout.game.${what}Ms.${mode || 'default'}`
function learned(what: 'round' | 'c4', mode: string): number | null {
  try {
    const v = Number(localStorage.getItem(learnKey(what, mode)))
    return Number.isFinite(v) && v > 0 ? v : null
  } catch {
    return null
  }
}
function learn(what: 'round' | 'c4', mode: string, ms: number) {
  try {
    localStorage.setItem(learnKey(what, mode), String(Math.round(ms)))
  } catch {
    // not kept, measured again next time
  }
}

/** Game events from the account socket (`{ t: 'game', ev, ... }`), sent by the server from CS2's state integration. */
export type GameLive = GameMe & { ev: 'live' }
export interface GameDeath { ev: 'death'; round: number; map: string; at: number; localAt?: number }
export interface GameKill { ev: 'kill'; round: number; roundKills: number; headshot: boolean }
export interface GameRound { ev: 'round'; round: number; winner: string; won: boolean; roundKills: number }
export interface GameMap { ev: 'map'; map: string; phase: string }
export type GameEvent = GameDeath | GameKill | GameRound | GameMap

interface GameState {
  /** My state as the phone shows it: the last `live` message, or while I am dead and watching a teammate, my last own state marked dead. */
  live: GameLive | null
  /** The last `live` message that was about me (not a spectated teammate). */
  mine: GameLive | null
  /** The game's own countdown, when it sends one (only to spectators: also while I am dead). */
  cd: Countdown | null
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
  roundMs: number | null
  ended: ClockTrack['ended']
}

export const clockOf = (g: GameState): ClockTrack => ({ roundStartedAt: g.roundStartedAt, freezeStartedAt: g.freezeStartedAt, lastFreezeMs: g.lastFreezeMs, roundMs: g.roundMs, ended: g.ended })

export const gameStore = createStore<GameState>({ live: null, mine: null, cd: null, pos: null, trail: [], diedAt: null, bomb: null, last: null, seenAt: 0, map: '', nades: [], ...NO_CLOCK })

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
    // The server names the T score tScore: `t` is the message type. `own`: false when the game describes a teammate I watch.
    const { tScore, own, ...rest } = m
    const shown = { ...(rest as unknown as GameLive), t: Number(tScore ?? 0), grenades: Array.isArray(m.grenades) ? (m.grenades as string[]) : [], wins: Array.isArray(m.wins) ? (m.wins as ('CT' | 'T')[]) : [], mode: typeof m.mode === 'string' ? m.mode : '', history: Array.isArray(m.history) ? (m.history as string[]) : [] }
    const prev = gameStore.get()
    // Dead and watching a teammate, CS2 describes them. My health, money and guns stay mine (dead); only what belongs to
    // the whole round comes from the new state. Without this the phone thought I was alive again and closed my death replay.
    const watching = own === false && !!prev.mine && prev.mine.map === shown.map
    const live: GameLive = watching
      ? { ...prev.mine!, map: shown.map, phase: shown.phase, round: shown.round, roundPhase: shown.roundPhase, bomb: shown.bomb, ct: shown.ct, t: shown.t, wins: shown.wins, history: shown.history, mode: shown.mode, at: shown.at, alive: false, health: 0, flashed: 0 }
      : shown
    const mine = own === false ? (watching ? prev.mine : null) : live
    // A new round or map clears what belonged to the last one.
    const fresh = !prev.live || prev.live.round !== live.round || prev.live.map !== live.map
    const track = clockOf(prev)
    if (!prev.live || prev.live.mode !== live.mode) track.roundMs = learned('round', live.mode)
    const clock = clockStep(track, prev.live, live, seenAt)
    if (clock.roundMs !== null && clock.roundMs !== track.roundMs) learn('round', live.mode, clock.roundMs)
    // Throws come as their own `nade` event from the server, which sees every update from the game.
    const nades = fresh ? [] : prev.nades
    gameStore.patch({
      live,
      mine,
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
    const g = gameStore.get()
    const prev = g.bomb
    const mode = g.live?.mode ?? ''
    // A repeated "planted" (the server restarted mid-round) keeps the first plant time.
    const plantedAt = !prev || (state === 'planted' && prev.state !== 'planted') ? seenAt : prev.plantedAt
    // The blast heard by the same path as the plant: this server's bomb timer, delay cancelled out.
    if (state === 'exploded' && prev?.state === 'planted') {
      const ms = seenAt - prev.plantedAt
      if (ms > 20_000 && ms < 120_000) learn('c4', mode, ms)
    }
    const blowsAt = state === 'planted' || !prev ? plantedAt + (learned('c4', mode) ?? BOMB_SECONDS * 1000) : prev.blowsAt
    gameStore.patch({ bomb: { state, plantedAt, blowsAt }, seenAt })
    return
  }
  if (m.ev === 'cd') {
    // The game's exact countdown (only while spectating, also when dead): seconds left from the moment the server heard it.
    const left = Number(m.endsIn)
    const phase = typeof m.phase === 'string' ? m.phase : ''
    if (!Number.isFinite(left) || left < 0 || !phase) return
    const cd: Countdown = { phase, endsAt: seenAt + left * 1000, at: seenAt }
    const g = gameStore.get()
    const bomb = phase === 'bomb' && g.bomb?.state === 'planted' ? { ...g.bomb, blowsAt: cd.endsAt } : g.bomb
    gameStore.patch({ cd, bomb, seenAt })
    return
  }
  if (m.ev === 'nade') {
    const kind = nadeKind(String(m.kind ?? ''))
    const g = gameStore.get()
    if (!kind || !g.live || Number(m.round) !== g.live.round) return
    // Where I stood when it left my hand (my newest position this round), at the moment this PC heard it. CS2 sends no
    // position to a player, only to spectators: then the grenade has a timer but no place on the map.
    const p = g.trail[g.trail.length - 1]
    const nade: Nade = { id: `${g.live.round}-${seenAt}`, kind, x: p?.x ?? 0, y: p?.y ?? 0, yaw: p?.yaw ?? 0, at: seenAt, placed: !!p }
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
