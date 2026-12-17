// STUB: replaced by clip-rec.
import { createStore } from './store'

export interface GameLive {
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
export type GameEvent =
  | { ev: 'live' } & GameLive
  | { ev: 'death'; round: number; map: string; at: number }
  | { ev: 'kill'; round: number; roundKills: number; headshot: boolean }
  | { ev: 'round'; round: number; winner: string; won: boolean; roundKills: number }
  | { ev: 'map'; map: string; phase: string }

export interface GameState {
  live?: GameLive
  last?: GameEvent
  /** When the last message from the game arrived (ms). */
  lastSeen?: number
}
export const gameStore = createStore<GameState>({})
export function onGame(_cb: (ev: GameEvent) => void): () => void {
  return () => undefined
}
