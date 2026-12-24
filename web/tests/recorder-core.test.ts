import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autoPlan, clipRange, shouldDrop, startIndex, trimCount, wantKeyframe, type Piece } from '../src/lib/clips/recorder-core.ts'
import { pruneIds } from '../src/lib/clips/clips-core.ts'

// 30 fps for 40 s, a keyframe each second, timestamps in microseconds.
const pieces: Piece[] = Array.from({ length: 1200 }, (_, i) => ({ ts: Math.round((i * 1e6) / 30), dur: 33333, key: i % 30 === 0, cfg: 1 }))
const now = pieces[pieces.length - 1].ts

test('trimming drops whole GOPs and keeps at least 32 s', () => {
  const cut = trimCount(pieces, now)
  assert.ok(pieces[cut].key)
  assert.ok(now - pieces[cut].ts >= 32e6)
  assert.ok(now - pieces[cut + 30].ts < 32e6)
  assert.equal(trimCount(pieces.slice(0, 600), pieces[599].ts), 0)
})

test('a clip starts at the keyframe at or before the wanted time', () => {
  const i = startIndex(pieces, 10_500_000)
  assert.equal(i, 300)
  assert.equal(startIndex(pieces, 10_000_000), 300)
  assert.equal(startIndex(pieces.slice(5), 0), 25)
  assert.equal(startIndex([{ ts: 0, dur: 1, key: false, cfg: 1 }], 0), -1)
})

test('a clip range ends at the end and stays within one encoder setup', () => {
  const r = clipRange(pieces, 7)!
  assert.equal(r.end, pieces.length)
  assert.ok(pieces[r.start].key)
  const mixed = pieces.map((p, i) => (i >= 1000 ? { ...p, cfg: 2 } : p))
  assert.equal(clipRange(mixed, 25)!.end, 1000)
  assert.equal(clipRange([], 5), null)
})

test('keyframes every second, frames dropped when the queue is behind', () => {
  assert.equal(wantKeyframe(0, null), true)
  assert.equal(wantKeyframe(900_000, 0), false)
  assert.equal(wantKeyframe(1_000_000, 0), true)
  assert.equal(shouldDrop(2), false)
  assert.equal(shouldDrop(3), true)
})

test('automatic rules', () => {
  assert.deepEqual(autoPlan({ ev: 'death', round: 5 }), { kind: 'death', seconds: 9, after: 2, title: 'How you died, round 5' })
  assert.equal(autoPlan({ ev: 'round', round: 14, won: true, roundKills: 2 })?.title, '2 kills, round 14')
  assert.equal(autoPlan({ ev: 'round', round: 3, won: false, roundKills: 3 })?.kind, 'moment')
  assert.equal(autoPlan({ ev: 'round', round: 3, won: false, roundKills: 2 }), null)
  assert.equal(autoPlan({ ev: 'round', round: 3, won: true, roundKills: 1 }), null)
})

test('old clips go first, by count and by size, but the newest always stays', () => {
  const list = Array.from({ length: 33 }, (_, i) => ({ id: `c${i}`, size: 1 }))
  assert.deepEqual(pruneIds(list), ['c30', 'c31', 'c32'])
  assert.deepEqual(pruneIds([{ id: 'a', size: 300 }, { id: 'b', size: 200 }, { id: 'c', size: 10 }], 30, 400), ['b', 'c'])
  assert.deepEqual(pruneIds([{ id: 'a', size: 900 }], 30, 400), [])
})
