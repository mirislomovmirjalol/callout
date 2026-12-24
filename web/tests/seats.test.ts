import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FRAME_RATE, LeakMeter, farther, orders, solveSeats, type Row } from '../src/lib/audio/seats-core.ts'

const lcg = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647

test('orders: every seat order once, never also its mirror image', () => {
  for (const n of [3, 4, 5]) {
    const all = [...orders(['a', 'b', 'c', 'd', 'e'].slice(0, n))].map((o) => o.join(''))
    assert.equal(all.length, [1, 1, 2, 6, 24, 120][n] / 2)
    assert.equal(new Set(all).size, all.length)
    for (const o of all) assert.ok(!all.includes([...o].reverse().join('')))
  }
})

test('farther: the first step away is the big one, the room echo flattens the rest', () => {
  assert.equal(farther(1), 0)
  assert.ok(Math.abs(farther(2) + 1) < 1e-9)
  assert.ok(farther(3) < -1.2 && farther(3) > -1.5)
  assert.ok(farther(4) < farther(3) && farther(4) > -1.7)
})

/** A club table as the meters report it: leak by seat distance, how loudly each one talks (it cancels over both
 *  directions) and some noise per measurement. */
function table(seats: string[], step: number, noise: number, seed = 1): Record<string, Row> {
  const rand = lcg(seed)
  const loud = Object.fromEntries(seats.map((id) => [id, (rand() * 2 - 1) * 4]))
  const out: Record<string, Row> = {}
  seats.forEach((a, i) => {
    out[a] = {}
    seats.forEach((b, j) => {
      if (a !== b) out[a][b] = { db: -28 + step * farther(Math.abs(i - j)) + loud[b] - loud[a] + (rand() * 2 - 1) * noise, fit: 0.5, peak: 0.2, secs: 20, lagMs: 90 }
    })
  })
  return out
}

test('solveSeats: a clear table gives the row, up to a mirror', () => {
  // A 6 dB step from the next seat to two seats away (3 people need about 5: only 3 pairs to go on).
  for (const seats of [['d', 'a', 'e', 'c', 'b'], ['c', 'a', 'b'], ['b', 'd', 'a', 'c']]) {
    for (let seed = 1; seed <= 4; seed++) {
      const got = solveSeats([...seats].sort(), table(seats, 6, 1, seed))
      assert.ok(got, `${seats.join('')} seed ${seed}`)
      assert.ok([seats.join(), [...seats].reverse().join()].includes(got.row.join()), `${seats.join('')} seed ${seed}: ${got.row.join('')}`)
    }
  }
})

test('solveSeats: not sure when the table is flat, thin or too small', () => {
  const seats = ['d', 'a', 'e', 'c', 'b']
  assert.equal(solveSeats(seats, table(seats, 0, 0.5)), null) // everybody equally loud everywhere
  const thin = table(seats, 4, 1)
  for (const row of Object.values(thin)) for (const leak of Object.values(row)) leak.secs = 5
  assert.equal(solveSeats(seats, thin), null) // not enough talking yet
  const half = table(seats, 4, 1)
  delete half.a
  delete half.e.a
  delete half.c.a
  delete half.d.a
  delete half.b.a
  assert.equal(solveSeats(seats, half), null) // nothing measured about one of them
  assert.equal(solveSeats(['a', 'b'], table(['a', 'b'], 4, 0)), null) // two people: nothing to order
})

test('LeakMeter: finds how much later the network voice comes and how loud its leak is against my own voice', () => {
  const rand = lcg(7)
  const meter = new LeakMeter()
  const LAG = 9 // frames: 96 ms
  const heard: number[] = [] // what the neighbour says, per frame (power)
  const talking = { me: false, near: false, far: false }
  const flip = (k: keyof typeof talking) => {
    if (rand() < (talking[k] ? 0.012 : 0.006)) talking[k] = !talking[k]
  }
  const say = (on: boolean) => (on ? 0.01 * (0.1 + rand()) : 0)
  for (let f = 0; f < 4 * 60 * FRAME_RATE; f++) {
    flip('me')
    flip('near')
    flip('far')
    const near = say(talking.near)
    const far = say(talking.far)
    heard.push(near)
    // My mic: me, the neighbour 30 dB under (through the air, now), hiss. The far one is not heard at all.
    const mic = say(talking.me) + near * 1e-3 + 1e-7 * (1 + rand())
    const late = heard[f - LAG] ?? 0
    meter.push(mic, { near: late > 0 ? late : 1e-9, far: far > 0 ? far : 1e-9 })
  }
  const row = meter.row()
  assert.ok(row.near && row.far)
  assert.equal(row.near.lagMs, Math.round((LAG * 1000) / FRAME_RATE))
  assert.ok(Math.abs(row.near.db + 30) < 2, `near leak ${row.near.db} dB`)
  assert.ok(row.near.fit > 0.5 && row.near.peak > 0.3, JSON.stringify(row.near))
  assert.ok(row.far.fit < 0.12 || row.far.peak < 0.06, JSON.stringify(row.far))
  assert.ok(row.near.secs > 10)
})
