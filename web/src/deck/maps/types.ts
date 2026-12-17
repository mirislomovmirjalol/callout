// A simplified map for the squad view. Everything here is our own drawing, in the 1024 x 1024 grid of the game's overview
// (recognisable, not exact). `posX`, `posY`, `scale` are the game's overview numbers: px = (x - posX) / scale, py = (posY - y) / scale.
export type Pt = [number, number]
/** A corridor: a thick line with round ends. */
export interface Lane {
  p: Pt[]
  w: number
}
export interface MapLabel {
  t: string
  x: number
  y: number
  /** Bomb sites and spawns are drawn larger. */
  big?: boolean
}
export interface MapDef {
  id: string
  name: string
  posX: number
  posY: number
  scale: number
  lanes: Lane[]
  /** Open areas: x, y, width, height. */
  rooms: [number, number, number, number][]
  labels: MapLabel[]
  /** No known overview: the view fits itself to the dots. */
  fit?: boolean
}
