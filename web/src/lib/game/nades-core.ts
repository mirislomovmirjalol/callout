// Grenade and round-clock estimates for the Game tab. Pure: no clock, no DOM. Every timing lives in `T` so it can be tuned
// after a test in game. All durations are milliseconds.
import type { GameMe, NadeKind } from './game-types.ts'

export const T = {
  /** Smoke: pops once it has stopped rolling (about 2 s after the throw), then the cloud lasts 18 s in CS2 (fade included). */
  smokePop: 2000,
  smokeLife: 18_000,
  /** Warn (and show "fading") this long before it ends. */
  smokeWarn: 3000,
  /** Molotov / incendiary: bursts on landing (at most 2 s after the throw), then burns about 7 s. */
  firePop: 1200,
  fireLife: 7000,
  fireWarn: 2000,
  /** Flash and HE: only "thrown" for this long. */
  quick: 3000,
  /** Round length by mode, in seconds. */
  roundCompetitive: 115,
  roundCasual: 135,
  roundWingman: 90,
  /** Only the nades newest this many are kept per player (the room message is small). */
  maxNades: 8,
}

const KINDS: Record<string, NadeKind> = { smokegrenade: 'smoke', molotov: 'molotov', incgrenade: 'molotov', flashbang: 'flash', hegrenade: 'he' }
export const nadeKind = (name: string): NadeKind | null => KINDS[name.replace(/^weapon_/, '')] ?? null

/** A grenade that was thrown: where I stood, which way I looked, when (ms, this device). */
export interface Nade {
  id: string
  kind: NadeKind
  x: number
  y: number
  yaw: number
  at: number
  /** False when nobody knew where the thrower stood: it has a timer but is not drawn on the map. */
  placed?: boolean
}

const count = (g: string[], name: string) => g.filter((x) => x === name).length

/** The grenade thrown between two live states, or null. Needs: same map and round, alive in both, and the grenade was in my hand before. */
export function detectThrow(prev: Pick<GameMe, 'map' | 'round' | 'alive' | 'weapon' | 'grenades'> | null, cur: Pick<GameMe, 'map' | 'round' | 'alive' | 'grenades'>): NadeKind | null {
  if (!prev || !prev.alive || !cur.alive || prev.map !== cur.map || prev.round !== cur.round) return null
  const held = prev.weapon.replace(/^weapon_/, '')
  const kind = nadeKind(held)
  if (!kind) return null
  return count(cur.grenades, held) === count(prev.grenades, held) - 1 ? kind : null
}

export type NadePhase = 'flying' | 'active' | 'fading' | 'gone'

/** Where a grenade is in its life at `now`. `left` is seconds until it ends (flying: until it pops plus its life is not counted). */
export function nadeView(n: { kind: NadeKind; at: number }, now: number): { phase: NadePhase; left: number } {
  const age = now - n.at
  const [pop, life, warn] = n.kind === 'smoke' ? [T.smokePop, T.smokeLife, T.smokeWarn] : n.kind === 'molotov' ? [T.firePop, T.fireLife, T.fireWarn] : [0, T.quick, 0]
  if (age < pop) return { phase: 'flying', left: (pop + life - age) / 1000 }
  const leftMs = pop + life - age
  if (leftMs <= 0) return { phase: 'gone', left: 0 }
  return { phase: warn > 0 && leftMs <= warn ? 'fading' : 'active', left: leftMs / 1000 }
}

/** Round length in ms for a game mode, null when the mode has no round clock. A guess: servers and practice can set their own. */
export function roundTimeFor(mode: string): number | null {
  switch (mode) {
    case '':
    case 'competitive':
    case 'premier':
      return T.roundCompetitive * 1000
    case 'casual':
      return T.roundCasual * 1000
    case 'scrimcomp2v2':
    case 'wingman':
      return T.roundWingman * 1000
    default:
      return mode === 'deathmatch' || mode === 'gungameprogressive' || mode === 'survival' ? null : T.roundCompetitive * 1000
  }
}

/** What the PC remembers to run the round clock. Local ms. */
export interface ClockTrack {
  roundStartedAt: number | null
  freezeStartedAt: number | null
  /** How long the last freeze time of this match lasted. Null until one has been seen whole. */
  lastFreezeMs: number | null
  /** The round length measured on this server (a round that ran out of time), null until one did. */
  roundMs: number | null
  /** A round that just ended: how long it ran, kept until the game names how it ended (the newest history entry). */
  ended: { ms: number; len: number; last: string } | null
}
export const NO_CLOCK: ClockTrack = { roundStartedAt: null, freezeStartedAt: null, lastFreezeMs: null, roundMs: null, ended: null }

type Seen = Pick<GameMe, 'map' | 'round' | 'roundPhase'> & { history?: string[] }

/**
 * Moves the clock on by one live state. The clock starts when the round phase becomes `live`; a freeze is only measured
 * when it was seen from its start. A round that ends on time (`ct_win_time`) teaches the real round length: both ends
 * reach the PC by the same path, so the delay cancels out.
 */
export function clockStep(t: ClockTrack, prev: Seen | null, cur: Seen, now: number): ClockTrack {
  if (!prev || prev.map !== cur.map) t = { ...NO_CLOCK, roundMs: t.roundMs }
  const hist = cur.history ?? []
  if (prev && prev.roundPhase === 'live' && cur.roundPhase === 'over' && t.roundStartedAt !== null) {
    const before = prev.history ?? []
    t = { ...t, ended: { ms: now - t.roundStartedAt, len: before.length, last: before.at(-1) ?? '' } }
  }
  if (t.ended && (hist.length !== t.ended.len || (hist.at(-1) ?? '') !== t.ended.last)) {
    const ms = t.ended.ms
    t = { ...t, ended: null, roundMs: hist.at(-1)?.endsWith('_time') && ms > 30_000 && ms < 600_000 ? ms : t.roundMs }
  }
  const phaseChanged = !prev || prev.roundPhase !== cur.roundPhase || prev.round !== cur.round || prev.map !== cur.map
  if (!phaseChanged) return t
  if (cur.roundPhase === 'freezetime') return { ...t, roundStartedAt: null, freezeStartedAt: prev ? now : null }
  if (cur.roundPhase === 'live') {
    // The very first state we see being live: the start is unknown, so no clock rather than a wrong one.
    const lastFreezeMs = t.freezeStartedAt !== null ? now - t.freezeStartedAt : t.lastFreezeMs
    return { ...t, roundStartedAt: prev ? now : null, freezeStartedAt: null, lastFreezeMs }
  }
  return { ...t, freezeStartedAt: null }
}

export interface ClockView {
  phase: 'freeze' | 'live' | 'over' | 'none'
  endsAt: number | null
}

/** The game's own countdown (spectators and GOTV only): its phase and when it ends, local ms. */
export interface Countdown {
  phase: string
  endsAt: number
  /** When it was heard (local ms): older than a few seconds it no longer counts. */
  at: number
}

/**
 * The clock the phone shows (times in this device's ms). The game's countdown wins when it is fresh; otherwise the round
 * started when it went live and lasts what this server's rounds were seen to last (or the mode's usual length).
 */
export function clockView(t: ClockTrack, me: Pick<GameMe, 'roundPhase' | 'mode' | 'bomb' | 'phase'>, cd?: Countdown | null, now = 0): ClockView {
  if (me.phase !== 'live') return { phase: 'none', endsAt: null }
  const exact = cd && now - cd.at < 3000 ? cd : null
  if (me.roundPhase === 'freezetime') {
    if (exact?.phase === 'freezetime') return { phase: 'freeze', endsAt: exact.endsAt }
    return { phase: 'freeze', endsAt: t.freezeStartedAt !== null && t.lastFreezeMs !== null ? t.freezeStartedAt + t.lastFreezeMs : null }
  }
  if (me.roundPhase === 'live') {
    if (exact?.phase === 'live' && !me.bomb) return { phase: 'live', endsAt: exact.endsAt }
    const len = t.roundMs ?? roundTimeFor(me.mode)
    // After the plant the round clock is over: the bomb clock takes its place.
    return { phase: 'live', endsAt: t.roundStartedAt !== null && len !== null && !me.bomb ? t.roundStartedAt + len : null }
  }
  return { phase: me.roundPhase === 'over' ? 'over' : 'none', endsAt: null }
}

/** "1:55" from milliseconds left (never below 0:00). */
export function mmss(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
