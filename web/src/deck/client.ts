// The phone's end of the deck: one link to the PC (a WebSocket to its space; in /deck-tab a BroadcastChannel to the PC's own tab), state mirrored from the PC,
// commands sent back. Reconnects by itself; a dead token ends in the "gone" state.
import { keepClips } from '@/lib/clips/clip-send-core'
import { CLIP_LIST_ID, PLANS_ID, type DeckPlans, type DeckState, type DeckCommand, type DeckClipKind, type DeckClipMessage, type DeckClipInfo } from '@/lib/phone/deck-protocol'
import type { ChatMessage } from '@/lib/call/protocol'
import { createStore } from '@/lib/app/store'
import { count } from '@/lib/app/count'
import { handleTac, tacConnected } from '@/lib/game/tactics'
import { putRemote, setRemote } from '@/lib/game/playbook'
import { DECK_TAB_PATH } from '@/lib/phone/deck-local-core'
import { localTransport, wsTransport, type Transport } from './transport'

type Link = 'connecting' | 'open' | 'reconnecting' | 'gone'
/**
 * pc: the PC session ended or lost its connection. invalid: no usable link. expired: the code was used or is too old.
 * disconnected: the PC pressed Disconnect. full: two phones already. replaced: this phone is open in another tab.
 * slow: too many tries in this room, wait a little.
 */
export type GoneReason = 'pc' | 'invalid' | 'expired' | 'disconnected' | 'full' | 'replaced' | 'slow'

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
  /** The PC dropped off the server a moment ago; we keep knocking for a minute. */
  pcLost: boolean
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
  pcLost: false,
})

/** A clip that arrived whole, playable through its Blob URL. */
export interface PhoneClip {
  id: string
  kind: DeckClipKind
  title: string
  map: string
  round: number
  at: number
  url: string
  /** Sent on its own after a death (not fetched from Moments). */
  death?: boolean
  /** When it finished arriving here (phone clock). */
  arrived: number
}

/** Newest first. Only the newest death clip and the last 3 others are kept. */
export const clips = createStore<{ items: PhoneClip[] }>({ items: [] })

interface Partial_ {
  parts: Array<Uint8Array | undefined>
  got: number
  meta?: DeckClipMessage['meta']
}
/** The Moments list from the PC, and the one clip opened from it (fetched on demand, one at a time). */
export const moments = createStore<{ list: DeckClipInfo[]; loaded: boolean }>({ list: [], loaded: false })
export const opened = createStore<{ id: string | null; url: string | null }>({ id: null, url: null })

export function requestMoments() {
  command({ action: 'clips_list' })
}
export function openMoment(id: string) {
  if (opened.get().id === id && opened.get().url) return
  const old = opened.get().url
  if (old) URL.revokeObjectURL(old)
  opened.set({ id, url: null })
  command({ action: 'clip_get', args: { id } })
}
export function closeMoment() {
  const old = opened.get().url
  if (old) URL.revokeObjectURL(old)
  opened.set({ id: null, url: null })
}

const incoming = new Map<string, Partial_>()

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function keepNewest(items: PhoneClip[]): PhoneClip[] {
  const kept = keepClips(items)
  const keep = new Set(kept)
  items.forEach((c) => !keep.has(c) && URL.revokeObjectURL(c.url))
  return kept
}

function onClipPiece(m: DeckClipMessage) {
  if (typeof m.id !== 'string' || typeof m.d !== 'string' || !(m.total > 0 && m.total <= 400) || !(m.seq >= 0 && m.seq < m.total)) return
  if (m.id === CLIP_LIST_ID) {
    try {
      const list = JSON.parse(new TextDecoder().decode(fromBase64(m.d)))
      if (Array.isArray(list)) moments.set({ list: list as DeckClipInfo[], loaded: true })
    } catch {
      // a bad list is ignored: the old one stays
    }
    return
  }
  let p = incoming.get(m.id)
  if (!p) {
    // Two clips in flight at most (a small death clip may overtake a bigger one): a third drops the oldest unfinished.
    while (incoming.size >= 2) incoming.delete(incoming.keys().next().value!)
    p = { parts: new Array(m.total).fill(undefined), got: 0 }
    incoming.set(m.id, p)
  }
  if (!p.parts[m.seq]) {
    try {
      p.parts[m.seq] = fromBase64(m.d)
    } catch {
      return
    }
    p.got++
  }
  if (m.meta) p.meta = m.meta
  if (p.got < m.total || !p.meta) return
  incoming.delete(m.id)
  const blob = new Blob(p.parts as BlobPart[], { type: p.meta.mime || 'video/mp4' })
  if (p.meta.req) {
    // Asked for from Moments: it is shown there, not as a new "How I died".
    if (opened.get().id !== m.id) return
    const prev = opened.get().url
    if (prev) URL.revokeObjectURL(prev)
    opened.set({ id: m.id, url: URL.createObjectURL(blob) })
    return
  }
  const old = clips.get().items.find((c) => c.id === m.id)
  if (old) URL.revokeObjectURL(old.url)
  const item: PhoneClip = { id: m.id, kind: p.meta.kind, title: p.meta.title, map: p.meta.map, round: p.meta.round, at: p.meta.at, url: URL.createObjectURL(blob), death: !!p.meta.death, arrived: Date.now() }
  clips.set({ items: keepNewest([item, ...clips.get().items.filter((c) => c.id !== m.id)]) })
}

/** The PC's WebRTC offer for the live video link goes here (death-buffer.ts). */
let rtcHandler: ((m: Record<string, unknown>) => void) | null = null
export function setRtcHandler(fn: typeof rtcHandler) {
  rtcHandler = fn
}

/** Speaking levels change 15 times a second; they live apart so only the rings re-render. */
export const levels = createStore<{ l: number[] }>({ l: [] })

/** `code` is the single-use pairing code from the QR link; `token` is what the phone keeps after pairing. */
interface Route {
  space: string
  /** /deck-tab: the PC is another tab of this browser, reached over a BroadcastChannel (see transport.ts). */
  local?: boolean
  code?: string
  token?: string
}

let route: Route | null = null
let ws: Transport | null = null
let attempt = 0
let retry = 0
let ping = 0
let pingAt = 0
let lastPong = 0
let syncTimer = 0
let chatTabOpen = false
let seenNotice = 0
/** When the PC last said it left. A PC that reconnects hands our token back within a second or two. */
let pcLostAt = 0
const PC_WAIT_MS = 60_000
/** The test shortens the wait (window.__deckWaitMs) so it does not sit through a minute. */
const pcWait = () => (window as unknown as { __deckWaitMs?: number }).__deckWaitMs ?? PC_WAIT_MS
/** The code did not work and we tried the stored token instead. */
let fellBack = false

const tokenKey = (space: string) => `callout.deck.${space}`

function loadToken(space: string): string | undefined {
  try {
    return localStorage.getItem(tokenKey(space)) || undefined
  } catch {
    return undefined
  }
}

function saveToken(space: string, token: string | null) {
  try {
    if (token) localStorage.setItem(tokenKey(space), token)
    else localStorage.removeItem(tokenKey(space))
  } catch {
    // private mode: the phone just has to scan again after a reload
  }
}

/** /d/<space>/<code> from the QR, or /d/<space> after pairing (the token is in storage). */
function parseRoute(path = location.pathname): Route | null {
  if (path.replace(/\/$/, '') === DECK_TAB_PATH) return { space: '', local: true }
  const m = /^\/d\/([a-z0-9-]{1,40})(?:\/([A-Za-z0-9_-]{6,64}))?\/?$/.exec(path)
  if (!m) return null
  return { space: m[1], code: m[2]?.toLowerCase(), token: loadToken(m[1]) }
}

export function setChatOpen(open: boolean) {
  chatTabOpen = open
  if (open) deck.patch({ unread: 0 })
}

export function connect(r = parseRoute()) {
  route = r
  if (!route || (!route.local && !route.code && !route.token)) {
    deck.patch({ link: 'gone', gone: 'invalid' })
    return
  }
  open()
}

function open() {
  if (!route) return
  window.clearTimeout(retry)
  const events = {
    open: () => {
      lastPong = Date.now()
      window.clearInterval(ping)
      ping = window.setInterval(tick, 8000)
    },
    message: (data: string) => link && onMessage(data, link),
    close: () => {
      if (ws !== link) return
      ws = null
      tacConnected(null)
      // A half-received clip cannot continue on a new link.
      incoming.clear()
      window.clearInterval(ping)
      if (deck.get().link === 'gone') return
      deck.patch({ link: 'reconnecting' })
      const wait = Math.min(6000, 400 * 2 ** attempt++)
      retry = window.setTimeout(open, wait)
    },
  }
  let link: Transport | null = null
  if (route.local) link = localTransport(events)
  else {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    // A code is single use: once the server answered with a token it is never sent again.
    const cred = route.code ? `pair=${encodeURIComponent(route.code)}` : `deck=${encodeURIComponent(route.token ?? '')}`
    link = wsTransport(`${scheme}://${location.host}/ws?space=${encodeURIComponent(route.space)}&${cred}`, events)
  }
  ws = link
  deck.patch({ link: attempt === 0 ? 'connecting' : 'reconnecting' })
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
  pcLostAt = 0
  fellBack = false
  deck.patch({ link: 'connecting', gone: null, pcLost: false })
  open()
}

function onMessage(raw: string, sock: Transport) {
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
      if (route && typeof m.token === 'string') {
        // Paired: keep the token, drop the used code from memory and from the address bar.
        saveToken(route.space, m.token)
        count('scanned')
        route = { space: route.space, token: m.token }
        history.replaceState(null, '', `/d/${route.space}`)
      }
      pcLostAt = 0
      // The tactics board talks to the Space object straight from this socket, not through the PC. In /deck-tab the
      // link is the PC tab, which forwards these to its own room socket (deck-local.ts): this page has no credential for the room.
      tacConnected((msg) => sock.send(JSON.stringify(msg)))
      // My plans live on the PC: ask it for the map on screen (again after a reconnect).
      if (plansMap) command({ action: 'plans', args: { map: plansMap } })
      deck.patch({ link: 'open', gone: null, pcLost: false })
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
    case 'tac':
      handleTac(m as never)
      return
    case 'deck_clip':
      if (m.id === PLANS_ID) return onPlans(m as unknown as DeckClipMessage)
      onClipPiece(m as unknown as DeckClipMessage)
      return
    case 'deck_rtc':
      rtcHandler?.(m)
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
      if (m.reason === 'disconnected') {
        if (route) saveToken(route.space, null)
        gone('disconnected')
      } else if (m.reason === 'replaced') gone('replaced')
      else {
        // The PC left or dropped. It may be back in a second: the socket closes next and we knock again.
        pcLostAt = Date.now()
        deck.patch({ pcLost: true })
      }
      return
    case 'error':
      if (m.code === 'deck_expired') {
        // A used or old code: a phone that already paired can still come back with its token.
        if (route?.code && route.token) {
          fellBack = true
          route = { space: route.space, token: route.token }
          history.replaceState(null, '', `/d/${route.space}`)
          ws?.close()
        } else gone('expired')
      } else if (m.code === 'deck_invalid') {
        if (pcLostAt && Date.now() - pcLostAt < pcWait()) {
          deck.patch({ pcLost: true })
          ws?.close() // knock again with the backoff
        } else gone(fellBack ? 'expired' : route?.token ? 'pc' : 'invalid')
      } else if (m.code === 'deck_full') gone('full')
      else if (m.code === 'slow_down' && deck.get().link !== 'open') gone('slow')
      return
  }
  void sock
}

function applyState(next: DeckState) {
  // The game clock offset is measured now, when the state arrives — not later when a tab first draws it.
  const g = (next as { game?: { now?: number; rx?: number } }).game
  if (g && typeof g === 'object') g.rx = Date.now()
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

// ---- my plans, from the PC (lib/game/playbook.ts remote) ----------------------------------------------------

let plansMap = ''
setRemote(
  (map) => {
    plansMap = map
    command({ action: 'plans', args: { map } })
  },
  () => command({ action: 'plan_keep' }),
)

function onPlans(m: DeckClipMessage) {
  if (typeof m.d !== 'string') return
  try {
    const v = JSON.parse(new TextDecoder().decode(fromBase64(m.d))) as DeckPlans
    if (typeof v.m === 'string' && Array.isArray(v.plans)) putRemote(v.m, v.plans)
  } catch {
    // a bad list is ignored: the old one stays
  }
}

export function command(cmd: DeckCommand): boolean {
  if (ws?.state !== 'open') return false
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
  if (!ws || ws.state === 'closed') {
    attempt = 0
    open()
  } else if (ws.state === 'open') {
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
