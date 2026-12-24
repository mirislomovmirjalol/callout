// The shapes shared by the server (cloud/src/core/gsi.rs), the PC (lib/game/game.ts, lib/call/squad-game.ts, lib/phone/deck-host.ts)
// and the phone's Game tab (src/deck). See design/SPEC-game-tab.md.

/** One player's game state as the server sends it in `live` (and as a PC shares it with its room). */
export interface GameMe {
  map: string
  /** warmup | live | intermission | gameover | '' */
  phase: string
  round: number
  /** freezetime | live | over | '' */
  roundPhase: string
  /** planted | defused | exploded | '' */
  bomb: string
  team: 'CT' | 'T' | ''
  ct: number
  t: number
  health: number
  armor: number
  helmet: boolean
  defuseKit: boolean
  money: number
  /** 0..255, how flashed you are. */
  flashed: number
  roundKills: number
  roundDamage: number
  kills: number
  assists: number
  deaths: number
  mvps: number
  alive: boolean
  /** The weapon in hand, short name ("ak47", "awp", "knife"), and its clip and reserve. */
  weapon: string
  ammo: number
  reserve: number
  /** Primary and secondary short names, '' when none. */
  primary: string
  secondary: string
  /** Grenade short names, one entry per grenade. */
  grenades: string[]
  /** Last few round winners from this player's view: 'CT' | 'T', oldest first (for the loss bonus). */
  wins: ('CT' | 'T')[]
  /** map.mode: competitive | premier | casual | scrimcomp2v2 | deathmatch ... or ''. */
  mode: string
  /** The last 30 round results, oldest first, as the game names them: "ct_win_elimination", "t_win_bomb", "ct_win_defuse", "ct_win_time", "t_win_elimination". */
  history: string[]
  /** Server time (ms) of this state. */
  at: number
}

/** A position sample: game units, and yaw in degrees (0 = +x, counter-clockwise). */
export interface GamePos {
  x: number
  y: number
  z: number
  yaw: number
  at: number
}

/** Bomb clock, from the moment the round phase said planted. */
export interface GameBomb {
  /** Local ms when it was planted (as heard), and when it blows (planted + 40 s). */
  plantedAt: number
  blowsAt: number
  state: 'planted' | 'defused' | 'exploded'
}

/** One squad member on the phone: me or a teammate in the same Callout room who has CS2 connected. */
export interface SquadMember {
  id: string
  name: string
  /** Index into the teammate colours. */
  color: number
  me: boolean
  team: 'CT' | 'T' | ''
  alive: boolean
  health: number
  money: number
  primary: string
  /** Newest last, about the last 10 s at 3 per second. */
  trail: GamePos[]
  /** Where they died this round, if they did. */
  diedAt: GamePos | null
  /** Local ms of the newest data. */
  seen: number
}

export type NadeKind = 'smoke' | 'molotov' | 'flash' | 'he'

/** A grenade somebody on the squad threw this round. `at` is when it left the hand, in the PC's clock (ms). */
export interface DeckNade {
  id: string
  kind: NadeKind
  /** Where the thrower stood, and where they looked. */
  x: number
  y: number
  yaw: number
  at: number
  /** The thrower's colour index, and whether it is me. */
  color: number
  me: boolean
  /** False: where it was thrown from is not known (CS2 sends no position to players), so it is not drawn on the map. */
  placed?: boolean
}

/** The round clock. Times are in the PC's clock; the phone shifts them with `DeckGameState.now`. */
interface GameClock {
  phase: 'freeze' | 'live' | 'over' | 'none'
  /** When the freeze or the round ends (PC ms), null when unknown (first freeze of the match, no clock in this mode, or a plant). */
  endsAt: number | null
}

/** What the phone's Game tab gets, inside DeckState.game. */
export interface DeckGameState {
  me: GameMe
  squad: SquadMember[]
  bomb: GameBomb | null
  /** Seconds since the newest game data. */
  ago: number
  /** The PC's `Date.now()` when this was built. Every other time here (bomb, nades, clock) is in the PC's clock: the phone adds (its now - this) to them. */
  now?: number
  nades?: DeckNade[]
  clock?: GameClock
}
