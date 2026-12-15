import { GLYPHS, OBJECT_COLORS, roomLook, type GlyphName, type ObjectColor, type RoomLook } from './identity'
import { accountStore } from './account'
import { createStore, useStore } from './store'

/** Spaces the user has joined on this device, newest first. */
export interface RecentSpace {
  space: string
  /** ms since epoch of the last join. */
  at: number
  /** Nickname used last time. */
  name: string
  /** The room's own colour and glyph on this device: hashed from the name, or chosen, never changed after. */
  color: ObjectColor
  glyph: GlyphName
}

const KEY = 'callout.recent.v1'

/** The wanted colour if no saved room has it, else the next free one. */
function freeColor(want: ObjectColor, others: readonly RecentSpace[]): ObjectColor {
  const taken = new Set(others.map((r) => r.color))
  const start = OBJECT_COLORS.indexOf(want)
  for (let i = 0; i < OBJECT_COLORS.length; i++) {
    const c = OBJECT_COLORS[(start + i) % OBJECT_COLORS.length]
    if (!taken.has(c)) return c
  }
  return want
}
const MAX = 8

function load(): RecentSpace[] {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (r): r is RecentSpace =>
          typeof r === 'object' &&
          r !== null &&
          typeof (r as RecentSpace).space === 'string' &&
          typeof (r as RecentSpace).at === 'number',
      )
      .slice(0, MAX)
      .reduceRight<RecentSpace[]>((done, r) => {
        // Oldest first, so an older room keeps its hashed colour and a newer one moves on a clash.
        const raw = r as Partial<RecentSpace>
        const color = OBJECT_COLORS.includes(raw.color as ObjectColor) ? (raw.color as ObjectColor) : freeColor(roomLook(r.space).color, done)
        const glyph = GLYPHS.includes(raw.glyph as GlyphName) ? (raw.glyph as GlyphName) : roomLook(r.space).glyph
        done.unshift({ space: r.space, at: r.at, name: typeof r.name === 'string' ? r.name : '', color, glyph })
        return done
      }, [])
  } catch {
    return []
  }
}

const store = createStore<{ list: RecentSpace[] }>({ list: load() })

store.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(store.get().list))
  } catch {
    // storage may be unavailable; the list then lasts for the session only
  }
})

/** Saves a join. A room already saved keeps its look; a new one takes `look` or its hashed one, moved to a free colour on a clash. */
export function addRecent(space: string, name: string, look?: RoomLook) {
  const list = store.get().list
  const old = list.find((r) => r.space === space)
  const rest = list.filter((r) => r.space !== space)
  const base = look ?? roomLook(space)
  const entry: RecentSpace = old
    ? { ...old, name, at: Date.now() }
    : { space, name, at: Date.now(), glyph: base.glyph, color: look ? look.color : freeColor(base.color, rest) }
  store.patch({ list: [entry, ...rest].slice(0, MAX) })
}

/** A colour for a room about to be saved: the wanted one, or the next free one. */
export const freeRoomColor = (want: ObjectColor): ObjectColor => freeColor(want, store.get().list)

/** The look of a room right now (for the phone page): the saved one, else the hashed one. */
export function getRoomLook(space: string): RoomLook {
  const squad = accountStore.get().squads.find((q) => q.room === space)
  if (squad) return { color: squad.color, glyph: squad.glyph }
  const saved = store.get().list.find((r) => r.space === space)
  return saved ? { color: saved.color, glyph: saved.glyph } : roomLook(space)
}

/** The look of a room: the saved one, else the hashed one. */
export function useRoomLook(space: string): RoomLook {
  const squad = useStore(accountStore, (s) => s.squads.find((q) => q.room === space))
  const color = useStore(store, (s) => s.list.find((r) => r.space === space)?.color)
  const glyph = useStore(store, (s) => s.list.find((r) => r.space === space)?.glyph)
  const h = roomLook(space)
  if (squad) return { color: squad.color, glyph: squad.glyph }
  return { color: color ?? h.color, glyph: glyph ?? h.glyph }
}

export function removeRecent(space: string) {
  store.patch({ list: store.get().list.filter((r) => r.space !== space) })
}

export function useRecent(): RecentSpace[] {
  return useStore(store, (s) => s.list)
}

/** "just now", "5 min ago", "yesterday", "3 days ago". */
export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d === 1) return 'yesterday'
  if (d < 14) return `${d} days ago`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
