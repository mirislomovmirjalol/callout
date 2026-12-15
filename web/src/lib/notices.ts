import { createStore, useStore } from './store'

export type NoticeKind = 'join' | 'leave' | 'chat' | 'sound' | 'connection' | 'info' | 'error'

export interface Notice {
  id: number
  kind: NoticeKind
  text: string
  /** Teammate colour index of the person it is about, when there is one. */
  color?: number
  at: number
}

const MAX = 12

/** Everything worth telling the user. Toasts and the overlay both read from here. */
export const noticeStore = createStore<{ list: Notice[] }>({ list: [] })

let nextId = 1

export function pushNotice(kind: NoticeKind, text: string, color?: number) {
  const notice: Notice = { id: nextId++, kind, text, color, at: Date.now() }
  noticeStore.set((s) => ({ list: [...s.list, notice].slice(-MAX) }))
}

export function useNotices(): Notice[] {
  return useStore(noticeStore, (s) => s.list)
}

/** Who a notice is about: "Malika joined", "Malika: hi", "You played Airhorn". */
export function noticeWho(n: Notice): string | null {
  if (n.kind === 'join') return n.text.replace(/ joined$/, '')
  if (n.kind === 'leave') return n.text.replace(/ left$/, '')
  if (n.kind === 'chat') return n.text.split(': ')[0]
  if (n.kind === 'sound') return n.text.split(' played ')[0]
  return null
}
