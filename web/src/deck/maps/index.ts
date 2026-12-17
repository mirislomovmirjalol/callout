import { ancient } from './de_ancient'
import { anubis } from './de_anubis'
import { dust2 } from './de_dust2'
import { inferno } from './de_inferno'
import { mirage } from './de_mirage'
import { nuke } from './de_nuke'
import { train } from './de_train'
import type { MapDef } from './types'

export type { MapDef } from './types'

/** No outline for this map: a plain grid, and the view fits itself to where the squad is. */
export const GRID: MapDef = { id: '', name: 'Map', posX: 0, posY: 0, scale: 1, lanes: [], rooms: [], labels: [], fit: true }

const MAPS: Record<string, MapDef> = Object.fromEntries([mirage, inferno, dust2, nuke, ancient, anubis, train].map((m) => [m.id, m]))

/** The map for a game's map name ("de_mirage"), or the grid. */
export function mapFor(name: string): MapDef {
  return MAPS[name.trim().toLowerCase()] ?? { ...GRID, name: name.replace(/^de_/, '') || 'Map' }
}
