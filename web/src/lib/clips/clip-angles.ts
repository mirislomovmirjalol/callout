// Multi-angle clips: when I keep a clip, teammates with Record on send me their view of the same moment.
// Times are durations relative to now (PC clocks differ). The server only relays (see cloud core/clip.rs).
import { angleWindow, MAX_VIEW_BYTES, partCount, PART_BYTES } from './clip-angles-core'
import { saveClip, type Clip } from './clips'
import { cutWindow, recorderStore } from './recorder'
import { sendDeck, sessionStore, setRoomClipHandler } from '@/lib/call/session'
import { settingsStore } from '@/lib/app/settings'
import { createStore } from '@/lib/app/store'
import type { ServerMessage } from '@/lib/call/protocol'

const TIMEOUT_MS = 60_000
const PACE_MS = 25 // ~1.2 MB/s, under the server's 2 MB/s

/** Per clip of mine: transfers in flight and the names that already arrived. The Moments UI shows "Getting Bek's view…". */
export const angleStore = createStore<Record<string, { pending: number; got: string[] }>>({})

interface Transfer {
  clipId: string
  base: Clip
  name: string
  mime: string
  total: number
  parts: string[]
  have: number
  timer: ReturnType<typeof setTimeout>
}

/** My clips that I asked about (id -> the clip), and the transfers coming in (`clipId|from`). */
const asked = new Map<string, Clip>()
const incoming = new Map<string, Transfer>()
const serving = new Set<string>()

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const nameOf = (id: string) => sessionStore.get().channels.flatMap((c) => c.members).find((m) => m.id === id)?.name ?? 'Teammate'

function bump(clipId: string, patch: (e: { pending: number; got: string[] }) => { pending: number; got: string[] }) {
  const s = angleStore.get()
  angleStore.set({ ...s, [clipId]: patch(s[clipId] ?? { pending: 0, got: [] }) })
}

/** Ask the room for their views of this clip. Call when the user keeps it. */
export function requestAngles(clip: Clip): void {
  if (clip.parent || !sessionStore.get().selfId) return
  const w = angleWindow(clip.at, clip.ms, Date.now())
  if (!w) return
  asked.set(clip.id, clip)
  sendDeck({ t: 'clip_req', id: clip.id, ...w })
}

// ---- teammate side ---------------------------------------------------------------------------

const b64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

async function serve(from: string, id: string, endAgoMs: number, ms: number) {
  if (!settingsStore.get().shareAngles || recorderStore.get().state !== 'on' || serving.has(id)) return
  serving.add(id)
  try {
    const cut = await cutWindow(endAgoMs, ms)
    if (!cut || cut.blob.size > MAX_VIEW_BYTES) return
    const bytes = new Uint8Array(await cut.blob.arrayBuffer())
    const total = partCount(bytes.length)
    for (let seq = 0; seq < total; seq++) {
      const data = b64(bytes.subarray(seq * PART_BYTES, (seq + 1) * PART_BYTES))
      if (!sendDeck({ t: 'clip_part', to: from, id, seq, total, mime: cut.blob.type || 'video/mp4', data })) return
      await sleep(PACE_MS)
    }
  } catch {
    // no view this time
  } finally {
    serving.delete(id)
  }
}

// ---- my side -----------------------------------------------------------------------------------

function drop(key: string, t: Transfer) {
  clearTimeout(t.timer)
  if (incoming.delete(key)) bump(t.clipId, (e) => ({ ...e, pending: Math.max(0, e.pending - 1) }))
}

function onPart(msg: Extract<ServerMessage, { t: 'clip_part' }>) {
  const base = asked.get(msg.id)
  if (!base || typeof msg.data !== 'string' || !Number.isInteger(msg.seq) || !Number.isInteger(msg.total)) return
  if (msg.total < 1 || msg.total > 1000 || msg.seq < 0 || msg.seq >= msg.total) return
  const key = `${msg.id}|${msg.from}`
  let t = incoming.get(key)
  if (!t) {
    t = { clipId: msg.id, base, name: nameOf(msg.from), mime: msg.mime || 'video/mp4', total: msg.total, parts: [], have: 0, timer: setTimeout(() => incoming.has(key) && drop(key, t!), TIMEOUT_MS) }
    incoming.set(key, t)
    bump(msg.id, (e) => ({ ...e, pending: e.pending + 1 }))
  }
  if (msg.total !== t.total || t.parts[msg.seq] !== undefined) return
  t.parts[msg.seq] = msg.data
  if (++t.have < t.total) return
  const done = t
  drop(key, done)
  try {
    const blob = new Blob(done.parts.map((p) => Uint8Array.from(atob(p), (c) => c.charCodeAt(0))), { type: done.mime })
    void saveClip({ kind: base.kind, blob, at: base.at, map: base.map, round: base.round, title: base.title, ms: base.ms, saved: true, match: base.match, parent: base.id, owner: done.name }).then(() =>
      bump(done.clipId, (e) => ({ ...e, got: [...e.got, done.name] })),
    )
  } catch {
    // a broken transfer is dropped
  }
}

let started = false

/** Listens for teammates' requests and parts. Call once at startup. */
export function startClipAngles() {
  if (started) return
  started = true
  setRoomClipHandler((m) => {
    if (m.from === sessionStore.get().selfId) return
    if (m.t === 'clip_req') {
      if (typeof m.id === 'string' && Number.isFinite(m.endAgoMs) && Number.isFinite(m.ms)) void serve(m.from, m.id, m.endAgoMs, m.ms)
    } else onPart(m)
  })
}
