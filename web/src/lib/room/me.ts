import tokens from '@shared/tokens.json'
import { createStore, useStore } from '@/lib/app/store'

/**
 * Your own circle colour. The server hands it out per room, so the last one seen in a room is kept
 * here and used on Home and in the rail: one colour for you everywhere.
 */
const KEY = 'callout.me.color.v1'

/** A device that has never joined picks its colour once and sends it with every join, so the server gives that colour
 *  (when free) and the circle never changes on the first join. */
function load(): number {
  try {
    const stored = localStorage.getItem(KEY)
    const n = Number(stored)
    if (stored !== null && Number.isInteger(n) && n >= 0) return n
    const first = Math.floor(Math.random() * tokens.people.length)
    localStorage.setItem(KEY, String(first))
    return first
  } catch {
    return Math.floor(Math.random() * tokens.people.length)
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

export const getMyColor = () => store.get().color
export const subscribeMyColor = (listener: () => void) => store.subscribe(listener)
export const useMyColor = () => useStore(store, (s) => s.color)
