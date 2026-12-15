import { useEffect, useState, useSyncExternalStore } from 'react'
import { isLocalMuted, settingsStore } from '@/lib/settings'
import { levelStore, sessionStore, type SessionState } from '@/lib/session'
import type { SocketStatus } from '@/lib/signaling'
import type { LinkType } from '@/lib/stats'

// Everything here is "structural" state: it changes when somebody joins, speaks, mutes or their delay changes.
// Audio levels are deliberately NOT part of it, so they never cause a React render (see startLevelLoop in Hud).

export interface HudPerson {
  id: string
  name: string
  muted: boolean
  deafened: boolean
  away: boolean
  ptt: boolean
  speaking: boolean
  localMuted: boolean
  /** Rounded to whole ms so jitter in the decimals doesn't re-render. */
  delayMs: number | null
  route: LinkType | null
}

export interface HudModel {
  phase: SessionState['phase']
  socket: SocketStatus
  channelName: string
  name: string
  muted: boolean
  deafened: boolean
  localSpeaking: boolean
  transmitting: boolean
  people: HudPerson[]
}

let cached: { key: string; model: HudModel } | null = null

/** Builds the model and returns the previous object when nothing structural changed (stable for useSyncExternalStore). */
function getModel(): HudModel {
  const s = sessionStore.get()
  const model: HudModel = {
    phase: s.phase,
    socket: s.socket,
    channelName: s.channels.find((c) => c.id === s.channel)?.name ?? s.channel,
    name: s.name,
    muted: s.muted,
    deafened: s.deafened,
    localSpeaking: s.localSpeaking,
    transmitting: s.transmitting,
    people: s.peers.map((p) => ({
      id: p.id,
      name: p.name,
      muted: p.muted,
      deafened: p.deafened,
      away: p.away,
      ptt: p.ptt,
      speaking: p.speaking,
      localMuted: isLocalMuted(p.name),
      delayMs: p.delayMs === null ? null : Math.round(p.delayMs),
      route: p.connectionState === 'connected' ? p.type : null,
    })),
  }
  const key = JSON.stringify(model)
  if (cached && cached.key === key) return cached.model
  cached = { key, model }
  return model
}

function subscribeModel(listener: () => void) {
  const offs = [sessionStore.subscribe(listener), settingsStore.subscribe(listener)]
  return () => offs.forEach((off) => off())
}

export function useHudModel(): HudModel {
  return useSyncExternalStore(subscribeModel, getModel)
}

// ---- levels (read by the animation loop, never by React) ---------------------------------------------------

/** Same mapping as the roster: -60 dBFS is silent, -15 dBFS is full scale. */
export function selfLevel(): number {
  const s = sessionStore.get()
  if (!s.localSpeaking || s.muted || s.deafened) return 0
  return Math.min(1, Math.max(0.15, (levelStore.get().level + 60) / 45))
}

export function peerLevels(): Map<string, number> {
  const out = new Map<string, number>()
  for (const p of sessionStore.get().peers) out.set(p.id, p.speaking ? Math.max(p.level, 0.15) : 0)
  return out
}

// ---- app theme ---------------------------------------------------------------------------------------------

function subscribeAppTheme(listener: () => void) {
  const mo = new MutationObserver(listener)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => mo.disconnect()
}

/** Whether the app (the opener) is currently dark. */
export function useAppDark(): boolean {
  return useSyncExternalStore(subscribeAppTheme, () => document.documentElement.classList.contains('dark'))
}

// ---- ticker ------------------------------------------------------------------------------------------------

interface Ticker {
  id: number
  text: string
  show: boolean
}

type Members = Map<string, { name: string; channel: string }>

function membership(s: SessionState): Members | null {
  if (s.phase !== 'room') return null
  const out: Members = new Map()
  for (const c of s.channels) for (const m of c.members) out.set(m.id, { name: m.name, channel: c.id })
  return out
}

function diffEvents(prev: Members, next: Members, s: SessionState): string[] {
  const names = new Map(s.channels.map((c) => [c.id, c.name]))
  const tag = (id: string) => `#${names.get(id) ?? id}`
  const out: string[] = []
  for (const [id, now] of next) {
    if (id === s.selfId) continue
    const was = prev.get(id)
    if (!was) out.push(now.channel === s.channel ? `${now.name} joined` : `${now.name} joined ${tag(now.channel)}`)
    else if (was.channel !== now.channel) {
      out.push(now.channel === s.channel ? `${now.name} joined` : `${now.name} → ${tag(now.channel)}`)
    }
  }
  for (const [id, was] of prev) if (id !== s.selfId && !next.has(id)) out.push(`${was.name} left`)
  return out
}

/** One-line join/leave/move ticker. Shows for 3 s; the timer runs in `win` so a hidden opener can't stall it. */
export function useTicker(win: Window): Ticker {
  const [ticker, setTicker] = useState<Ticker>({ id: 0, text: '', show: false })

  useEffect(() => {
    let members = membership(sessionStore.get())
    let channels = sessionStore.get().channels
    let timer = 0
    const off = sessionStore.subscribe(() => {
      const s = sessionStore.get()
      if (s.channels === channels && (members !== null) === (s.phase === 'room')) return
      channels = s.channels
      const next = membership(s)
      const events = members && next ? diffEvents(members, next, s) : []
      members = next
      if (events.length === 0) return
      const text = events.length === 1 ? events[0] : `${events[0]} +${events.length - 1}`
      win.clearTimeout(timer)
      setTicker((t) => ({ id: t.id + 1, text, show: true }))
      timer = win.setTimeout(() => setTicker((t) => ({ ...t, show: false })), 3000)
    })
    return () => {
      off()
      win.clearTimeout(timer)
    }
  }, [win])

  return ticker
}
