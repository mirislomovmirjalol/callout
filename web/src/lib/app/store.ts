import { useSyncExternalStore } from 'react'

/** Minimal external store: one immutable snapshot, replaced on every change. */
export interface Store<T> {
  get(): T
  set(next: T | ((prev: T) => T)): void
  patch(partial: Partial<T>): void
  subscribe(listener: () => void): () => void
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial
  const listeners = new Set<() => void>()
  const set: Store<T>['set'] = (next) => {
    const value = typeof next === 'function' ? next(state) : next
    if (value === state) return
    state = value
    listeners.forEach((l) => l())
  }
  return {
    get: () => state,
    set,
    patch: (partial) => {
      const keys = Object.keys(partial) as Array<keyof T>
      if (keys.every((k) => Object.is(state[k], partial[k]))) return
      set({ ...state, ...partial })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Subscribe to a store; the selector must return a primitive or a stable reference. */
export function useStore<T, S>(store: Store<T>, selector: (state: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()))
}
