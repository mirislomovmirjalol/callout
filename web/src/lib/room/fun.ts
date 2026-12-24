// What the chat tools draw over the people: quick words and their pop, and the pick ring. Only the state lives here
// (small, in the app's first chunks); the drawing is components/fun/FunLayer.tsx, loaded when there is something to draw.
import { createStore } from '@/lib/app/store'

export interface Pop {
  key: number
  /** The message's sender and the person it is for (connection ids). */
  from: string
  fromName: string
  to: string
  word: string
}

export interface FunState {
  /** The person whose quick words are open. */
  words: string | null
  pops: Pop[]
  /** The pick ring on screen. `landed`: it has stopped, the chat may say who. */
  pick: { key: number; to: string; landed: boolean } | null
}

export const funStore = createStore<FunState>({ words: null, pops: [], pick: null })

const POP_MS = 2200
const HOLD_MS = 420
/** A finger that moves this far is scrolling, not holding. */
const SLOP = 10

export function addPop(pop: Pop) {
  funStore.set((s) => ({ ...s, pops: [...s.pops, pop].slice(-12) }))
  window.setTimeout(() => funStore.set((s) => ({ ...s, pops: s.pops.filter((p) => p.key !== pop.key) })), POP_MS)
}

export function landPick(key: number) {
  funStore.set((s) => (s.pick?.key === key && !s.pick.landed ? { ...s, pick: { ...s.pick, landed: true } } : s))
}

export function endPick(key: number) {
  funStore.set((s) => (s.pick?.key === key ? { ...s, pick: null } : s))
}

export function startPick(key: number, to: string) {
  funStore.patch({ pick: { key, to, landed: false } })
  // The ring lives in the room. On another page nothing would ever land or clear it.
  window.setTimeout(() => landPick(key), 3500)
  window.setTimeout(() => endPick(key), 6500)
}

const openWords = (id: string) => funStore.patch({ words: id })
export const closeWords = () => funStore.patch({ words: null })
export const resetFun = () => funStore.set({ words: null, pops: [], pick: null })

let timer = 0
let held = false
let from = { x: 0, y: 0 }
const cancel = () => window.clearTimeout(timer)

/**
 * Hold a teammate's circle (touch or pen), or right-click it: their quick words. A hold is not also a tap: ask
 * `wasHeld()` in the click handler.
 */
export function holdFor(id: string) {
  return {
    onPointerDown: (e: { pointerType: string; clientX: number; clientY: number }) => {
      held = false
      cancel()
      if (e.pointerType === 'mouse') return
      from = { x: e.clientX, y: e.clientY }
      timer = window.setTimeout(() => {
        held = true
        openWords(id)
      }, HOLD_MS)
    },
    onPointerMove: (e: { clientX: number; clientY: number }) => {
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: { preventDefault(): void }) => {
      e.preventDefault()
      cancel()
      openWords(id)
    },
  }
}

export function wasHeld(): boolean {
  const was = held
  held = false
  return was
}
