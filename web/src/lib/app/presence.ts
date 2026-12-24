import { useEffect, useMemo, useRef, useState } from 'react'
import { reducedMotion } from './spring'

export interface Present<T> {
  item: T
  /** Gone from the list but kept on screen for a moment so it can leave with a motion. */
  leaving: boolean
}

/**
 * A list that keeps what just left for `ms`, flagged `leaving`, at the place it had. Render it with the flag
 * (scale and fade out) and the entry is dropped once the motion is over. Reduced motion drops it at once.
 * The leaver is worked out while rendering, so its component is never unmounted in between and keeps its state.
 */
export function usePresence<T extends { id: string }>(items: readonly T[], ms = 260): Array<Present<T>> {
  const ghosts = useRef(new Map<string, { item: T; index: number; until: number }>())
  const prev = useRef<readonly T[]>(items)
  const prevKey = useRef('')
  const [, wake] = useState(0)
  const key = items.map((i) => i.id).join(',')

  if (prevKey.current !== key) {
    const now = new Set(items.map((i) => i.id))
    if (prevKey.current !== '' || prev.current.length) {
      prev.current.forEach((item, index) => {
        if (!now.has(item.id) && !ghosts.current.has(item.id) && !reducedMotion()) ghosts.current.set(item.id, { item, index, until: Date.now() + ms })
      })
    }
    now.forEach((id) => ghosts.current.delete(id))
    prev.current = items
    prevKey.current = key
  }
  const t = Date.now()
  ghosts.current.forEach((g, id) => g.until <= t && ghosts.current.delete(id))

  useEffect(() => {
    if (!ghosts.current.size) return
    const next = Math.min(...[...ghosts.current.values()].map((g) => g.until))
    const h = window.setTimeout(() => wake((n) => n + 1), Math.max(0, next - Date.now()) + 10)
    return () => window.clearTimeout(h)
  })

  return useMemo(() => {
    const out: Array<Present<T>> = items.map((item) => ({ item, leaving: false }))
    ;[...ghosts.current.values()]
      .sort((a, b) => a.index - b.index)
      .forEach((g) => out.splice(Math.min(g.index, out.length), 0, { item: g.item, leaving: true }))
    return out
    // ghosts is a ref that changes with `key` and with time (wake)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, key, t])
}
