// Until accounts exist, a room's colour and glyph come from its name and a person's glyph from theirs.
// Same name, same look, on every device. A person's colour is not derived here: the server hands it out.

export const OBJECT_COLORS = ['blue', 'green', 'orange', 'red', 'violet', 'teal', 'pink', 'gold', 'graphite'] as const
export type ObjectColor = (typeof OBJECT_COLORS)[number]

export const GLYPHS = ['bolt', 'moon', 'flame', 'leaf', 'star', 'crown', 'ghost', 'wave'] as const
export type GlyphName = (typeof GLYPHS)[number]

/** FNV-1a, 32 bit. */
function hash(text: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0
  for (const ch of text.toLowerCase()) {
    h ^= ch.codePointAt(0) ?? 0
    h = Math.imul(h, 0x01000193) >>> 0
  }
  // FNV alone leaves short names clustered after a modulo: mix the bits once more.
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

export interface RoomLook {
  color: ObjectColor
  glyph: GlyphName
}

export function roomLook(space: string): RoomLook {
  return {
    color: OBJECT_COLORS[hash(space) % OBJECT_COLORS.length],
    glyph: GLYPHS[hash(space, 0x9e3779b1) % GLYPHS.length],
  }
}

export const personGlyph = (name: string): GlyphName => GLYPHS[hash(name.trim(), 0x2545f491) % GLYPHS.length]

export const colorVar = (color: ObjectColor) => `var(--c-${color})`

/** A squad's room is `sq-<id>`; its real name comes from the server and is registered here. */
export const roomOfSquad = (id: string) => `sq-${id}`
const squadTitles = new Map<string, string>()
export function registerSquadTitle(space: string, name: string) {
  squadTitles.set(space, name)
}

/** The random end of a room made here: "-7kx3", a dash, a digit, three more, never all digits (so "team-2024" is a name). */
const END = /-\d(?![0-9]{3}$)[0-9a-z]{3}$/

/** "evening-squad-7kx3" and "evening-squad" are both "Evening squad". The space name is a slug, the card shows it as a title. */
export function spaceTitle(space: string): string {
  const squad = squadTitles.get(space)
  if (squad) return squad
  const words = space.replace(END, '').replace(/-+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : space
}
