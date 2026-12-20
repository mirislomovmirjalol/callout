import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ITD_MAX_S, POSITION_MAX, SHADOW_BROAD_DB, SHADOW_SHELF_DB, clampPosition, clubSpot, ears, flipSides, fromOldStrip, placeAll, positionsActive, remoteWidth, type Teammate } from '../src/lib/positions-core.ts'

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps

test('positions work with anyone else in the channel, 1:1 too, but never on a mono output', () => {
  assert.equal(positionsActive(true, 0), false) // alone
  assert.equal(positionsActive(true, 1), true) // me and one friend
  assert.equal(positionsActive(true, 4), true)
  assert.equal(positionsActive(false, 4), false)
  assert.equal(positionsActive(true, 4, false), false) // one output channel
})

test('ears: the near ear is untouched, the far ear is later, darker and a little quieter', () => {
  const r = ears(1) // right beside me on the right
  assert.deepEqual(r.right, { delay: 0, gain: 1, shelfDb: 0 })
  assert.ok(near(r.left.delay, ITD_MAX_S)) // 0.6 ms at 90 degrees
  assert.ok(near(r.left.shelfDb, SHADOW_SHELF_DB))
  assert.ok(near(20 * Math.log10(r.left.gain), SHADOW_BROAD_DB))
  // Mirror image on the left.
  const l = ears(-1)
  assert.deepEqual(l.left, { delay: 0, gain: 1, shelfDb: 0 })
  assert.deepEqual(l.right, r.left)
  // The middle is exactly the untouched voice in both ears.
  for (const ear of [ears(0).left, ears(0).right]) assert.deepEqual(ear, { delay: 0, gain: 1, shelfDb: 0 })
})

test('ears: the far ear changes smoothly and only one way as a voice moves out to the side', () => {
  let last = ears(0).left
  for (let p = 0.05; p <= 1.0001; p += 0.05) {
    const far = ears(p).left
    assert.ok(far.delay > last.delay && far.gain < last.gain && far.shelfDb < last.shelfDb)
    last = far
  }
  // Woodworth: about 0.35 ms at 45 degrees, never more than 0.6 ms.
  assert.ok(Math.abs(ears(0.5).left.delay - 0.000348) < 0.00001, String(ears(0.5).left.delay))
  assert.ok(ears(5).left.delay <= ITD_MAX_S + 1e-12) // clamped
  // Never a dead headphone: the far ear keeps at least -4 dB of everything (the highs at most -14 dB).
  assert.ok(20 * Math.log10(ears(1).left.gain) >= -4 - 1e-9)
})

const me: Teammate = { id: 'me', name: 'Ilhom' }

test('two friends in the same club: the other one sits right beside me, on the side the row by name says', () => {
  const bob: Teammate = { id: 'b', name: 'Bobur', lan: true }
  const mine = placeAll([bob], me)
  assert.equal(mine.source, 'names')
  // Row by name: Bobur, Jalol. Bobur is on my left, right beside me.
  assert.equal(mine.sides.b, 'left')
  assert.equal(mine.pos.b, -1)
  // On Bobur's PC the same row puts me on his right: our two worlds agree.
  const his = placeAll([{ id: 'me', name: 'Jalol', lan: true }], { id: 'b', name: 'Bobur' })
  assert.equal(his.sides.me, 'right')
  assert.equal(his.pos.me, 1)
})

test('one tap: "Bobur is on my right" moves him there and is kept by name', () => {
  const bob: Teammate = { id: 'b', name: 'Bobur', lan: true }
  const p = placeAll([bob], me, { sides: { Bobur: 'right' } })
  assert.equal(p.sides.b, 'right')
  assert.equal(p.pos.b, 1)
  // Same name in a later call (a new id): the side stays.
  assert.equal(placeAll([{ id: 'b2', name: 'Bobur', lan: true }], me, { sides: { Bobur: 'right' } }).pos.b2, 1)
  // Not in the club this time (playing from home): the club side does not apply, he is the one voice in front.
  assert.equal(placeAll([{ id: 'b3', name: 'Bobur' }], me, { sides: { Bobur: 'right' } }).pos.b3, 0)
})

test('a club row: neighbours by side, the nearest right beside me, further ones a little more to the front', () => {
  const people: Teammate[] = ['Aziz', 'Bobur', 'Dilnoza', 'Sardor'].map((name, i) => ({ id: String(i), name, lan: true }))
  // Sound found the row (left to right): Bobur, Dilnoza, me, Aziz, Sardor.
  const p = placeAll(people, me, { row: ['1', '2', 'me', '0', '3'] })
  assert.equal(p.source, 'sound')
  assert.deepEqual(p.sides, { 0: 'right', 1: 'left', 2: 'left', 3: 'right' })
  assert.equal(p.pos['2'], -clubSpot(1)) // Dilnoza, right beside me on the left
  assert.equal(p.pos['1'], -clubSpot(2)) // Bobur, one further
  assert.equal(p.pos['0'], clubSpot(1)) // Aziz
  assert.equal(p.pos['3'], clubSpot(2)) // Sardor
  assert.ok(clubSpot(1) === 1 && clubSpot(2) < clubSpot(1) && clubSpot(9) >= 0.5)
  // Sound cannot tell left from right. With nothing tapped the row keeps the way round the row by name had (the same
  // on every PC), so its mirror image places everybody the same.
  assert.deepEqual(placeAll(people, me, { row: ['3', '0', 'me', '2', '1'] }).pos, p.pos)
  // A row that does not hold exactly the club now (somebody new sat down) is not used: back to the names.
  const stale = placeAll(people, me, { row: ['3', '0', 'me', '2'] })
  assert.equal(stale.source, 'names')
  // One tap ("Dilnoza is on my right") turns the whole row round.
  const turned = placeAll(people, me, { row: ['1', '2', 'me', '0', '3'], sides: { Dilnoza: 'right' } })
  assert.deepEqual(turned.sides, { 0: 'left', 1: 'right', 2: 'right', 3: 'left' })
  assert.equal(turned.pos['2'], clubSpot(1))
  assert.equal(turned.pos['1'], clubSpot(2))
  assert.equal(turned.pos['3'], -clubSpot(2))
})

test('flip sides: everybody in the club swaps sides, remembered by name, the order on each side kept', () => {
  const people: Teammate[] = ['Aziz', 'Bobur', 'Dilnoza'].map((name, i) => ({ id: String(i), name, lan: true }))
  const before = placeAll(people, me, { row: ['0', '1', 'me', '2'] })
  const sides = flipSides(before, people)
  assert.deepEqual(sides, { Aziz: 'right', Bobur: 'right', Dilnoza: 'left' })
  const after = placeAll(people, me, { row: ['0', '1', 'me', '2'], sides })
  assert.equal(after.pos['1'], clubSpot(1)) // Bobur was right beside me on the left: now right beside me on the right
  assert.equal(after.pos['0'], clubSpot(2))
  assert.equal(after.pos['2'], -clubSpot(1))
})

test('people who are not in the club: one in the middle, more spread in front, narrower next to club neighbours', () => {
  const away = (names: string[]) => names.map((name, i) => ({ id: `r${i}`, name }))
  assert.deepEqual(placeAll(away(['Ali']), me).pos, { r0: 0 })
  const two = placeAll(away(['Zafar', 'Ali']), me).pos
  assert.equal(two.r1, -remoteWidth(2, false)) // Ali first by name
  assert.equal(two.r0, remoteWidth(2, false))
  const four = placeAll(away(['Dilnoza', 'Bobur', 'Aziz', 'Sardor']), me).pos
  const sorted = Object.entries(four).sort((x, y) => x[1] - y[1]).map(([id]) => id)
  assert.deepEqual(sorted, ['r2', 'r1', 'r0', 'r3']) // Aziz, Bobur, Dilnoza, Sardor
  // With somebody from the club beside me, the others stay nearer the middle so a side voice means a real neighbour.
  const mixed = placeAll([...away(['Ali', 'Zafar']), { id: 'c', name: 'Bobur', lan: true }], me).pos
  assert.ok(Math.abs(mixed.r0) <= 0.4 + 1e-9 && Math.abs(mixed.r1) <= 0.4 + 1e-9 && Math.abs(mixed.c) === 1)
})

test('a dragged spot wins over everything and is limited to the strip', () => {
  const p = placeAll([{ id: 'b', name: 'Bobur', lan: true }, { id: 'a', name: 'Ali' }], me, { saved: { Bobur: 0.3, Ali: -7 }, sides: { Bobur: 'left' } })
  assert.equal(p.pos.b, 0.3)
  assert.equal(p.pos.a, -POSITION_MAX)
  assert.equal(clampPosition(NaN), 0)
  // A spot dragged on the old 35 % strip keeps its place on screen: the old end is the new end.
  assert.equal(fromOldStrip(-0.35), -1)
  assert.equal(fromOldStrip(0.1), 0.29)
  assert.equal(fromOldStrip(0.9), 1)
})

test('the same person keeps the same spot whatever order the list arrives in', () => {
  const people: Teammate[] = [
    { id: '1', name: 'Zafar' },
    { id: '2', name: 'Malika', lan: true },
    { id: '3', name: 'Oʻtkir' },
    { id: '4', name: 'Aziz', lan: true },
  ]
  assert.deepEqual(placeAll(people, me).pos, placeAll([...people].reverse(), me).pos)
})
