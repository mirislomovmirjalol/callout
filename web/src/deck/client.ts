// The phone's end of the deck: one WebSocket to the PC's space, state mirrored from the PC,
// commands sent back. Reconnects by itself; a dead token ends in the "gone" state.
import type { DeckState, DeckCommand } from '@/lib/deck-protocol'
import type { ChatMessage } from '@/lib/protocol'
import { createStore } from '@/lib/store'

export type Link = 'connecting' | 'open' | 'reconnecting' | 'gone'
export type GoneReason = 'pc' | 'invalid' | 'full'

export interface TimelineItem {
  id: string
  kind: string
  text: string
  color?: number
  at: number
}

export interface DeckView {
  link: Link
  gone: GoneReason | null
  state: DeckState | null
  chat: ChatMessage[]
  unread: number
  /** Things I changed that the PC has not confirmed yet. */
  pending: { muted?: boolean; deafened?: boolean }
  derived: TimelineItem[]
  /** Round trip phone to server in ms. */
  rtt: number | null
}

export const deck = createStore<DeckView>({
  link: 'connecting',
  gone: null,
  state: null,
  chat: [],
  unread: 0,
  pending: {},
  derived: [],
  rtt: null,
})

/** Speaking levels change 15 times a second; they live apart so only the rings re-render. */
export const levels = createStore<{ l: number[] }>({ l: [] })

let route: { space: string; token: string } | null = null
let ws: WebSocket | null = null
let attempt = 0
let retry = 0
let ping = 0
let pingAt = 0
let lastPong = 0
let syncTimer = 0
let chatTabOpen = false
let seenNotice = 0

export function parseRoute(path = location.pathname): { space: string; token: string } | null {
  const m = /^\/d\/([a-z0-9-]{1,40})\/([A-Za-z0-9_-]{8,64})\/?$/.exec(path)
  return m ? { space: m[1], token: m[2] } : null
}

export function setChatOpen(open: boolean) {
  chatTabOpen = open
  if (open) deck.patch({ unread: 0 })
}

export function connect(r = parseRoute()) {
  route = r
  if (!route) {
    deck.patch({ link: 'gone', gone: 'invalid' })
    return
  }
  open()
}

function open() {
  if (!route) return
  window.clearTimeout(retry)
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const sock = new WebSocket(`${scheme}://${location.host}/ws?space=${encodeURIComponent(route.space)}&deck=${encodeURIComponent(route.token)}`)
  ws = sock
  deck.patch({ link: attempt === 0 ? 'connecting' : 'reconnecting' })
  sock.onopen = () => {
    lastPong = Date.now()
    window.clearInterval(ping)
    ping = window.setInterval(tick, 8000)
  }
  sock.onmessage = (e) => {
    if (typeof e.data === 'string') onMessage(e.data, sock)
  }
  sock.onclose = () => {
    if (ws !== sock) return
    ws = null
    window.clearInterval(ping)
    if (deck.get().link === 'gone') return
    deck.patch({ link: 'reconnecting' })
    const wait = Math.min(6000, 400 * 2 ** attempt++)
    retry = window.setTimeout(open, wait)
  }
}

function tick() {
  if (Date.now() - lastPong > 24000) {
    ws?.close()
    return
  }
  pingAt = performance.now()
  ws?.send('{"t":"ping"}')
}

function gone(reason: GoneReason) {
  window.clearInterval(ping)
  window.clearTimeout(retry)
  deck.patch({ link: 'gone', gone: reason })
  const s = ws
  ws = null
  s?.close()
}

/** Reconnect by hand from the disconnected screen. */
export function retryNow() {
  attempt = 0
  deck.patch({ link: 'connecting', gone: null })
  open()
}

function onMessage(raw: string, sock: WebSocket) {
  let m: { t?: string } & Record<string, unknown>
  try {
    m = JSON.parse(raw)
  } catch {
    return
  }
  switch (m.t) {
    case 'pong':
      lastPong = Date.now()
      deck.patch({ rtt: Math.round(performance.now() - pingAt) })
      return
    case 'deck_hello':
      attempt = 0
      deck.patch({ link: 'open', gone: null })
      window.clearTimeout(syncTimer)
      // The PC answers our arrival by itself; ask again if it stays quiet.
      syncTimer = window.setTimeout(() => {
        if (!deck.get().state) command({ action: 'sync' })
      }, 1500)
      return
    case 'deck_state':
      applyState(m.s as DeckState)
      return
    case 'deck_levels':
      if (deck.get().state && m.n === deck.get().state!.n) levels.set({ l: m.l as number[] })
      return
    case 'deck_chat': {
      const msgs = m.m as ChatMessage[]
      const cur = deck.get()
      if (m.full) deck.patch({ chat: msgs.slice(-100) })
      else {
        const fresh = msgs.filter((x) => !cur.chat.some((c) => c.id === x.id))
        const mine = cur.state?.selfId
        const add = chatTabOpen ? 0 : fresh.filter((x) => x.from !== mine).length
        deck.patch({ chat: [...cur.chat, ...fresh].slice(-100), unread: cur.unread + add })
      }
      return
    }
    case 'deck_bye':
      gone('pc')
      return
    case 'error':
      if (m.code === 'deck_invalid') gone('invalid')
      else if (m.code === 'deck_full') gone('full')
      return
  }
  void sock
}

function applyState(next: DeckState) {
  const prev = deck.get().state
  const derived = prev ? diffEvents(prev, next) : []
  const patch: Partial<DeckView> = { state: next, pending: {} }
  if (derived.length) patch.derived = [...deck.get().derived, ...derived].slice(-40)
  void seenNotice
  deck.patch(patch)
}

/** Who muted or unmuted: the PC's notices do not cover it. */
function diffEvents(a: DeckState, b: DeckState): TimelineItem[] {
  const before = new Map(a.channels.flatMap((c) => c.people).map((p) => [p.id, p]))
  const out: TimelineItem[] = []
  for (const p of b.channels.flatMap((c) => c.people)) {
    const old = before.get(p.id)
    if (!old || p.me) continue
    if (old.muted !== p.muted) out.push({ id: `m${Date.now()}${p.id}`, kind: 'mute', text: `${p.name} ${p.muted ? 'muted' : 'unmuted'}`, color: p.color, at: Date.now() })
    else if (old.deafened !== p.deafened) out.push({ id: `d${Date.now()}${p.id}`, kind: 'mute', text: `${p.name} ${p.deafened ? 'deafened' : 'undeafened'}`, color: p.color, at: Date.now() })
  }
  return out
}

let pendingTimer = 0

export function command(cmd: DeckCommand): boolean {
  if (ws?.readyState !== WebSocket.OPEN) return false
  const msg: Record<string, unknown> = { t: 'deck_cmd', action: cmd.action }
  if ('args' in cmd) msg.args = cmd.args
  ws.send(JSON.stringify(msg))
  return true
}

/** Mute and deafen show at once; the PC's snapshot confirms or corrects within a few ms. */
export function setMuted(on: boolean) {
  deck.patch({ pending: { ...deck.get().pending, muted: on } })
  command({ action: 'mute', args: { on } })
  settlePending()
}

export function setDeafened(on: boolean) {
  deck.patch({ pending: { ...deck.get().pending, deafened: on } })
  command({ action: 'deafen', args: { on } })
  settlePending()
}

function settlePending() {
  window.clearTimeout(pendingTimer)
  pendingTimer = window.setTimeout(() => deck.patch({ pending: {} }), 2000)
}

export function reconnectIfStale() {
  if (deck.get().link === 'gone') return
  if (!ws || ws.readyState > 1) {
    attempt = 0
    open()
  } else if (ws.readyState === WebSocket.OPEN) {
    lastPong = Math.min(lastPong, Date.now() - 10000)
    pingAt = performance.now()
    ws.send('{"t":"ping"}')
  }
}

/** Test hook: how long the PC takes to answer a command, measured on the phone. */
declare global {
  interface Window {
    __deck?: { view(): DeckView; levels(): number[] }
  }
}
window.__deck = { view: () => deck.get(), levels: () => levels.get().l }
