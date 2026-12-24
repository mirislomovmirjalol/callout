import { useMemo, useRef } from 'react'
import type { Store } from '@/lib/app/store'

/** A live number (a voice level) that components read without re-rendering. */
export interface Level {
  get(): number
  on(event: 'change', listener: () => void): () => void
}

/** Mic level in dBFS mapped onto 0..1. */
export const fromDb = (db: number) => Math.min(1, Math.max(0, (db + 60) / 45))

/** A Level kept in sync with a store. `key` says when the reader means something else (another person). */
export function useStoreLevel<T>(store: Store<T>, read: (state: T) => number, key: string): Level {
  const latest = useRef(read)
  latest.current = read
  return useMemo(
    () => ({
      get: () => latest.current(store.get()),
      on: (_event: 'change', listener: () => void) => store.subscribe(listener),
    }),
    // `key` stands for the reader
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, key],
  )
}
