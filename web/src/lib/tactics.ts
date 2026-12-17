// The tactics board's state and wire. Both the PC app (through the room socket, session.ts) and the phone deck
// (its own socket to the same Space object, deck/client.ts) feed `handleTac` and hand `tacConnected` a send function.
// The server (cloud/src/core/tac.rs) keeps the board per map and relays every change to everyone else.
import { createStore } from './store'
import { MAX_POINTS, type Stroke } from './tactics-core'

interface TacState {
  /** Finished strokes per board key. */
  boards: Record<string, Stroke[]>
  /** Strokes other people are drawing right now, by `from:id`. */
  live: Record<string, { key: string; s: Stroke; at: number }>
  /** Bumped on every (re)connect so a board asks for what it missed. */
  epoch: number
}

export const tac = createStore<TacState>({ boards: {}, live: {}, epoch: 0 })

type Send = (m: Record<string, unknown>) => boolean
let send: Send | null = null
/** Strokes I finished, per board, oldest first: what Undo takes back. */
const mine = new Map<string, string[]>()
const LIVE_MS = 5000

/** The room socket (or the phone's socket) is open: use `fn` to send, and let boards ask for their strokes. */
export function tacConnected(fn: Send | null) {
  send = fn
  if (fn) tac.patch({ epoch: tac.get().epoch + 1 })
}

export interface TacMessage {
  op: string
  m: string
  from?: string
  s?: Stroke
  id?: string
  strokes?: Stroke[]
}

const sane = (s: unknown): s is Stroke => !!s && typeof (s as Stroke).id === 'string' && Array.isArray((s as Stroke).p) && (s as Stroke).p.length <= MAX_POINTS * 2

export function handleTac(msg: TacMessage) {
  const st = tac.get()
  const key = msg.m
  if (typeof key !== 'string') return
  const list = st.boards[key] ?? []
  const live = { ...st.live }
  const now = Date.now()
  for (const k of Object.keys(live)) if (now - live[k].at > LIVE_MS) delete live[k]
  switch (msg.op) {
    case 'live':
      if (!sane(msg.s)) return
      live[`${msg.from}:${msg.s.id}`] = { key, s: msg.s, at: now }
      tac.set({ ...st, live })
      return
    case 'add': {
      if (!sane(msg.s)) return
      delete live[`${msg.from}:${msg.s.id}`]
      tac.set({ ...st, live, boards: { ...st.boards, [key]: [...list.filter((x) => x.id !== msg.s!.id), msg.s] } })
      return
    }
    case 'del':
      tac.set({ ...st, live, boards: { ...st.boards, [key]: list.filter((x) => x.id !== msg.id) } })
      return
    case 'clear':
      tac.set({ ...st, live, boards: { ...st.boards, [key]: [] } })
      return
    case 'board':
      if (Array.isArray(msg.strokes)) tac.set({ ...st, live, boards: { ...st.boards, [key]: msg.strokes.filter(sane) } })
  }
}

export function requestBoard(key: string) {
  send?.({ t: 'tac', op: 'get', m: key })
}

/** A stroke still being drawn: others see it grow. The caller keeps this to about 15 a second. */
export function sendLive(key: string, s: Stroke) {
  send?.({ t: 'tac', op: 'live', m: key, s })
}

export function sendAdd(key: string, s: Stroke) {
  const st = tac.get()
  tac.set({ ...st, boards: { ...st.boards, [key]: [...(st.boards[key] ?? []), s] } })
  mine.set(key, [...(mine.get(key) ?? []), s.id].slice(-100))
  send?.({ t: 'tac', op: 'add', m: key, s })
}

export function sendDel(key: string, id: string) {
  const st = tac.get()
  tac.set({ ...st, boards: { ...st.boards, [key]: (st.boards[key] ?? []).filter((x) => x.id !== id) } })
  send?.({ t: 'tac', op: 'del', m: key, id })
}

export function sendClear(key: string) {
  tac.set({ ...tac.get(), boards: { ...tac.get().boards, [key]: [] } })
  mine.delete(key)
  send?.({ t: 'tac', op: 'clear', m: key })
}

/** Takes back my newest stroke that is still on the board. False when there is none. */
export function undoMine(key: string): boolean {
  const ids = mine.get(key) ?? []
  const present = new Set((tac.get().boards[key] ?? []).map((s) => s.id))
  while (ids.length) {
    const id = ids.pop()!
    if (present.has(id)) {
      sendDel(key, id)
      return true
    }
  }
  return false
}
