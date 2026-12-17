// The Active Duty maps with Valve's radar images (web/public/radar/<id>.webp, <id>_lower.webp).
import type { MapDef } from './types'

export type { MapDef } from './types'

const R = (f: string) => `/radar/${f}.webp`
type Spot = MapDef['spots'][number]
const spots = (ct: [number, number], t: [number, number], a: [number, number], b: [number, number]): Spot[] => [
  { t: 'CT', x: ct[0], y: ct[1] },
  { t: 'T', x: t[0], y: t[1] },
  { t: 'A', x: a[0], y: a[1] },
  { t: 'B', x: b[0], y: b[1] },
]

const LIST: MapDef[] = [
  { id: 'de_mirage', name: 'Mirage', posX: -3230, posY: 1713, scale: 5, img: R('de_mirage'), spots: spots([0.28, 0.7], [0.87, 0.36], [0.54, 0.76], [0.23, 0.28]) },
  { id: 'de_inferno', name: 'Inferno', posX: -2087, posY: 3870, scale: 4.9, img: R('de_inferno'), spots: spots([0.9, 0.35], [0.1, 0.67], [0.81, 0.69], [0.49, 0.22]) },
  { id: 'de_dust2', name: 'Dust II', posX: -2476, posY: 3239, scale: 4.4, img: R('de_dust2'), spots: spots([0.62, 0.21], [0.39, 0.91], [0.8, 0.16], [0.21, 0.12]) },
  { id: 'de_nuke', name: 'Nuke', posX: -3453, posY: 2887, scale: 7, img: R('de_nuke'), lower: { img: R('de_nuke_lower'), belowZ: -495 }, spots: spots([0.82, 0.45], [0.19, 0.54], [0.58, 0.48], [0.58, 0.58]) },
  { id: 'de_ancient', name: 'Ancient', posX: -2953, posY: 2164, scale: 5, img: R('de_ancient'), spots: spots([0.51, 0.17], [0.485, 0.87], [0.31, 0.25], [0.8, 0.4]) },
  { id: 'de_anubis', name: 'Anubis', posX: -2796, posY: 3328, scale: 5.22, img: R('de_anubis'), spots: [{ t: 'CT', x: 0.61, y: 0.22 }, { t: 'T', x: 0.58, y: 0.93 }] },
  { id: 'de_train', name: 'Train', posX: -2308, posY: 2078, scale: 4.082077, img: R('de_train'), lower: { img: R('de_train_lower'), belowZ: -50 }, spots: spots([0.86, 0.77], [0.12, 0.25], [0.63, 0.49], [0.52, 0.76]) },
  { id: 'de_overpass', name: 'Overpass', posX: -4831, posY: 1781, scale: 5.2, img: R('de_overpass'), spots: spots([0.49, 0.2], [0.66, 0.93], [0.55, 0.23], [0.7, 0.31]) },
  { id: 'de_vertigo', name: 'Vertigo', posX: -3168, posY: 1762, scale: 4, img: R('de_vertigo'), lower: { img: R('de_vertigo_lower'), belowZ: 11700 }, spots: spots([0.54, 0.25], [0.2, 0.75], [0.705, 0.585], [0.222, 0.223]) },
  // Other official maps (reserve, hostage, newer community picks). Transforms from the game's overview files, in the 1024 grid.
  { id: 'de_dust', name: 'Dust', posX: -2850, posY: 4073, scale: 6, img: R('de_dust'), spots: [] },
  { id: 'de_cache', name: 'Cache', posX: -2000, posY: 3250, scale: 5.5, img: R('de_cache'), spots: [] },
  { id: 'de_cbble', name: 'Cobblestone', posX: -3615, posY: 2712, scale: 4.724792, img: R('de_cbble'), spots: [] },
  { id: 'de_boulder', name: 'Boulder', posX: -3273.4917, posY: 2930.2207, scale: 2.8491137, img: R('de_boulder'), lower: { img: R('de_boulder_lower'), belowZ: 62.757324 }, spots: [] },
  { id: 'de_debris', name: 'Debris', posX: -3015.2393, posY: 2919.2393, scale: 1.9445695, img: R('de_debris'), spots: [] },
  { id: 'de_eldorado', name: 'Eldorado', posX: -3548.6814, posY: 2571.1816, scale: 2.0656068, img: R('de_eldorado'), spots: [] },
  { id: 'de_fachwerk', name: 'Fachwerk', posX: -2311.0767, posY: 2874.6204, scale: 2.5537856, img: R('de_fachwerk'), spots: [] },
  { id: 'de_poseidon', name: 'Poseidon', posX: -1046.3943, posY: 1166.3942, scale: 3.0124886, img: R('de_poseidon'), spots: [] },
  { id: 'cs_office', name: 'Office', posX: -1838, posY: 1858, scale: 4.1, img: R('cs_office'), spots: [] },
  { id: 'cs_italy', name: 'Italy', posX: -2647, posY: 2592, scale: 4.6, img: R('cs_italy'), spots: [] },
  { id: 'cs_shelter', name: 'Shelter', posX: -3448.7712, posY: 3805.3228, scale: 3.311857, img: R('cs_shelter'), spots: [] },
]

/** Every map with a radar: the 9 Active Duty maps first (ACTIVE), then the rest. */
export const ACTIVE = 9
export const MAPS: readonly MapDef[] = LIST

/** No radar for this map: a plain grid, and the view fits itself to where the squad is. */
export const GRID: MapDef = { id: '', name: 'Map', posX: 0, posY: 0, scale: 1, img: '', spots: [], fit: true }

const BY_ID: Record<string, MapDef> = Object.fromEntries(LIST.map((m) => [m.id, m]))

/** The map for a game's map name ("de_mirage"), or the grid. */
export function mapFor(name: string): MapDef {
  return BY_ID[name.trim().toLowerCase()] ?? { ...GRID, name: name.replace(/^de_/, '') || 'Map' }
}

/** Which floor a point is on: 'lower' only on maps with a second floor and below its cut. */
export function floorOf(m: MapDef, z: number): 'upper' | 'lower' {
  return m.lower && z < m.lower.belowZ ? 'lower' : 'upper'
}
