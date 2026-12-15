import { useSyncExternalStore } from 'react'

/** Live `matchMedia` result, e.g. `useMediaQuery('(min-width: 640px)')`. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', notify)
      return () => list.removeEventListener('change', notify)
    },
    () => window.matchMedia(query).matches,
  )
}
