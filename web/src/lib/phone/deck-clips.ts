// Clips from the PC to the phones: the queue, the Moments list, and the small death clip sent at once.
import { PIECES_PER_TICK, backlog, canSendPiece } from '@/lib/clips/clip-send-core'
import { clipsStore, type Clip } from '@/lib/clips/clips'
import { phoneDeathClip } from '@/lib/clips/clips-auto'
import { deckBuffered } from '@/lib/call/session'
import { CLIP_CHUNK_BYTES, CLIP_LIST_ID, type DeckClipInfo } from './deck-protocol'
import { streamingTo } from './deck-rtc'
import { deckStore, out, toBase64 } from './deck-wire'

/** Per phone: the clip ids it has been sent. A phone that joins again starts empty (it may have reloaded). */
const sentTo = new Map<string, Set<string>>()
export const forgetSent = (phone: string) => sentTo.delete(phone)
/** Clips from before this page loaded are not new: they only go out as a joining phone's backlog. */
const pageStart = Date.now()

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** A yield that a background tab does not slow down (timers there wait at least 1 s; messages do not). */
const yieldNow = () =>
  new Promise<void>((r) => {
    const ch = new MessageChannel()
    ch.port1.onmessage = () => r()
    ch.port2.postMessage(0)
  })

interface ClipJob {
  c: Clip
  to?: string
  req: boolean
  cancel: boolean
}

/** Sends one clip in order, a few pieces per turn, holding back while the socket is backed up so voice messages are never late. */
async function sendClip(job: ClipJob): Promise<void> {
  const { c, to, req } = job
  const total = Math.max(1, Math.ceil(c.blob.size / CLIP_CHUNK_BYTES))
  for (let seq = 0; seq < total; seq++) {
    let spins = 0
    while (!canSendPiece(deckBuffered())) {
      if (!deckStore.get().phones.length || job.cancel) return
      // Short waits by message, not timer, so a hidden tab keeps its pace; back off a little if the socket stays full.
      if (++spins > 200) await sleep(20)
      else await yieldNow()
    }
    if (!deckStore.get().phones.length || job.cancel) return
    const bytes = new Uint8Array(await c.blob.slice(seq * CLIP_CHUNK_BYTES, (seq + 1) * CLIP_CHUNK_BYTES).arrayBuffer())
    const meta = seq === 0 ? { kind: c.kind, title: c.title, map: c.map, round: c.round, at: c.at, mime: c.blob.type || 'video/mp4', ms: c.ms, ...(req ? { req: true } : c.kind === 'death' ? { death: true } : {}) } : undefined
    if (!out({ t: 'deck_clip', id: c.id, seq, total, d: toBase64(bytes), ...(meta ? { meta } : {}), ...(to ? { to } : {}) })) return
    if ((seq + 1) % PIECES_PER_TICK === 0) await yieldNow()
  }
}

/** One clip at a time (the phone keeps one in flight). A clip the user asked for goes first and stops the one being sent. */
const clipJobs: ClipJob[] = []
let clipCurrent: ClipJob | null = null
async function pumpClips() {
  if (clipCurrent) return
  while (clipJobs.length) {
    clipCurrent = clipJobs.shift()!
    const job = clipCurrent
    await sendClip(job).catch(() => undefined)
    // An interrupted automatic clip is sent again after the one asked for.
    if (job.cancel && !job.req) clipJobs.push({ ...job, cancel: false })
    clipCurrent = null
  }
}
export function queueClip(c: Clip, to?: string, req = false) {
  const targets = to ? [to] : deckStore.get().phones.map((p) => p.id)
  if (!req) targets.forEach((id) => sentTo.set(id, (sentTo.get(id) ?? new Set()).add(c.id)))
  const job: ClipJob = { c, to, req, cancel: false }
  if (req) {
    for (let i = clipJobs.length - 1; i >= 0; i--) if (clipJobs[i].req) clipJobs.splice(i, 1) // only the newest ask counts
    clipJobs.unshift(job)
    if (clipCurrent && !(clipCurrent.req && clipCurrent.c.id === c.id)) clipCurrent.cancel = true
  } else if (c.kind === 'death') clipJobs.splice(clipJobs.findIndex((j) => !j.req) === -1 ? clipJobs.length : clipJobs.findIndex((j) => !j.req), 0, job)
  else clipJobs.push(job)
  void pumpClips()
}

/** The Moments list (no video): every clip's facts, newest first. */
export function sendClipList(to?: string) {
  const list: DeckClipInfo[] = clipsStore.get().clips.map((c) => ({ id: c.id, kind: c.kind, title: c.title, map: c.map, round: c.round, at: c.at, ms: c.ms, saved: !!c.saved, match: c.match ?? '', ...(c.parent ? { parent: c.parent } : {}), ...(c.owner ? { owner: c.owner } : {}), ...(c.nade ? { nade: c.nade } : {}), ...(c.side ? { side: c.side } : {}) }))
  out({ t: 'deck_clip', id: CLIP_LIST_ID, seq: 0, total: 1, d: toBase64(new TextEncoder().encode(JSON.stringify(list))), ...(to ? { to } : {}) })
}

/** A phone just joined: the newest death clip and the last 3 others it does not have yet. */
export function sendBacklog(phone: string) {
  const has = sentTo.get(phone) ?? new Set<string>()
  // Only the newest death clip: the rest the phone fetches when they are opened in Moments.
  for (const c of backlog(clipsStore.get().clips.filter((x) => !x.parent), has).filter((x) => x.kind === 'death').slice(0, 1)) queueClip(c, phone)
}

clipsStore.subscribe(() => {
  const phones = deckStore.get().phones
  if (!phones.length) return
  // Full-quality death clips stay in Moments: the phones got the small one at once (below), or cut it themselves.
  // Lineups wait in the library until the phone asks for one.
  const fresh = clipsStore.get().clips.filter((c) => c.at >= pageStart && !c.parent && c.kind !== 'death' && c.kind !== 'lineup')
  for (const c of fresh.reverse()) {
    const lacking = phones.filter((p) => !sentTo.get(p.id)?.has(c.id))
    if (lacking.length === phones.length) queueClip(c)
    else lacking.forEach((p) => queueClip(c, p.id))
  }
})

// ---- the death clip, small and at once ---------------------------------------------------------------------------

// Phones that stream the live video build the clip themselves; the others get the small clip, sent at once (not behind
// a bigger clip in the queue: the phone keeps two clips in flight).
phoneDeathClip.subscribe(() => {
  const d = phoneDeathClip.get().clip
  if (!d) return
  const c = { ...d, kind: 'death' } as Clip
  for (const p of deckStore.get().phones) {
    if (streamingTo(p.id)) continue
    sentTo.set(p.id, (sentTo.get(p.id) ?? new Set()).add(c.id))
    void sendClip({ c, to: p.id, req: false, cancel: false }).catch(() => undefined)
  }
})
