import { GLYPHS, OBJECT_COLORS, roomLook, type GlyphName, type ObjectColor, type RoomLook } from './identity'
import { accountStore } from '@/lib/account/account'
import { createStore, useStore } from '@/lib/app/store'
import { t } from '@/lib/i18n'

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

/** A room taken off the list is remembered for a while, so syncing does not bring it back from another device. */
export interface Removed {
  space: string
  at: number
}
const GONE_KEY = 'callout.recent.gone.v1'
function loadGone(): Removed[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(GONE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((r): r is Removed => typeof r?.space === 'string' && typeof r?.at === 'number').slice(0, 40)
  } catch {
    return []
  }
}

const store = createStore<{ list: RecentSpace[]; gone: Removed[] }>({ list: load(), gone: loadGone() })

store.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(store.get().list))
    localStorage.setItem(GONE_KEY, JSON.stringify(store.get().gone))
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
  store.patch({ list: [entry, ...rest].slice(0, MAX), gone: store.get().gone.filter((g) => g.space !== space) })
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
  const { list, gone } = store.get()
  store.patch({ list: list.filter((r) => r.space !== space), gone: [{ space, at: Date.now() }, ...gone.filter((g) => g.space !== space)].slice(0, 40) })
}

/** Everything sync needs of the saved rooms: the rooms, and the ones that were removed. Squad rooms come with the account. */
export function recentSnapshot(): { list: RecentSpace[]; gone: Removed[] } {
  const { list, gone } = store.get()
  return { list, gone }
}

/** Takes over a merged list from sync, without making a removal of its own. */
export function replaceRecent(list: RecentSpace[], gone: Removed[]) {
  store.patch({ list: list.slice(0, MAX), gone: gone.slice(0, 40) })
}

/** This device forgets every room (a club PC that signed out). */
export function forgetRecent() {
  store.patch({ list: [], gone: [] })
}

/** The look and name of a saved room by name, for places that need to know if it is saved. */
export const subscribeRecent = (fn: () => void) => store.subscribe(fn)

export function useRecent(): RecentSpace[] {
  return useStore(store, (s) => s.list)
}

/** "just now", "5 min ago", "yesterday", "3 days ago". */
export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return t('just now')
  const m = Math.round(s / 60)
  if (m < 60) return t('{n} min ago', { n: m })
  const h = Math.round(m / 60)
  if (h < 24) return t('{n} h ago', { n: h })
  const d = Math.round(h / 24)
  if (d === 1) return t('yesterday')
  if (d < 14) return t('{n} days ago', { n: d })
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
