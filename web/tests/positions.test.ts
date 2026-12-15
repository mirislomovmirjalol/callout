import assert from 'node:assert/strict'
import { test } from 'node:test'
import { POSITION_MAX, balance, clampPosition, layout, positionsActive } from '../src/lib/positions-core.ts'

test('positions are only active with more than 2 people', () => {
  assert.equal(positionsActive(true, 1), false) // me and one friend
  assert.equal(positionsActive(true, 2), true)
  assert.equal(positionsActive(false, 5), false)
  assert.equal(positionsActive(true, 1, true), true) // test switch
})

test('the automatic spread is even and never past 35 percent', () => {
  const four = layout([
    { id: 'a', name: 'Dilnoza' },
    { id: 'b', name: 'Bobur' },
    { id: 'c', name: 'Aziz' },
    { id: 'd', name: 'Sardor' },
  ])
  const sorted = Object.entries(four).sort((x, y) => x[1] - y[1])
  assert.deepEqual(sorted.map(([id]) => id), ['c', 'b', 'a', 'd']) // Aziz, Bobur, Dilnoza, Sardor
  const steps = sorted.slice(1).map(([, v], i) => v - sorted[i][1])
  for (const s of steps) assert.ok(Math.abs(s - steps[0]) < 1e-9)
  for (const [, v] of sorted) assert.ok(Math.abs(v) <= POSITION_MAX + 1e-9)
  assert.ok(Math.abs(sorted[0][1] + POSITION_MAX) < 1e-9)
  assert.ok(Math.abs(sorted[3][1] - POSITION_MAX) < 1e-9)
})

test('two teammates sit on opposite sides, nobody sits in the middle alone by accident', () => {
  const two = layout([
    { id: 'x', name: 'B' },
    { id: 'y', name: 'A' },
  ])
  assert.equal(two.y, -POSITION_MAX)
  assert.equal(two.x, POSITION_MAX)
})

test('a saved position wins and is clamped to 35 percent', () => {
  const l = layout(
    [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
    ],
    { B: 0.9, C: -0.1 },
  )
  assert.equal(l.b, POSITION_MAX)
  assert.equal(l.c, -0.1)
  assert.equal(clampPosition(NaN), 0)
})

test('the same person keeps the same slot whatever order the list arrives in', () => {
  const people = [
    { id: '1', name: 'Zafar' },
    { id: '2', name: 'Malika' },
    { id: '3', name: 'Oʻtkir' },
  ]
  const a = layout(people)
  const b = layout([...people].reverse())
  assert.deepEqual(a, b)
})

test('balance: the middle is untouched, the far ear is quieter, the near ear never changes', () => {
  assert.deepEqual(balance(0), { left: 1, right: 1 })
  assert.deepEqual(balance(0.35), { left: 0.65, right: 1 })
  assert.deepEqual(balance(-0.35), { left: 1, right: 0.65 })
  // No volume jump when somebody leaves and the others slide: gain never exceeds the unpanned level.
  for (let p = -1; p <= 1; p += 0.05) {
    const g = balance(p)
    assert.ok(g.left <= 1 && g.right <= 1 && Math.max(g.left, g.right) === 1)
  }
})

import { panCompensation } from '../src/lib/positions-core.ts'

test('panCompensation: the near ear keeps its level, the middle needs 3 dB to undo the equal-power pan', () => {
  assert.ok(Math.abs(panCompensation(0) - Math.SQRT2) < 1e-9)
  for (const pan of [-0.35, -0.1, 0, 0.2, 0.35]) {
    const x = (pan + 1) / 2
    const near = Math.max(Math.cos((x * Math.PI) / 2), Math.sin((x * Math.PI) / 2)) * panCompensation(pan)
    const far = Math.min(Math.cos((x * Math.PI) / 2), Math.sin((x * Math.PI) / 2)) * panCompensation(pan)
    assert.ok(Math.abs(near - 1) < 1e-9)
    assert.ok(far <= 1 && far > 0.5)
  }
})
