// Voice positions, the live half: where everybody sits right now, from the session, the settings and the seat finder.
// The rules themselves are pure (positions-core.ts); this file only gathers their inputs.
import { featureStore, type FeatureSettings } from './features-settings'
import { placeAll, type Placement, type Teammate } from './positions-core'
import type { SessionState } from '@/lib/call/session-state'
import { createStore } from '@/lib/app/store'

/**
 * The seat finder's answer (seats.ts): the club's row from left to right by sound, me included, or null.
 *  off        fewer than 3 people in the club with me (nothing to order), or positions are off
 *  listening  collecting: somebody has to talk for a while before seats can be told apart
 *  found      the row is known (up to a mirror: "Flip sides" fixes that)
 */
export interface SeatState {
  row: string[] | null
  status: 'off' | 'listening' | 'found'
}

export const seatStore = createStore<SeatState>({ row: null, status: 'off' })

/** Everybody in my channel, with whether they are on my local network (the same club). */
function teammatesOf(state: SessionState): Teammate[] {
  return state.peers.map((p) => ({ id: p.id, name: p.name, lan: p.type === 'lan' }))
}

/** Me as the server knows me (the cleaned name every PC sorts by). */
export function meOf(state: SessionState): Teammate {
  const id = state.selfId ?? ''
  const mine = state.channels.flatMap((c) => c.members).find((m) => m.id === id)
  return { id, name: mine?.name ?? state.name, lan: true }
}

export function placementOf(state: SessionState, f: FeatureSettings = featureStore.get(), row: string[] | null = seatStore.get().row): Placement {
  return placeAll(teammatesOf(state), meOf(state), { saved: f.positionMap, sides: f.sides, row })
}
