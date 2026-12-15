import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useMotionValue, type MotionValue } from 'motion/react'
import type { Store } from './store'

/**
 * Select from a store with a custom equality check, so a component only re-renders when what it shows changed.
 * The selector may build new objects: the previous result is reused while `isEqual` says nothing changed.
 */
export function useSelect<T, S>(store: Store<T>, selector: (state: T) => S, isEqual: (a: S, b: S) => boolean = Object.is): S {
  const cache = useRef<{ state: T; value: S } | null>(null)
  const getSnapshot = () => {
    const state = store.get()
    const prev = cache.current
    if (prev && prev.state === state) return prev.value
    const value = selector(state)
    if (prev && isEqual(prev.value, value)) {
      cache.current = { state, value: prev.value }
      return prev.value
    }
    cache.current = { state, value }
    return value
  }
  return useSyncExternalStore(store.subscribe, getSnapshot)
}

/**
 * A MotionValue kept in sync with a number derived from a store, without ever re-rendering React.
 * Fast signals (audio levels) drive transforms through this instead of through state.
 */
export function useStoreMotionValue<T>(store: Store<T>, read: (state: T) => number): MotionValue<number> {
  const value = useMotionValue(read(store.get()))
  const reader = useRef(read)
  reader.current = read
  useEffect(() => {
    value.set(reader.current(store.get()))
    return store.subscribe(() => {
      const next = reader.current(store.get())
      if (next !== value.get()) value.set(next)
    })
  }, [store, value])
  return value
}

/** Shallow equality for arrays of primitives. */
export function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

/** Shallow equality for flat objects. */
export function sameFields<T extends object>(a: T, b: T): boolean {
  if (a === b) return true
  const keys = Object.keys(a) as Array<keyof T>
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((k) => Object.is(a[k], b[k]))
}

// ---- render probe (UI performance check) ---------------------------------------------------

declare global {
  interface Window {
    /** Render counts per component, for checking that audio levels never re-render the room. */
    __calloutRenders?: Record<string, number>
  }
}

/** Counts one commit of the calling component. Costs one object write; read it from `window.__calloutRenders`. */
export function useRenderProbe(name: string) {
  useEffect(() => {
    const counts = (window.__calloutRenders ??= {})
    counts[name] = (counts[name] ?? 0) + 1
  })
}
