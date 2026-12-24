import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify, marks, nextLayout } from '../src/lib/app/layout-core.ts'
import { LABEL, balanced, fitPeople, gapFor } from '../src/lib/room/people-fit.ts'

test('every size of the spec lands in its layout', () => {
  const table: Array<[number, number, string]> = [
    [375, 667, 'compact'],
    [402, 874, 'compact'],
    [440, 956, 'compact'],
    [874, 402, 'side'],
    [382, 580, 'compact'],
    [594, 368, 'side'],
    [669, 867, 'regular'],
    [951, 585, 'wide'],
    [385, 571, 'compact'],
    [820, 1180, 'regular'],
    [1180, 820, 'wide'],
    [1280, 720, 'wide'],
    [1728, 1000, 'wide'],
  ]
  for (const [w, h, want] of table) assert.equal(classify(w, h), want, `${w}x${h}`)
})

test('short and big follow the room v2 sizes', () => {
  const table: Array<[number, number, boolean, boolean]> = [
    [382, 580, true, false],
    [393, 852, false, false],
    [594, 368, true, false],
    [669, 867, false, false],
    [951, 585, true, false],
    [1440, 900, false, true],
    [1100, 700, false, true],
    [1099, 700, false, false],
  ]
  for (const [w, h, short, big] of table) assert.deepEqual(marks(classify(w, h), w, h), { short, big }, `${w}x${h}`)
})

test('a keyboard that only takes height keeps the layout', () => {
  assert.equal(nextLayout('regular', { w: 700, h: 900 }, 700, 420, true), 'regular') // would be side
  assert.equal(nextLayout('regular', { w: 700, h: 900 }, 700, 420, false), 'side') // no text field: really a new size
  assert.equal(nextLayout('regular', { w: 700, h: 420 }, 900, 400, true), 'side') // turned: the width changed
  assert.equal(nextLayout('regular', { w: 700, h: 420 }, 700, 900, true), 'regular') // keyboard gone
})

test('rows stay balanced', () => {
  assert.deepEqual(balanced(4, 2), [2, 2])
  assert.deepEqual(balanced(5, 2), [3, 2])
  assert.deepEqual(balanced(10, 3), [4, 3, 3])
})

test('everybody fits, and the biggest circle that fits is chosen', () => {
  for (const [w, h, max] of [
    [343, 420, 132],
    [920, 440, 168],
    [246, 336, 150],
    [560, 500, 168],
  ]) {
    for (const n of [1, 2, 3, 4, 5, 6, 8]) {
      const f = fitPeople({ n, w, h, max })
      assert.equal(f.items.length, n)
      assert.equal(f.rows.reduce((a, b) => a + b, 0), n)
      if (!f.scroll) {
        assert.ok(f.width <= w && f.height <= h, `${n} people in ${w}x${h}: ${f.width}x${f.height}`)
        assert.ok(f.size >= 56 && f.size <= max)
      }
      assert.equal(f.gap, gapFor(f.size))
    }
  }
})

test('four people are two and two, never three and one', () => {
  const f = fitPeople({ n: 4, w: 343, h: 420, max: 132 })
  assert.deepEqual(f.rows, [2, 2])
})

test('one person is as big as the limit allows', () => {
  assert.equal(fitPeople({ n: 1, w: 343, h: 420, max: 132 }).size, 132)
  assert.equal(fitPeople({ n: 1, w: 900, h: 600, max: 168 }).size, 168)
})

test('the area scrolls only when 56 does not fit', () => {
  const f = fitPeople({ n: 8, w: 158, h: 336, max: 150 })
  assert.equal(f.scroll, true)
  assert.equal(f.size, 56)
  assert.ok(f.height > 336)
  const ok = fitPeople({ n: 3, w: 300, h: 3 * (56 + LABEL) + 32 + 10, max: 150 })
  assert.equal(ok.scroll, false)
})

test('cells never overlap', () => {
  const f = fitPeople({ n: 7, w: 600, h: 500, max: 168 })
  for (let i = 0; i < f.items.length; i++)
    for (let j = i + 1; j < f.items.length; j++) {
      const a = f.items[i]
      const b = f.items[j]
      const apart = Math.abs(a.x - b.x) >= f.cell || Math.abs(a.y - b.y) >= f.size + LABEL
      assert.ok(apart)
    }
})
