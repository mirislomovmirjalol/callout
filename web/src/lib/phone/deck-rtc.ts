// The PC end of the phones' live video: a direct WebRTC DataChannel to each phone deck (signalled through the deck
// relay: `deck_rtc` down, `deck_cmd rtc` up), carrying the recorder's small stream (live-video-core.ts). Deck tabs of
// this browser get the same stream over a BroadcastChannel instead. Nothing flows unless the deck says it is watching
// (visible, recording on) and the game is live or not connected at all, so a phone in a pocket costs no data.
import { isLocalId } from './deck-local-core'
import { gameStore, onGame } from '@/lib/game/game'
import {
  LIVE_CHANNEL,
  MAX_CHUNK_BYTES,
  MAX_DC_BUFFER,
  PHONE_RING_SECONDS,
  WANT_TTL_MS,
  packCfg,
  packChunk,
  type LiveChunk,
} from '@/lib/clips/live-video-core'
import { lowBacklog, lowConfig, lowTsAt, onLowVideo, recorderStore, type LowEvent } from '@/lib/clips/recorder'
import { roomIceServers } from '@/lib/call/session'

type Send = (to: string, msg: Record<string, unknown>) => boolean

interface Link {
  pc: RTCPeerConnection
  dc: RTCDataChannel
  /** Watching until (this PC's clock); 0 = not watching. */
  wantUntil: number
  /** Drop deltas until a keyframe (a gap, or nothing sent yet). */
  needKey: boolean
}

let send: Send = () => false
const links = new Map<string, Link>()
/** Deck tabs of this browser that are watching, until when. */
const localWant = new Map<string, number>()
let localNeedKey = true
let ch: BroadcastChannel | null = null

const now = () => Date.now()
/**
 * Worth streaming: the game is sending (GSI heartbeats every 10 s even when nothing changes), or CS2 is not connected
 * at all (solo mode: the player taps Replay, so the phone needs the seconds before it). CS2 connected and in the menu: no.
 */
const gameLive = () => {
  const g = gameStore.get()
  const quiet = !g.seenAt || now() - g.seenAt > 20_000
  return quiet || !!g.live
}

/** Wired once by deck-host with its way to reach one phone. */
export function initDeckRtc(fn: Send) {
  send = fn
  onLowVideo(onLow)
  if (typeof BroadcastChannel !== 'undefined' && !ch) {
    ch = new BroadcastChannel(LIVE_CHANNEL)
    ch.onmessage = (e: MessageEvent<{ k?: string; id?: string; on?: boolean }>) => {
      const m = e.data
      if (!m || m.k !== 'want' || typeof m.id !== 'string') return
      const was = [...localWant.values()].some((u) => u > now())
      const fresh = !((localWant.get(m.id) ?? 0) > now())
      if (m.on) localWant.set(m.id, now() + WANT_TTL_MS)
      else localWant.delete(m.id)
      // A deck tab that starts watching gets the setup and the recent seconds at once.
      if (m.on && (fresh || !was)) startLocal()
    }
  }
  recorderStore.subscribe(() => {
    if (recorderStore.get().state !== 'on') dropAll()
  })
}

/** True when this deck sees the live stream right now: it builds the death clip itself, no need to push one. */
export function streamingTo(id: string): boolean {
  // Deck tabs share one channel: any of them watching means all of them get the stream (their ids differ from these).
  if (isLocalId(id)) return [...localWant.values()].some((u) => u > now())
  const l = links.get(id)
  return !!l && l.dc.readyState === 'open' && l.wantUntil > now()
}

/** A phone's signalling, from its `deck_cmd rtc`: `{ want }` asks for a fresh link, `{ sdp }` is its answer. */
export function rtcSignal(from: string, args: Record<string, unknown>): boolean {
  if (args.want === true) {
    void offer(from)
    return true
  }
  if (typeof args.sdp === 'string') {
    const l = links.get(from)
    if (!l || l.pc.signalingState !== 'have-local-offer') return false
    l.pc.setRemoteDescription({ type: 'answer', sdp: args.sdp }).catch(() => drop(from))
    return true
  }
  return false
}

export function drop(id: string) {
  const l = links.get(id)
  if (!l) return
  links.delete(id)
  try {
    l.dc.close()
    l.pc.close()
  } catch {
    // already closed
  }
}

export function dropAll() {
  for (const id of [...links.keys()]) drop(id)
}

/** Waits for every candidate (or `ms`): one message each way, no trickle. */
function gathered(pc: RTCPeerConnection, ms: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const t = window.setTimeout(done, ms)
    function done() {
      window.clearTimeout(t)
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    function check() {
      if (pc.iceGatheringState === 'complete') done()
    }
    pc.addEventListener('icegatheringstatechange', check)
  })
}

async function offer(id: string) {
  drop(id)
  if (recorderStore.get().state !== 'on' || typeof RTCPeerConnection === 'undefined') return
  const ice = roomIceServers()
  let pc: RTCPeerConnection
  try {
    pc = new RTCPeerConnection({ iceServers: ice })
  } catch {
    return
  }
  // Ordered, a few retries: a frame lost for good shows as a gap, which the phone skips to the next keyframe.
  // Reliable: a lost frame would break the picture until the next keyframe; 75 KB/s is easy on Wi-Fi.
  const dc = pc.createDataChannel('v', { ordered: true })
  dc.binaryType = 'arraybuffer'
  const l: Link = { pc, dc, wantUntil: 0, needKey: true }
  links.set(id, l)
  dc.onmessage = (e) => {
    if (typeof e.data !== 'string') return
    let m: { t?: string; on?: boolean }
    try {
      m = JSON.parse(e.data)
    } catch {
      return
    }
    if (m.t !== 'want') return
    const fresh = l.wantUntil <= now()
    l.wantUntil = m.on ? now() + WANT_TTL_MS : 0
    if (m.on && fresh) start(l)
  }
  dc.onclose = () => links.get(id) === l && links.delete(id)
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') drop(id)
  }
  try {
    await pc.setLocalDescription(await pc.createOffer())
    await gathered(pc, 2500)
  } catch {
    drop(id)
    return
  }
  if (links.get(id) !== l || !pc.localDescription) return
  send(id, { t: 'deck_rtc', sdp: pc.localDescription.sdp, ice })
}

/** A deck started watching: the setup, then the last seconds from a keyframe, so it can cut a clip at once. */
function start(l: Link) {
  const cfg = lowConfig()
  if (!cfg || l.dc.readyState !== 'open') return
  try {
    l.dc.send(packCfg(cfg))
    l.needKey = true
    if (gameLive()) for (const c of lowBacklog(PHONE_RING_SECONDS)) sendTo(l, c)
  } catch {
    l.needKey = true
  }
}

function startLocal() {
  const cfg = lowConfig()
  if (!cfg || !ch) return
  ch.postMessage({ k: 'cfg', d: packCfg(cfg) })
  localNeedKey = true
  if (gameLive()) for (const c of lowBacklog(PHONE_RING_SECONDS)) postLocal(c)
}

function sendTo(l: Link, c: LiveChunk) {
  if (l.needKey && !c.key) return
  if (c.data.byteLength > MAX_CHUNK_BYTES || l.dc.bufferedAmount > MAX_DC_BUFFER) {
    l.needKey = true
    return
  }
  l.needKey = false
  l.dc.send(packChunk(c))
}

function postLocal(c: LiveChunk) {
  if (localNeedKey && !c.key) return
  localNeedKey = false
  ch?.postMessage({ k: 'chunk', b: packChunk(c) })
}

function onLow(e: LowEvent) {
  const t = now()
  const live = gameLive()
  for (const l of links.values()) {
    if (l.dc.readyState !== 'open' || l.wantUntil <= t) continue
    try {
      if ('cfg' in e) {
        l.dc.send(packCfg(e.cfg))
        l.needKey = true
      } else if (!live) l.needKey = true
      else sendTo(l, e.chunk)
    } catch {
      l.needKey = true
    }
  }
  if (!ch) return
  let watching = false
  for (const [id, until] of localWant) {
    if (until > t) watching = true
    else localWant.delete(id)
  }
  if (!watching) return
  if ('cfg' in e) {
    ch.postMessage({ k: 'cfg', d: packCfg(e.cfg) })
    localNeedKey = true
  } else if (!live) localNeedKey = true
  else postLocal(e.chunk)
}

// The exact moment I died, on the small stream's own timeline: the phone cuts its clip around it, not around the
// moment it heard of the death (which can be a second or two later).
onGame((ev) => {
  if (ev.ev !== 'death') return
  const ts = lowTsAt(ev.localAt ?? Date.now())
  if (ts === null) return
  const msg = JSON.stringify({ t: 'death', ts })
  for (const l of links.values()) {
    try {
      if (l.dc.readyState === 'open') l.dc.send(msg)
    } catch {
      // the link is going away
    }
  }
  ch?.postMessage({ k: 'death', ts })
})
