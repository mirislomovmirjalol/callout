import { createStore, useStore } from './store'

/**
 * Your own circle colour. The server hands it out per room, so the last one seen in a room is kept
 * here and used on Home and in the rail: one colour for you everywhere.
 */
const KEY = 'callout.me.color.v1'

function load(): number {
  try {
    const n = Number(localStorage.getItem(KEY))
    return Number.isInteger(n) && n >= 0 ? n : 0
  } catch {
    return 0
  }
}

const store = createStore({ color: load() })

export function rememberMyColor(color: number) {
  if (color === store.get().color) return
  store.patch({ color })
  try {
    localStorage.setItem(KEY, String(color))
  } catch {
    // storage may be unavailable
  }
}

export const useMyColor = () => useStore(store, (s) => s.color)
