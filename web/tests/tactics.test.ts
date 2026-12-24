import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addPoint, boardKey, hits, MAX_POINTS, strokeAt, type Stroke } from '../src/lib/game/tactics-core.ts'

test('points are rounded, thinned to 4 units, clamped and capped', () => {
  const p: number[] = []
  assert.ok(addPoint(p, 10.4, 20.6))
  assert.ok(!addPoint(p, 12, 21))
  assert.ok(addPoint(p, 2000, -5))
  assert.deepEqual(p, [10, 21, 1024, 0])
  const q: number[] = []
  for (let i = 0; i < 1000; i++) addPoint(q, (i * 5) % 1024, 0)
  assert.equal(q.length, MAX_POINTS * 2)
})

test('board keys and eraser hits', () => {
  assert.equal(boardKey('de_Nuke', 'lower'), 'de_nuke_lower')
  assert.equal(boardKey('', 'upper'), 'grid')
  const s: Stroke = { id: 'a', k: 0, c: 0, p: [0, 0, 100, 0] }
  assert.ok(hits(s, 50, 10, 12))
  assert.ok(!hits(s, 50, 30, 12))
  assert.equal(strokeAt([s], 50, 5, 12)?.id, 'a')
})
