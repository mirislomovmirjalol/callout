import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pushTrail, TRAIL_MAX } from '../src/lib/game/trail.ts'

const P = (x: number, at: number) => ({ x, y: 0, z: 0, yaw: 0, at })

test('small steps keep the newest point but add no new ones', () => {
  let t = [P(0, 0), P(10, 100)]
  t = pushTrail(t, P(20, 200))
  t = pushTrail(t, P(25, 300))
  assert.equal(t.length, 2)
  assert.equal(t[1].x, 25)
})

test('a long step or a long wait adds a point, and the trail is capped', () => {
  assert.equal(pushTrail([P(0, 0), P(0, 10)], P(50, 20)).length, 3)
  assert.equal(pushTrail([P(0, 0), P(0, 10)], P(1, 2000)).length, 3)
  let t = [P(0, 0)]
  for (let i = 1; i < 1000; i++) t = pushTrail(t, P(i * 100, i * 10))
  assert.equal(t.length, TRAIL_MAX)
})
