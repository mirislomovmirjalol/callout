import { createStore, useStore } from './store'

/** Spaces the user has joined on this device, newest first. */
export interface RecentSpace {
  space: string
  /** ms since epoch of the last join. */
  at: number
  /** Nickname used last time. */
  name: string
}

const KEY = 'callout.recent.v1'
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
      .map((r) => ({ space: r.space, at: r.at, name: typeof r.name === 'string' ? r.name : '' }))
      .slice(0, MAX)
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

export function addRecent(space: string, name: string) {
  const rest = store.get().list.filter((r) => r.space !== space)
  store.patch({ list: [{ space, name, at: Date.now() }, ...rest].slice(0, MAX) })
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
