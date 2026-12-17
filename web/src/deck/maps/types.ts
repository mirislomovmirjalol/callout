// A map's radar: Valve's own overview image (web/public/radar, 1024 x 1024) and the numbers that place game units on it.
// px = (x - posX) / scale, py = (posY - y) / scale. Source: the game's overview files (resource/overviews/<map>.txt).
export interface MapDef {
  id: string
  name: string
  posX: number
  posY: number
  scale: number
  /** The radar image URL, '' when there is none (the view then fits itself to the dots). */
  img: string
  /** A second floor (Nuke, Train, Vertigo): its image, and the height (game z) below which a point is on it. */
  lower?: { img: string; belowZ: number }
  /** Where the spawns and bomb sites are, as fractions of the image (for labels). */
  spots: { t: 'A' | 'B' | 'CT' | 'T'; x: number; y: number }[]
  /** No radar: the view fits itself to the dots. */
  fit?: boolean
}
