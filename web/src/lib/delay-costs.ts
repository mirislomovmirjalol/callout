// What each part of your voice's trip costs, in ms, for the Delay page in Settings. Every figure is a named constant
// here, so the page never carries a number of its own. The first two are measured and live next to the audio code
// (lib/audio.ts); this file only gives them the names the page uses and adds up the parts.
import { GATE_LOOKAHEAD_MS, SUPPRESSION_LATENCY_MS, gateLookaheadMs } from './audio'
import type { Suppression } from './settings'

/** The noise filter's delay by filter (Off and Browser add none we can see). */
export const NOISE_FILTER_MS: Record<Suppression, number> = SUPPRESSION_LATENCY_MS
/** The gate's look-ahead in Voice mode. Instant gate turns it off. */
export const GATE_MS = GATE_LOOKAHEAD_MS
/** Voice positions (the left and right placing of friends). An ESTIMATE, not a measurement: the lead sets the measured
    value when it is known. The settings copy says "about 15 ms". */
export const POSITIONS_MS = 15
/** What "Smallest audio buffer" gives back on the speakers' side ("About 15 ms faster"). */
export const SMALL_BUFFER_SAVES_MS = 15

export interface DelayInput {
  suppression: Suppression
  /** Voice mode: the gate is in the path. */
  gate: boolean
  instantGate: boolean
  /** Voice positions are on and somebody is there to place. */
  positions: boolean
  /** The audio device's own delay, measured; null while it is being measured. */
  speakers: number | null
}

export interface DelayParts {
  noise: number
  gate: number
  positions: number
  speakers: number | null
  /** The sum, or null until the speakers are measured. */
  total: number | null
}

/** What adds delay before your voice leaves you and after it arrives, from your settings. */
export function delayParts(i: DelayInput): DelayParts {
  const noise = NOISE_FILTER_MS[i.suppression]
  const gate = i.gate ? gateLookaheadMs(i.instantGate) : 0
  const positions = i.positions ? POSITIONS_MS : 0
  return { noise, gate, positions, speakers: i.speakers, total: i.speakers === null ? null : noise + gate + positions + i.speakers }
}
