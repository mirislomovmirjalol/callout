import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FRAME_MS, MicWatcher, WatchArbiter, type Frame, type WatchContext } from '../src/lib/audio/mic-watch-core.ts'

const ctx = (patch: Partial<WatchContext> = {}): WatchContext => ({
  micGainDb: 0,
  micAuto: false,
  echoCancellation: true,
  suppression: 'rnnoise',
  micId: 'a',
  trackLive: true,
  trackMuted: false,
  trackLabel: 'USB Microphone',
  devices: [
    { id: 'default', label: 'Default' },
    { id: 'a', label: 'USB Microphone' },
    { id: 'b', label: 'Webcam' },
  ],
  names: { p1: 'Malika' },
  ...patch,
})

const frame = (t: number, patch: Partial<Frame> = {}): Frame => ({ t, peak: 0.2, rmsDb: -40, clipped: 0, procDb: -50, speaking: false, remote: {}, ...patch })

/** Runs `seconds` of frames through the analyzer and the arbiter. */
function run(seconds: number, make: (i: number) => Partial<Frame>, c = ctx()) {
  const watcher = new MicWatcher()
  const arbiter = new WatchArbiter()
  const shown: Array<{ t: number; kind: string | null }> = []
  const n = Math.round((seconds * 1000) / FRAME_MS)
  for (let i = 0; i < n; i++) {
    const t = i * FRAME_MS
    const f = frame(t, make(i))
    watcher.push(f)
    shown.push({ t, kind: arbiter.update(t, watcher.assess(c), f.speaking) })
  }
  return { shown, last: shown[shown.length - 1].kind }
}

// A burst of voice 600 ms long every 2 s, with room noise between.
const talking =
  (extra: (speaking: boolean) => Partial<Frame> = () => ({})) =>
  (i: number): Partial<Frame> => {
    const speaking = i % 40 < 12
    return { speaking, rmsDb: speaking ? -22 : -58, peak: speaking ? 0.2 : 0.002, procDb: speaking ? -22 : -58, ...extra(speaking) }
  }

const clipping = (s: boolean): Partial<Frame> => (s ? { clipped: 40, peak: 1 } : {})

test('clean talking shows nothing', () => {
  assert.equal(run(30, talking()).last, null)
})

test('clipping is raised after a few seconds', () => {
  const r = run(20, talking(clipping))
  assert.equal(r.last, 'clipping')
  const first = r.shown.find((s) => s.kind === 'clipping')
  assert.ok(first && first.t >= 3000, 'debounced')
})

test('digital silence means the system muted the mic', () => {
  assert.equal(run(15, () => ({ peak: 0, rmsDb: -180, procDb: -180 })).last, 'silent')
})

test('a lost device wins over everything', () => {
  assert.equal(run(15, talking(clipping), ctx({ trackLive: false })).last, 'device-gone')
})

test('a quiet voice is reported', () => {
  assert.equal(run(30, talking((s) => (s ? { rmsDb: -52, procDb: -52 } : { rmsDb: -75, procDb: -75 }))).last, 'quiet')
})

test('a loud room is reported when the filtered signal stays noisy', () => {
  assert.equal(run(30, talking((s) => (s ? { procDb: -22 } : { procDb: -30, rmsDb: -30 }))).last, 'noisy')
})

test('echo: the mic follows a remote voice while I am not speaking', () => {
  const r = run(30, (i) => {
    const on = i % 50 < 20
    return { speaking: false, rmsDb: on ? -35 : -62, procDb: on ? -35 : -62, peak: 0.02, remote: { p1: on ? -20 : -90 } }
  })
  assert.equal(r.last, 'echo')
})

test('an issue never appears or changes in the middle of a sentence', () => {
  const r = run(30, talking(clipping))
  let prev: string | null = null
  for (const s of r.shown) {
    if (s.kind !== prev) {
      assert.equal((s.t / FRAME_MS) % 40 >= 12, true, `changed at ${s.t} while speaking`)
      prev = s.kind
    }
  }
  assert.equal(prev, 'clipping')
})

test('hysteresis: two stray hot frames never start an issue', () => {
  const r = run(30, (i) => ({ ...talking()(i), clipped: i === 40 || i === 200 ? 5 : 0 }))
  assert.equal(r.last, null)
})

test('after a fix the issue stays away for a while', () => {
  const a = new WatchArbiter()
  const found = new Map([['clipping' as const, { truth: 'raise' as const }]])
  let shown: string | null = null
  for (let t = 0; t < 5000; t += FRAME_MS) shown = a.update(t, found, false)
  assert.equal(shown, 'clipping')
  a.snooze('clipping', 5000)
  for (let t = 5000; t < 20000; t += FRAME_MS) shown = a.update(t, found, false)
  assert.equal(shown, null)
})
