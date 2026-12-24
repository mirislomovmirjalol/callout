import assert from 'node:assert/strict'
import test from 'node:test'
import { pruneIds } from '../src/lib/clips/clips-core.ts'
import { groupByMatch, matchStep, staleIds } from '../src/lib/clips/moments-core.ts'

test('a match continues on the same map and ends on a new map or a round that goes back', () => {
  const a = matchStep(null, 'de_mirage', 3, 1000)
  assert.deepEqual(a, { next: { id: 'de_mirage:1000', map: 'de_mirage', round: 3 }, changed: true })
  assert.equal(matchStep(a.next, 'de_mirage', 4, 2000).changed, false)
  assert.equal(matchStep(a.next, 'de_inferno', 4, 2000).next.id, 'de_inferno:2000')
  assert.equal(matchStep(a.next, 'de_mirage', 1, 2000).changed, true)
})

test('unsaved clips of other matches go, saved ones and their angles stay', () => {
  const clips = [
    { id: 'a', match: 'm1' },
    { id: 'b', match: 'm1', saved: true },
    { id: 'b2', match: 'm1', parent: 'b' },
    { id: 'a2', match: 'm2', parent: 'a' },
    { id: 'c', match: 'm2' },
    { id: 'old' },
  ]
  assert.deepEqual(staleIds(clips, 'm2'), ['a', 'a2'])
})

test('pruning drops unsaved clips before saved ones', () => {
  const list = [{ id: 'n', size: 1 }, { id: 's', size: 1, saved: true }, { id: 'o', size: 1 }]
  assert.deepEqual(pruneIds(list, 2), ['o'])
  assert.deepEqual(pruneIds([{ id: 'n', size: 1 }, { id: 's', size: 1, saved: true }], 1), ['n'])
})

test('moments are grouped by match, newest first, without angles', () => {
  const g = groupByMatch([
    { id: '1', at: 10, map: 'de_a', match: 'x' },
    { id: '2', at: 30, map: 'de_b', match: 'y' },
    { id: '3', at: 20, map: 'de_a', match: 'x' },
    { id: '4', at: 40, map: 'de_b', match: 'y', parent: '2' },
  ])
  assert.deepEqual(g.map((x) => [x.match, x.items.map((i) => i.id)]), [['y', ['2']], ['x', ['3', '1']]])
})
