import { useEffect, useState, useSyncExternalStore } from 'react'
import { levelStore, sessionStore } from '@/lib/session-state'
import { noticeStore, type Notice } from '@/lib/notices'
import { overlayPrefs } from './prefs'

// Structural state only: who is here, who is talking, mute state. Audio levels are not part of it, so they
// never cause a React render; the HUD reads them in its own timer.

export interface HudPerson {
  id: string
  name: string
  color: number
  speaking: boolean
  silenced: boolean
}

export interface HudModel {
  muted: boolean
  deafened: boolean
  showAll: boolean
  people: HudPerson[]
}

let cached: { key: string; model: HudModel } | null = null

function getModel(): HudModel {
  const s = sessionStore.get()
  const members = s.channels.flatMap((c) => c.members)
  const colorOf = (id: string | null) => members.find((m) => m.id === id)?.color ?? 0
  const people: HudPerson[] = [
    { id: s.selfId ?? 'me', name: s.name, color: colorOf(s.selfId), speaking: s.localSpeaking && !s.muted && !s.deafened, silenced: s.muted || s.deafened },
    ...s.peers.map((p) => ({ id: p.id, name: p.name, color: p.color, speaking: p.speaking && !p.muted && !p.deafened, silenced: p.muted || p.deafened })),
  ]
  const model: HudModel = { muted: s.muted, deafened: s.deafened, showAll: overlayPrefs.get().showAll, people }
  const key = JSON.stringify(model)
  if (cached?.key === key) return cached.model
  cached = { key, model }
  return model
}

function subscribe(listener: () => void) {
  const offs = [sessionStore.subscribe(listener), overlayPrefs.subscribe(listener)]
  return () => offs.forEach((off) => off())
}

export function useHudModel(): HudModel {
  return useSyncExternalStore(subscribe, getModel)
}

/** 0..1, same mapping as the roster: -60 dBFS is silent, -15 dBFS is full scale. */
export function levelOf(id: string): number {
  const s = sessionStore.get()
  if (id === (s.selfId ?? 'me')) return Math.min(1, Math.max(0, (levelStore.get().level + 60) / 45))
  return s.peers.find((p) => p.id === id)?.level ?? 0
}

const NOTICE_MS = 5000

/** Notices from the last five seconds. The timer runs in the overlay's own window, so a hidden opener cannot stall it. */
export function useRecentNotices(win: Window): Notice[] {
  const [list, setList] = useState<Notice[]>([])
  useEffect(() => {
    let last = noticeStore.get().list.at(-1)?.id ?? 0
    const timers = new Set<number>()
    const off = noticeStore.subscribe(() => {
      const fresh = noticeStore.get().list.filter((n) => n.id > last)
      if (fresh.length === 0) return
      last = fresh[fresh.length - 1].id
      setList((l) => [...l, ...fresh].slice(-3))
      for (const n of fresh) {
        const timer = win.setTimeout(() => {
          timers.delete(timer)
          setList((l) => l.filter((x) => x.id !== n.id))
        }, NOTICE_MS)
        timers.add(timer)
      }
    })
    return () => {
      off()
      timers.forEach((t) => win.clearTimeout(t))
    }
  }, [win])
  return list
}
