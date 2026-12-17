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

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
}

/** A name as a slug: lower case, Cyrillic as Uzbek Latin, no apostrophes, words joined by hyphens, at most 30 characters. */
export function slugify(text: string): string {
  const latin = [...text.toLowerCase().normalize('NFC')]
    .map((ch) => CYRILLIC[ch] ?? ch)
    .join('')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u02bb\u02bc\u02b9`'\u00b4]/g, '')
  return latin
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '')
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
/** The id of a new room: the name as a slug and a random end, so nobody lands in a stranger's room by using the same name. */
export function roomEnd(random: (n: number) => number = (n) => Math.floor(Math.random() * n)): string {
  const pick = () => ALPHABET[random(ALPHABET.length)]
  let tail = ''
  while (tail.length < 3) tail += pick()
  if (/^[0-9]{3}$/.test(tail)) tail = tail.slice(0, 2) + 'k'
  return `${String(2 + random(8))}${tail}`
}

export function newRoomId(name: string, random?: (n: number) => number): string {
  return `${slugify(name) || 'room'}-${roomEnd(random)}`
}
