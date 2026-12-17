// The deck's own copy of the last ~10 s of the PC's small video stream (lib/live-video-core.ts), so a death clip is
// ready the moment it is needed: no transfer, the phone muxes it to MP4 itself. The stream comes over a direct WebRTC
// DataChannel from the PC tab (signalled through the deck relay), or over a BroadcastChannel in a deck tab of the same
// browser. It only flows while this page is visible, Record is on and the game is live.
import { DECK_TAB_PATH } from '@/lib/deck-local-core'
import {
  LIVE_CHANNEL,
  PHONE_CLIP,
  PHONE_RING_SECONDS,
  WANT_EVERY_MS,
  unpackCfg,
  unpackChunk,
  type LiveCfg,
  type LiveChunk,
} from '@/lib/live-video-core'
import { clipRange, trimCount, type Piece } from '@/lib/recorder-core'
import { createStore } from '@/lib/store'
import { command, deck, setRtcHandler } from './client'

/** `up`: the direct link (or the deck-tab channel) is carrying video. The Game tab shows a small dot. */
export const liveLink = createStore<{ up: boolean }>({ up: false })

interface Held extends Piece {
  data: Uint8Array
}

let cfg: LiveCfg | null = null
let pieces: Held[] = []
let lastSeq: number | null = null
let needKey = true
let lastAt = 0

type MuxerMod = typeof import('mp4-muxer')
let muxer: Promise<MuxerMod> | null = null
/** Loaded as soon as video arrives, so a death never waits for the network. */
const loadMuxer = () => (muxer ??= import('mp4-muxer'))

function onCfg(c: LiveCfg | null) {
  if (!c) return
  cfg = c
  pieces = []
  lastSeq = null
  needKey = true
  void loadMuxer().catch(() => (muxer = null))
}

function onChunk(c: LiveChunk | null) {
  if (!c || !cfg) return
  if (lastSeq !== null && c.seq <= lastSeq) return
  // A frame went missing: what follows cannot be decoded until the next keyframe.
  if (lastSeq !== null && c.seq !== lastSeq + 1) needKey = true
  lastSeq = c.seq
  if (needKey && !c.key) return
  needKey = false
  pieces.push({ ts: c.ts, dur: c.dur, key: c.key, cfg: 0, data: c.data })
  const cut = trimCount(pieces, c.ts, PHONE_RING_SECONDS)
  if (cut > 0) pieces = pieces.slice(cut)
  lastAt = Date.now()
  if (local && !liveLink.get().up) liveLink.set({ up: true })
}

/** Video arrived in the last 1.5 s: a death clip can be cut here. */
export const hasLive = () => !!cfg && pieces.length > 0 && Date.now() - lastAt < 1500

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Waits a moment for the seconds after the death, then muxes the last 8 s into an MP4. A Blob URL, or null. */
export async function buildDeathClip(): Promise<string | null> {
  if (!hasLive()) return null
  const mod = loadMuxer()
  await sleep(PHONE_CLIP.afterMs)
  const c = cfg
  const range = clipRange(pieces, PHONE_CLIP.seconds)
  if (!c || !range) return null
  const v = pieces.slice(range.start, range.end)
  try {
    const { ArrayBufferTarget, Muxer } = await mod
    const target = new ArrayBufferTarget()
    const mx = new Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: c.w, height: c.h } })
    const meta: EncodedVideoChunkMetadata = { decoderConfig: { codec: c.codec, codedWidth: c.w, codedHeight: c.h, ...(c.desc ? { description: c.desc } : {}) } }
    const t0 = v[0].ts
    v.forEach((p, i) => mx.addVideoChunkRaw(p.data, p.key ? 'key' : 'delta', p.ts - t0, p.dur, i === 0 ? meta : undefined))
    mx.finalize()
    return URL.createObjectURL(new Blob([target.buffer], { type: 'video/mp4' }))
  } catch {
    return null
  }
}

// ---- the links ---------------------------------------------------------------------------------------------------

const local = location.pathname.replace(/\/$/, '') === DECK_TAB_PATH
let pc: RTCPeerConnection | null = null
let dc: RTCDataChannel | null = null
let askedAt = 0
let wanted = false
let started = false
let localCh: BroadcastChannel | null = null
const localDeckId = `v${Math.random().toString(36).slice(2, 10)}`

/** Watching: the page is on screen, the PC records, and the game is live. */
function wantLive(): boolean {
  const d = deck.get()
  return document.visibilityState === 'visible' && d.link === 'open' && !!d.state?.rec && !!d.state?.game
}

function onData(e: MessageEvent) {
  if (typeof e.data === 'string') {
    try {
      const m = JSON.parse(e.data)
      if (m?.t === 'cfg') onCfg(unpackCfg(m))
    } catch {
      // not ours
    }
  } else if (e.data instanceof ArrayBuffer) onChunk(unpackChunk(e.data))
}

function closePc() {
  const p = pc
  pc = null
  dc = null
  try {
    p?.close()
  } catch {
    // already closed
  }
  liveLink.set({ up: false })
}

function gathered(p: RTCPeerConnection, ms: number): Promise<void> {
  if (p.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const t = window.setTimeout(done, ms)
    function done() {
      window.clearTimeout(t)
      p.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    function check() {
      if (p.iceGatheringState === 'complete') done()
    }
    p.addEventListener('icegatheringstatechange', check)
  })
}

/** The PC's offer (`deck_rtc`): answer it with every candidate in one go. */
async function onOffer(m: Record<string, unknown>) {
  if (typeof m.sdp !== 'string' || typeof RTCPeerConnection === 'undefined') return
  closePc()
  const ice = Array.isArray(m.ice) ? (m.ice as RTCIceServer[]) : []
  let p: RTCPeerConnection
  try {
    p = new RTCPeerConnection({ iceServers: ice })
  } catch {
    return
  }
  pc = p
  p.ondatachannel = (e) => {
    if (pc !== p) return
    const ch = e.channel
    ch.binaryType = 'arraybuffer'
    dc = ch
    ch.onmessage = onData
    ch.onopen = () => {
      if (dc !== ch) return
      liveLink.set({ up: true })
      wanted = false
      tick()
    }
    ch.onclose = () => {
      if (dc === ch) closePc()
    }
  }
  p.onconnectionstatechange = () => {
    if (pc === p && (p.connectionState === 'failed' || p.connectionState === 'closed')) closePc()
  }
  try {
    await p.setRemoteDescription({ type: 'offer', sdp: m.sdp })
    await p.setLocalDescription(await p.createAnswer())
    await gathered(p, 2500)
  } catch {
    if (pc === p) closePc()
    return
  }
  if (pc === p && p.localDescription) command({ action: 'rtc', args: { sdp: p.localDescription.sdp } })
}

/** Every couple of seconds, and on every change: say "watching" (or stop it), and ask for a link when there is none. */
function tick() {
  const want = wantLive()
  if (local) {
    if (want || wanted) localCh?.postMessage({ k: 'want', id: localDeckId, on: want })
    wanted = want
    if ((!want || !hasLive()) && liveLink.get().up) liveLink.set({ up: false })
    return
  }
  if (dc?.readyState === 'open') {
    if (want || wanted) {
      try {
        dc.send(JSON.stringify({ t: 'want', on: want }))
      } catch {
        closePc()
      }
    }
    wanted = want
    return
  }
  wanted = false
  // A link that is being made gets 8 s before we ask again.
  if (want && Date.now() - askedAt > 8000) {
    askedAt = Date.now()
    closePc()
    command({ action: 'rtc', args: { want: true } })
  }
}

/** Once, when the deck starts. */
export function startDeathBuffer() {
  if (started) return
  started = true
  if (local) {
    if (typeof BroadcastChannel === 'undefined') return
    localCh = new BroadcastChannel(LIVE_CHANNEL)
    localCh.onmessage = (e: MessageEvent<{ k?: string; d?: string; b?: ArrayBuffer }>) => {
      const m = e.data
      if (m?.k === 'cfg' && typeof m.d === 'string') {
        try {
          onCfg(unpackCfg(JSON.parse(m.d)))
        } catch {
          // ignore
        }
      } else if (m?.k === 'chunk' && m.b instanceof ArrayBuffer) onChunk(unpackChunk(m.b))
    }
  } else setRtcHandler((m) => void onOffer(m))
  window.setInterval(tick, WANT_EVERY_MS)
  document.addEventListener('visibilitychange', tick)
  // Record or the game turning on starts it without waiting for the next tick; a lost link to the PC ends it.
  let sig = ''
  deck.subscribe(() => {
    const d = deck.get()
    const s = `${d.link}|${!!d.state?.rec}|${!!d.state?.game}`
    if (s === sig) return
    sig = s
    if (d.link !== 'open' && !local) closePc()
    tick()
  })
}
