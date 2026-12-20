// The seat finder, live. While voice positions are on and at least 3 of us sit in the same club, it measures how
// each club teammate's voice leaks into my raw mic (seats-core.ts), shares my row with the club over the signalling
// channel, and orders the club once the table is clear (positions.ts then places the voices by that row).
// It listens to copies of the streams through its own worklet: nothing on the voice path waits for it.
import { addModuleOnce } from './audio'
import { seatStore } from './positions'
import { LeakMeter, solveSeats, type Leak, type Row } from './seats-core'

/** Club teammates measured at once: the worklet's inputs after the mic. */
const MAX = 9
/** How often my row goes to the club and the table is solved again. */
const SHARE_MS = 10_000

export interface SeatSetup {
  ctx: AudioContext
  me: string
  /** Club teammates by id; with fewer than 2 there is nothing to order and the finder stops. */
  club: string[]
  /** My raw microphone (before our noise filter, so the leaks are still in it). */
  mic: () => MediaStream | null
  /** A teammate's received voice, null before it arrives. */
  streamOf: (id: string) => MediaStream | null
  /** Sends my row to one teammate. */
  send: (to: string, row: Row) => void
}

interface Slot {
  id: string
  stream: MediaStream
  source: MediaStreamAudioSourceNode
}

let setup: SeatSetup | null = null
let node: AudioWorkletNode | null = null
let sink: GainNode | null = null
let mic: { stream: MediaStream; source: MediaStreamAudioSourceNode } | null = null
let slots: Array<Slot | null> = []
let meter = new LeakMeter()
let rows: Record<string, Row> = {}
let timer: ReturnType<typeof setInterval> | undefined
let token = 0
let frames = 0

export interface SeatDebug {
  status: string
  frames: number
  hears: string[]
  rows: Record<string, Row>
}

/** What the finder knows right now (window.__callout.seats() in the console: the way to look at a real club). */
export function seatDebug(): SeatDebug {
  return { status: seatStore.get().status, frames, hears: slots.flatMap((s) => (s ? [s.id] : [])), rows: { ...rows, ...(setup ? { [setup.me]: meter.row(0) } : {}) } }
}

/** Starts, updates or stops the finder. Cheap to call often: it only rewires what changed. */
export function syncSeats(next: SeatSetup | null) {
  if (!next || next.club.length < 2) {
    stopSeats()
    return
  }
  const fresh = !setup || setup.ctx !== next.ctx || setup.me !== next.me
  if (fresh) stopSeats()
  setup = next
  if (fresh) void start(next.ctx)
  else wire()
}

async function start(ctx: AudioContext) {
  const mine = ++token
  seatStore.set({ row: null, status: 'listening' })
  try {
    await addModuleOnce(ctx, '/worklets/seat-meter.js')
    if (mine !== token || !setup) return
    node = new AudioWorkletNode(ctx, 'seat-meter', { numberOfInputs: MAX + 1, numberOfOutputs: 1, outputChannelCount: [1] })
    node.port.onmessage = (event: MessageEvent<Float32Array>) => take(event.data)
    sink = ctx.createGain()
    sink.gain.value = 0
    node.connect(sink).connect(ctx.destination)
    slots = new Array<Slot | null>(MAX).fill(null)
    wire()
    timer = setInterval(share, SHARE_MS)
  } catch {
    // No finder this time: say so, so the page offers the one-tap sides instead of "finding the seats".
    if (mine !== token) return
    const keep = setup
    stopSeats()
    setup = keep
  }
}

/** Connects my mic and every club teammate's voice that has arrived; lets go of whoever left. */
function wire() {
  if (!setup || !node) return
  const { ctx, club } = setup
  const stream = setup.mic()
  if (mic && mic.stream !== stream) {
    mic.source.disconnect()
    mic = null
  }
  if (!mic && stream && stream.getAudioTracks().length) {
    const source = ctx.createMediaStreamSource(stream)
    source.connect(node, 0, 0)
    mic = { stream, source }
  }
  slots.forEach((slot, i) => {
    if (!slot) return
    const gone = !club.includes(slot.id)
    if (gone || setup!.streamOf(slot.id) !== slot.stream) {
      slot.source.disconnect()
      slots[i] = null
    }
    if (gone) {
      meter.forget(slot.id)
      delete rows[slot.id]
    }
  })
  for (const id of club) {
    if (slots.some((s) => s?.id === id)) continue
    const free = slots.indexOf(null)
    const voice = setup.streamOf(id)
    if (free < 0 || !voice || !voice.getAudioTracks().length) continue
    const source = ctx.createMediaStreamSource(voice)
    source.connect(node, 0, free + 1)
    slots[free] = { id, stream: voice, source }
  }
}

function take(batch: Float32Array) {
  const width = MAX + 1
  for (let at = 0; at + width <= batch.length; at += width) {
    const streams: Record<string, number> = {}
    slots.forEach((slot, i) => {
      if (slot) streams[slot.id] = batch[at + i + 1]
    })
    meter.push(batch[at], streams)
    frames += 1
  }
}

/** Every few seconds: send my row to the club, then order the table if it is clear. */
function share() {
  if (!setup) return
  wire()
  const { me, club } = setup
  const row = meter.row()
  rows[me] = row
  if (Object.keys(row).length) for (const id of club) setup.send(id, row)
  const ids = [me, ...club]
  const seating = solveSeats(ids, rows)
  const kept = seatStore.get().row
  const stillFits = !!kept && kept.length === ids.length && ids.every((id) => kept.includes(id))
  // A found row stays until a clearer one replaces it or the club changes: voices must not wander back and forth.
  if (seating) seatStore.set({ row: seating.row, status: 'found' })
  else if (!stillFits) seatStore.set({ row: null, status: 'listening' })
}

/** A club teammate's row arrived. */
export function receiveSeatRow(from: string, raw: unknown) {
  if (!setup?.club.includes(from)) return
  const row = cleanRow(raw)
  if (row) rows[from] = row
}

function cleanRow(raw: unknown): Row | null {
  if (!raw || typeof raw !== 'object') return null
  const out: Row = {}
  for (const [id, value] of Object.entries(raw as Record<string, unknown>).slice(0, 16)) {
    if (!value || typeof value !== 'object') continue
    const v = value as Record<string, unknown>
    const keys = ['db', 'fit', 'peak', 'secs', 'lagMs'] as const
    if (!keys.every((k) => typeof v[k] === 'number' && Number.isFinite(v[k]))) continue
    out[id] = Object.fromEntries(keys.map((k) => [k, v[k]])) as unknown as Leak
  }
  return out
}

export function stopSeats() {
  token += 1
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
  mic?.source.disconnect()
  for (const slot of slots) slot?.source.disconnect()
  if (node) {
    node.port.postMessage('stop')
    node.port.onmessage = null
    node.disconnect()
  }
  sink?.disconnect()
  node = sink = mic = setup = null
  slots = []
  meter = new LeakMeter()
  rows = {}
  frames = 0
  if (seatStore.get().status !== 'off' || seatStore.get().row) seatStore.set({ row: null, status: 'off' })
}
