import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePeek, peekGone, peekLine } from '../src/lib/room/peek-core.ts'

test('the Go server answers its page, not JSON: that is "not available"', () => {
  assert.equal(peekGone(200, 'text/html; charset=utf-8'), true)
  assert.equal(peekGone(404, 'application/json'), true)
  assert.equal(peekGone(200, 'application/json; charset=utf-8'), false)
  assert.equal(peekGone(500, 'application/json'), false)
})

test('a peek answer is read for the rooms asked and nothing else', () => {
  const body = { rooms: { a: { n: 2, people: [{ name: 'Gʻayrat', color: 3 }, { name: 'Malika', color: 'red' }], locked: false }, b: { n: 'x' }, z: { n: 1, people: [] } } }
  const r = parsePeek(body, ['a', 'b'], (c) => (c === 'red' ? 7 : 0))
  assert.deepEqual(Object.keys(r!), ['a'])
  assert.deepEqual(r!.a.people, [{ name: 'Gʻayrat', color: 3 }, { name: 'Malika', color: 7 }])
  assert.equal(parsePeek('<html>', ['a']), null)
  assert.equal(parsePeek({ rooms: 4 }, ['a']), null)
})

test('the status line', () => {
  const p = (n: number, names: string[] = [], locked = false) => ({ n, people: names.map((name) => ({ name, color: 0 })), locked })
  assert.equal(peekLine(undefined, 'Last here yesterday'), 'Last here yesterday')
  assert.equal(peekLine(p(0), ''), 'Nobody is in yet')
  assert.equal(peekLine(p(1, ['Ali']), ''), 'Ali is in')
  assert.equal(peekLine(p(1, [], true), ''), '1 person is in')
  assert.equal(peekLine(p(2, ['Gʻayrat', 'Malika']), ''), 'Gʻayrat and Malika are in')
  assert.equal(peekLine(p(4, ['a', 'b', 'c', 'd']), ''), '4 people are in')
  assert.equal(peekLine(p(2, [], true), ''), '2 people are in')
})
