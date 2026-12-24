import assert from 'node:assert/strict'
import { test } from 'node:test'
import { angleWindow, partCount } from '../src/lib/clips/clip-angles-core.ts'
import { windowRange, type Piece } from '../src/lib/clips/recorder-core.ts'

const pieces: Piece[] = Array.from({ length: 900 }, (_, i) => ({ ts: Math.round((i * 1e6) / 30), dur: 33333, key: i % 30 === 0, cfg: 1 }))

test('the window is relative to now and skipped when it left the ring', () => {
  assert.deepEqual(angleWindow(1000, 8000, 5000), { endAgoMs: 4000, ms: 8000 })
  assert.equal(angleWindow(1000, 8000, 30_000), null)
  assert.equal(partCount(0), 1)
  assert.equal(partCount(30_001), 2)
})

test('a past window starts at the keyframe before it and ends before the end of the ring', () => {
  const r = windowRange(pieces, 10_000, 8000)!
  assert.ok(pieces[r.start].key)
  const endTs = pieces[899].ts + pieces[899].dur - 10_000_000
  assert.ok(pieces[r.start].ts <= endTs - 8_000_000)
  assert.ok(pieces[r.end - 1].ts < endTs && pieces[r.end].ts >= endTs)
  assert.equal(windowRange(pieces, 60_000, 8000), null)
})
