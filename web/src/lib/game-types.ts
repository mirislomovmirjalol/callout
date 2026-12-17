// The shapes shared by the server (cloud/src/core/gsi.rs), the PC (lib/game.ts, lib/squad-game.ts, lib/deck-host.ts)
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

/** What the phone's Game tab gets, inside DeckState.game. */
export interface DeckGameState {
  me: GameMe
  squad: SquadMember[]
  bomb: GameBomb | null
  /** Seconds since the newest game data. */
  ago: number
}
