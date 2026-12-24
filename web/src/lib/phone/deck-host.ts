// The PC end of the phone deck. It turns the stores into snapshots for the phone, and turns the phone's
// commands into calls of the same functions the UI uses (mute, deafen, move, volume, sound, chat, settings).
// The server only relays; pairing codes and phone tokens live with this socket (see docs/protocol.md).
import { chatStore } from '@/lib/room/chat'
import { clipNow, keepMoment } from '@/lib/clips/clip-actions'
import { clipsStore, deleteClip } from '@/lib/clips/clips'
import { replayNow } from '@/lib/clips/clips-auto'
import { saveLineup } from '@/lib/clips/lineups'
import { isSoloSpace } from './solo-core'
import { drop as dropRtc, dropAll as dropAllRtc, initDeckRtc, rtcSignal } from './deck-rtc'
import { bgTimeout } from '@/lib/app/bg-timer'
import { clockOf, gameStore } from '@/lib/game/game'
import type { DeckGameState } from '@/lib/game/game-types'
import { clockView } from '@/lib/game/nades-core'
import { squadMembers, squadNades, squadStore } from '@/lib/call/squad-game'
import { recorderStore } from '@/lib/clips/recorder'
import {
  DECK_CHAT_KEEP,
  DECK_CHAT_TEXT_MAX,
  type DeckChannel,
  type DeckDevice,
  type DeckLevels,
  type DeckNoise,
  type DeckMode,
  type DeckState,
  type DeckPlans,
  PLANS_ID,
} from './deck-protocol'
import { hasPlan, playbook, plansFor, savePlan } from '@/lib/game/playbook'
import { copyPlan, fitPlan } from '@/lib/game/playbook-core'
import { plans as roomPlans } from '@/lib/game/tactics'
import type { ObjectColor } from '@/lib/room/identity'
import { noticeStore, pushNotice } from '@/lib/app/notices'
import { getRoomLook } from '@/lib/room/recent'
import type { ChatMessage, ServerMessage } from '@/lib/call/protocol'
import {
  levelStore,
  moveToChannel,
  sendChat,
  sendDeck,
  sendSound,
  sessionStore,
  setDeckHandler,
  toggleDeafen,
  toggleMute,
  toggleLocalMute,
} from '@/lib/call/session'
import { isLocalMuted, getVolume, setVolume, settingsStore, updateSettings } from '@/lib/app/settings'
import { SOUNDS } from '@/lib/audio/soundboard'
import { forgetSent, queueClip, sendBacklog, sendClipList } from './deck-clips'
import { deckStore, hasLocal, IDLE, isLocalPhone, out, toBase64, toLocalDecks } from './deck-wire'
import { roundPos, wireTrail } from '@/lib/game/trail'

/** A deck tab said hello. It gets a snapshot, the chat and the clip backlog like a phone that just paired. */
export function addLocalPhone(id: string): void {
  deckStore.patch({ phones: [...deckStore.get().phones.filter((p) => p.id !== id), { id, at: Date.now(), local: true }] })
  forgetSent(id)
  sendState(id)
  sendHistory(id)
  sendBacklog(id)
  startLevels()
}

export function removeLocalPhone(id: string): void {
  const phones = deckStore.get().phones.filter((p) => p.id !== id)
  if (phones.length === deckStore.get().phones.length) return
  deckStore.patch({ phones })
  forgetSent(id)
  if (phones.length === 0) stopLevels()
}

/** Back to nothing asked for, except the local decks: they live on this tab, not on the room socket. */
function resetRemote() {
  dropAllRtc()
  deckStore.set({ ...IDLE, phones: deckStore.get().phones.filter((p) => p.local) })
  if (!deckStore.get().phones.length) stopLevels()
}

/** Mic level dBFS (-120..0) as 0..100: silence below -60. */
const dbToLevel = (db: number) => Math.round(Math.min(1, Math.max(0, (db + 60) / 60)) * 100)

const MAX_FRAME_CHAT = DECK_CHAT_KEEP
const LEVELS_HZ = 15

/**
 * The tokens of the phones paired with this PC. The server forgets them when our socket drops, so after a reconnect
 * (or a page reload) we hand them back with `deck_restore` and the phones can come back by themselves.
 * Kept per tab in sessionStorage; Disconnect and leaving the room clear them.
 */
let tokens: string[] = []
/** The space the tokens belong to; the session's own `space` is already empty when we are told we left. */
let tokenSpace = ''
const tokenKey = () => `callout.deck.tokens.${tokenSpace}`
function saveTokens() {
  try {
    if (tokens.length) sessionStorage.setItem(tokenKey(), JSON.stringify(tokens))
    else sessionStorage.removeItem(tokenKey())
  } catch {
    // storage off: phones just have to scan again after a reload
  }
}
function loadTokens(): string[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(tokenKey()) ?? '[]')
    return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string').slice(-2) : []
  } catch {
    return []
  }
}
function forgetTokens() {
  tokens = []
  saveTokens()
}

let wanted = false
let seq = 0
let lastSent = 0
let flushTimer = false
let levelsTimer = 0
let lastLevelsZero = false
let devices: { inputs: DeckDevice[]; outputs: DeckDevice[] } = { inputs: [], outputs: [] }

function deckUrl(space: string, code: string): string {
  return `${location.origin}/d/${encodeURIComponent(space)}/${code}`
}

// ---- opening and closing ----------------------------------------------------------------

/** Ask for a pairing code unless the one we have is still good for a while. The pair panel calls this while it is on screen. */
export function openDeck(): void {
  wanted = true
  const d = deckStore.get()
  if (d.code && d.expiresAt - Date.now() > 10_000) return
  requestCode()
}

/**
 * A deck URL for a phone of the same account, asked for the way the QR button asks (no panel). Null when this PC is
 * not in a room or no code came in time.
 */
export function deckUrlForPhone(): Promise<string | null> {
  if (sessionStore.get().phase !== 'room') return Promise.resolve(null)
  const before = wanted
  openDeck()
  wanted = before
  const ready = () => {
    const d = deckStore.get()
    return d.code && d.expiresAt - Date.now() > 10_000 ? deckUrl(sessionStore.get().space, d.code) : null
  }
  const now = ready()
  if (now) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = (v: string | null) => {
      off()
      window.clearTimeout(timer)
      resolve(v)
    }
    const off = deckStore.subscribe(() => {
      const u = ready()
      if (u) done(u)
    })
    const timer = window.setTimeout(() => done(null), 2000)
  })
}

/** A fresh code now, whatever we have. An older unused code stops working. */
export function refreshCode(): void {
  wanted = true
  requestCode()
}

function requestCode() {
  if (sessionStore.get().phase !== 'room') return
  if (sendDeck({ t: 'deck_open' })) deckStore.patch({ phase: deckStore.get().phase === 'off' ? 'opening' : deckStore.get().phase })
}

/** The pair panel went away. Phones stay paired; an unused code dies by itself after two minutes. */
export function releaseDeck(): void {
  wanted = false
}

/** Disconnect every phone for good: their tokens stop working, and a fresh code is issued if the panel is open. */
export function disconnectPhones(): void {
  if (sessionStore.get().phase !== 'room') return
  forgetTokens()
  sendDeck({ t: 'deck_close' })
  deckStore.set({ ...IDLE, phase: 'opening', phones: deckStore.get().phones.filter((p) => p.local) })
  if (!hasLocal()) stopLevels()
  sendDeck({ t: 'deck_open' })
}

// ---- snapshots --------------------------------------------------------------------------

function trimChat(m: ChatMessage): ChatMessage {
  return m.text.length > DECK_CHAT_TEXT_MAX ? { ...m, text: m.text.slice(0, DECK_CHAT_TEXT_MAX) } : m
}

/** What the phone's Game tab gets: my state, the squad, the bomb. Null while the game has been quiet for 30 s. */
function buildGame(): DeckGameState | null {
  const g = gameStore.get()
  const { live, seenAt, bomb } = g
  const now = Date.now()
  if (!live || !seenAt || now - seenAt > 30_000) return null
  // The whole deck state goes in one frame (64 KiB cap): trails are thinned, more so with a bigger squad.
  const members = squadMembers()
  const max = members.length > 3 ? 60 : 90
  const squad = members.map((m) => ({ ...m, trail: wireTrail(m.trail, max), diedAt: m.diedAt && roundPos(m.diedAt) }))
  // Every time in here is this PC's clock; `now` lets the phone shift them to its own.
  return { me: live, squad, bomb, ago: Math.round((now - seenAt) / 1000), now, nades: squadNades(now), clock: clockView(clockOf(g), live, g.cd, now) }
}

function buildState(): DeckState {
  const s = sessionStore.get()
  const set = settingsStore.get()
  const runtime = new Map(s.peers.map((p) => [p.id, p]))
  const channels: DeckChannel[] = s.channels.map((c) => ({
    id: c.id,
    name: c.name,
    people: c.members.map((m) => {
      const me = m.id === s.selfId
      const live = runtime.get(m.id)
      return {
        id: m.id,
        name: m.name,
        color: m.color,
        muted: me ? s.muted : m.muted,
        deafened: me ? s.deafened : m.deafened,
        ptt: m.ptt,
        away: m.away,
        me,
        volume: getVolume(m.name),
        localMuted: isLocalMuted(m.name),
        ping: live?.ping ?? null,
      }
    }),
  }))
  return {
    v: 1,
    n: ++seq,
    space: s.space,
    selfId: s.selfId,
    name: s.name,
    channel: s.channel,
    channels,
    muted: s.muted,
    deafened: s.deafened,
    away: s.away,
    mode: set.transmitMode,
    noise: set.suppression,
    gate: set.threshold,
    micId: set.micId,
    outputId: set.outputId,
    inputs: devices.inputs,
    outputs: devices.outputs,
    outputVolume: set.outputVolume,
    cues: set.cues,
    socket: s.socket,
    ping: s.serverPing,
    sounds: SOUNDS.map((x) => ({ id: x.id, label: x.label, color: x.color as ObjectColor })),
    look: getRoomLook(s.space),
    notices: noticeStore.get().list.slice(-12),
    game: buildGame(),
    rec: recorderStore.get().state === 'on',
    deathReplay: settingsStore.get().deathReplay,
    solo: isSoloSpace(s.space),
  }
}

function sendState(to?: string) {
  lastSent = performance.now()
  const state = buildState()
  lastLevelsN = state.n
  // The server drops a frame over 64 KiB, and the phone would freeze on old data: shrink the trails until it fits.
  for (const keep of [30, 10, 0]) {
    if (!state.game || JSON.stringify(state).length < 60_000) break
    state.game = { ...state.game, squad: state.game.squad.map((m) => ({ ...m, trail: m.trail.slice(-Math.max(1, keep)) })) }
  }
  out({ t: 'deck_state', s: state, ...(to ? { to } : {}) })
}

let lastLevelsN = 0

/** At most one snapshot per 30 ms, the first one at once. */
function scheduleState() {
  if (deckStore.get().phones.length === 0 || flushTimer) return
  const wait = Math.max(0, 30 - (performance.now() - lastSent))
  if (wait === 0) {
    queueMicrotask(() => {
      if (deckStore.get().phones.length) sendState()
    })
    lastSent = performance.now()
    return
  }
  flushTimer = true
  bgTimeout(() => {
    flushTimer = false
    if (deckStore.get().phones.length) sendState()
  }, wait)
}

function sendHistory(to?: string) {
  const m = chatStore.get().messages.slice(-MAX_FRAME_CHAT).map(trimChat)
  out({ t: 'deck_chat', m, full: true, ...(to ? { to } : {}) })
}

// ---- levels (15 Hz while a phone is paired) ---------------------------------------------------

function levels(): DeckLevels {
  const s = sessionStore.get()
  const mic = dbToLevel(levelStore.get().level)
  const open = levelStore.get().open
  const out: number[] = [mic, open ? 1 : 0]
  const mine = s.channels.find((c) => c.id === s.channel)
  const runtime = new Map(s.peers.map((p) => [p.id, p]))
  for (const m of mine?.members ?? []) {
    if (m.id === s.selfId) out.push(s.transmitting ? Math.max(30, mic) : 0)
    else {
      const p = runtime.get(m.id)
      out.push(p?.speaking ? Math.max(20, Math.round((p.level || 0.3) * 100)) : 0)
    }
  }
  return out
}

function startLevels() {
  if (levelsTimer) return
  levelsTimer = window.setInterval(() => {
    const l = levels()
    const zero = l.every((v, i) => i === 1 || v === 0)
    if (zero && lastLevelsZero) return
    lastLevelsZero = zero
    out({ t: 'deck_levels', l, n: lastLevelsN })
  }, Math.round(1000 / LEVELS_HZ))
}

function stopLevels() {
  window.clearInterval(levelsTimer)
  levelsTimer = 0
  lastLevelsZero = false
}

// ---- commands from the phone ---------------------------------------------------------------

const NOISE: readonly string[] = ['off', 'browser', 'rnnoise', 'gtcrn']
const MODES: readonly string[] = ['voice', 'ptt', 'open']

function personName(id: string): string | null {
  for (const c of sessionStore.get().channels) {
    const m = c.members.find((x) => x.id === id)
    if (m) return m.name
  }
  return null
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** Applies one command through the functions the UI itself uses. Returns false when it was not understood. */
export function applyCommand(action: string, args: unknown, from?: string): boolean {
  const a = isRecord(args) ? args : {}
  const s = sessionStore.get()
  switch (action) {
    case 'sync':
      sendState()
      sendHistory()
      return true
    case 'mute':
      if (typeof a.on !== 'boolean') return false
      if (a.on !== s.muted) toggleMute()
      else if (!a.on && s.deafened) toggleMute() // unmute while deafened brings the user fully back
      return true
    case 'deafen':
      if (typeof a.on !== 'boolean') return false
      if (a.on !== s.deafened) toggleDeafen()
      return true
    case 'move':
      if (typeof a.channel !== 'string') return false
      moveToChannel(a.channel)
      return true
    case 'volume': {
      if (typeof a.id !== 'string' || typeof a.percent !== 'number' || !Number.isFinite(a.percent)) return false
      const name = personName(a.id)
      if (!name) return false
      setVolume(name, Math.min(200, Math.max(0, a.percent)))
      return true
    }
    case 'local_mute': {
      if (typeof a.id !== 'string' || typeof a.on !== 'boolean') return false
      const name = personName(a.id)
      if (!name) return false
      if (isLocalMuted(name) !== a.on) toggleLocalMute(name)
      return true
    }
    case 'sound':
      return typeof a.sound === 'string' && SOUNDS.some((x) => x.id === a.sound) && sendSound(a.sound)
    case 'clip':
      void clipNow()
      return true
    case 'replay':
      void replayNow()
      return true
    case 'lineup':
      void saveLineup()
      return true
    case 'clips_list':
      sendClipList(from)
      return true
    case 'clip_get': {
      const c = typeof a.id === 'string' ? clipsStore.get().clips.find((x) => x.id === a.id) : undefined
      if (!c) return false
      queueClip(c, from, true)
      return true
    }
    case 'rtc':
      // The phone's direct video link (deck-rtc.ts). Deck tabs get the video over a BroadcastChannel instead.
      return !!from && !isLocalPhone(from) && rtcSignal(from, a)
    case 'clip_keep':
      if (typeof a.id !== 'string' || typeof a.saved !== 'boolean') return false
      void keepMoment(a.id, a.saved).then(() => sendClipList(from))
      return true
    case 'clip_delete':
      if (typeof a.id !== 'string') return false
      void deleteClip(a.id).then(() => sendClipList(from))
      return true
    case 'chat':
      return typeof a.text === 'string' && sendChat(a.text)
    case 'setting':
      return applySetting(a.key, a.value)
    case 'plans':
      if (!from || typeof a.map !== 'string' || !/^[a-z0-9_]{1,24}$/.test(a.map)) return false
      planMaps.set(from, a.map)
      sendPlans(from, a.map)
      return true
    case 'plan_keep': {
      const s = roomPlans.get().shown
      if (!s || hasPlan(s.id)) return false
      return savePlan(s.m, copyPlan(s.plan))
    }
    default:
      return false
  }
}

// ---- my plans on the phone: it asks for a map, and gets them again whenever they change --------------------------

/** The map each deck last asked plans for. */
const planMaps = new Map<string, string>()
let plansTimer = 0

function sendPlans(to: string, map: string) {
  // Under the 64 KiB frame once in base64: the plans made last go first if a map has very many.
  let list = plansFor(playbook.get().items, map).map(fitPlan)
  const size = () => new TextEncoder().encode(JSON.stringify(list)).length
  while (list.length && size() > 44_000) list = list.slice(0, -1)
  const body: DeckPlans = { m: map, plans: list }
  out({ t: 'deck_clip', id: PLANS_ID, seq: 0, total: 1, d: toBase64(new TextEncoder().encode(JSON.stringify(body))), to })
}

playbook.subscribe(() => {
  window.clearTimeout(plansTimer)
  plansTimer = window.setTimeout(() => {
    const here = new Set(deckStore.get().phones.map((p) => p.id))
    for (const [phone, map] of planMaps) {
      if (here.has(phone)) sendPlans(phone, map)
      else planMaps.delete(phone)
    }
  }, 400)
})

function applySetting(key: unknown, value: unknown): boolean {
  switch (key) {
    case 'transmitMode':
      if (typeof value !== 'string' || !MODES.includes(value)) return false
      updateSettings({ transmitMode: value as DeckMode })
      return true
    case 'suppression':
      if (typeof value !== 'string' || !NOISE.includes(value)) return false
      updateSettings({ suppression: value as DeckNoise })
      return true
    case 'threshold':
      if (typeof value !== 'number' || !Number.isFinite(value)) return false
      updateSettings({ threshold: Math.min(-10, Math.max(-80, Math.round(value))) })
      return true
    case 'micId':
      if (typeof value !== 'string' || (value !== '' && !devices.inputs.some((d) => d.id === value))) return false
      updateSettings({ micId: value })
      return true
    case 'outputId':
      if (typeof value !== 'string' || (value !== '' && !devices.outputs.some((d) => d.id === value))) return false
      updateSettings({ outputId: value })
      return true
    case 'cues':
      if (typeof value !== 'boolean') return false
      updateSettings({ cues: value })
      return true
    case 'outputVolume':
      if (typeof value !== 'number' || !Number.isFinite(value)) return false
      updateSettings({ outputVolume: Math.min(100, Math.max(0, Math.round(value))) })
      // The PC has no master volume control of its own, so say who turned everyone down to nothing.
      if (Math.round(value) <= 0) pushNotice('info', 'The phone turned the volume to 0')
      return true
    default:
      return false
  }
}

// ---- server messages --------------------------------------------------------------------------

function onServerMessage(m: ServerMessage) {
  switch (m.t) {
    case 'welcome':
      // A new socket has no deck: the old token died with the old one.
      if (deckStore.get().phase !== 'off') resetRemote()
      if (!hasLocal()) stopLevels()
      tokenSpace = sessionStore.get().space
      if (!tokens.length) tokens = loadTokens()
      if (tokens.length) sendDeck({ t: 'deck_restore', tokens })
      if (wanted) requestCode()
      return
    case 'deck_ready':
      deckStore.patch({ phase: 'ready', code: m.code, url: deckUrl(sessionStore.get().space, m.code), expiresAt: Date.now() + m.ttl * 1000 })
      return
    case 'deck_joined': {
      const phones = [...deckStore.get().phones.filter((p) => p.id !== m.phone), { id: m.phone, at: Date.now() }]
      // The code was used up by this phone.
      if (m.token) {
        tokenSpace = sessionStore.get().space
        tokens = [...tokens.filter((t) => t !== m.token), m.token].slice(-2)
        saveTokens()
      }
      deckStore.patch({ phones, phase: 'ready', code: null, url: null })
      forgetSent(m.phone)
      sendState(m.phone)
      sendHistory(m.phone)
      sendBacklog(m.phone)
      startLevels()
      return
    }
    case 'deck_left': {
      const phones = deckStore.get().phones.filter((p) => p.id !== m.phone)
      dropRtc(m.phone)
      deckStore.patch({ phones })
      forgetSent(m.phone)
      if (phones.length === 0) stopLevels()
      return
    }
    case 'tac':
      // Answers and other people's strokes from the room reach the deck tabs too (they have no room socket of their own).
      toLocalDecks(m as unknown as Record<string, unknown>)
      return
    case 'deck_cmd':
      applyCommand(m.action, m.args, m.from)
      return
  }
}

setDeckHandler(onServerMessage)

// ---- keep the phone current -------------------------------------------------------------------------

sessionStore.subscribe(() => {
  if (sessionStore.get().phase !== 'room' && deckStore.get().phase !== 'off') {
    // We left the space: the server dropped everything with our socket, and so do we.
    resetRemote()
    forgetTokens()
    // Local decks stay: they are told the room is gone (state.socket) by the snapshot below.
    if (!hasLocal()) return
  }
  scheduleState()
})
settingsStore.subscribe(scheduleState)
// Game data reaches the phone at most 4 a second, and only when it changed (`ago` alone does not count).
let gameSig = ''
let gameSentAt = 0
let gameTimer = false
function gameChanged() {
  if (deckStore.get().phones.length === 0 || gameTimer) return
  const wait = Math.max(0, 250 - (performance.now() - gameSentAt))
  gameTimer = true
  // Not a plain timer: the PC tab is hidden behind the game, where those wait a second or more.
  bgTimeout(() => {
    gameTimer = false
    const g = buildGame()
    const sig = g ? JSON.stringify({ ...g, ago: 0, now: 0 }) : ''
    if (sig === gameSig) return
    gameSig = sig
    gameSentAt = performance.now()
    scheduleState()
  }, wait)
}
gameStore.subscribe(gameChanged)
squadStore.subscribe(gameChanged)
recorderStore.subscribe(scheduleState)
noticeStore.subscribe(scheduleState)

let lastChatId = 0
chatStore.subscribe(() => {
  const msgs = chatStore.get().messages
  const fresh = msgs.filter((x) => x.id > lastChatId)
  if (msgs.length) lastChatId = Math.max(lastChatId, msgs[msgs.length - 1].id)
  if (!deckStore.get().phones.length) return
  if (fresh.length === 0) return
  // Normally one message; after a reconnect the server repeats history, which `full` replaces on the phone.
  if (fresh.length === 1 && msgs.length > 1) {
    out({ t: 'deck_chat', m: fresh.map(trimChat), full: false })
  } else sendHistory()
})

async function readDevices() {
  try {
    const list = await navigator.mediaDevices.enumerateDevices()
    const pick = (kind: MediaDeviceKind) => {
      const seen = new Set<string>()
      return list
        .filter((d) => d.kind === kind && !seen.has(d.deviceId) && seen.add(d.deviceId))
        .map((d, i) => ({ id: d.deviceId, label: d.label || `${kind === 'audioinput' ? 'Microphone' : 'Speakers'} ${i + 1}` }))
    }
    devices = { inputs: pick('audioinput'), outputs: pick('audiooutput') }
    scheduleState()
  } catch {
    // no media devices API: the phone just shows an empty list
  }
}
if (navigator.mediaDevices) {
  void readDevices()
  navigator.mediaDevices.addEventListener?.('devicechange', () => void readDevices())
}
// Labels appear once the mic is allowed, which happens when joining: read the list again on entering a room.
let wasInRoom = false
sessionStore.subscribe(() => {
  const inRoom = sessionStore.get().phase === 'room'
  if (inRoom && !wasInRoom) void readDevices()
  wasInRoom = inRoom
})

initDeckRtc((to, msg) => out({ ...msg, to }))
