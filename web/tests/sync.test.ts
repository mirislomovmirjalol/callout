import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capLive, cleanPrefs, DAY_MS, fitSize, live, mergeItems, mergePrefs, pickPrefs, pushKey, type PutResult, TOMBSTONE_DAYS } from '../src/lib/account/sync-core.ts'

interface Room {
  space: string
  at: number
  name?: string
  gone?: boolean
}
const id = (r: Room) => r.space
const NOW = 1_800_000_000_000

test('merge: the newest copy of each item wins, from either side', () => {
  const a: Room[] = [{ space: 'x', at: 10, name: 'old' }, { space: 'y', at: 50, name: 'y-new' }]
  const b: Room[] = [{ space: 'x', at: 20, name: 'new' }, { space: 'y', at: 40, name: 'y-old' }, { space: 'z', at: 5 }]
  const m = mergeItems(a, b, id, NOW)
  assert.deepEqual(m.map((r) => [r.space, r.name]), [['y', 'y-new'], ['x', 'new'], ['z', undefined]])
})

test('merge: is the same whichever way round, and again on its own result', () => {
  const a: Room[] = [{ space: 'x', at: 10, name: 'a' }, { space: 'k', at: NOW - 3, gone: true }]
  const b: Room[] = [{ space: 'x', at: 10, name: 'b' }, { space: 'k', at: NOW - 3, name: 'alive' }]
  const ab = mergeItems(a, b, id, NOW)
  const ba = mergeItems(b, a, id, NOW)
  assert.deepEqual(ab, ba)
  assert.deepEqual(mergeItems(ab, ab, id, NOW), ab)
  // a tie between a removal and an item is a removal; a tie between two items has one answer on every device
  assert.equal(ab.find((r) => r.space === 'k')?.gone, true)
  assert.equal(ab.find((r) => r.space === 'x')?.name, 'b')
})

test('merge: a removal beats an older copy, and a later join beats the removal', () => {
  const removed = mergeItems([{ space: 'x', at: 100, gone: true }], [{ space: 'x', at: 50, name: 'n' }], id, NOW)
  assert.deepEqual(live(removed), [])
  const back = mergeItems(removed, [{ space: 'x', at: 200, name: 'again' }], id, NOW)
  assert.deepEqual(live(back).map((r) => r.name), ['again'])
})

test('merge: tombstones older than 90 days are dropped, newer ones are kept', () => {
  const old = NOW - (TOMBSTONE_DAYS + 1) * DAY_MS
  const recent = NOW - (TOMBSTONE_DAYS - 1) * DAY_MS
  const m = mergeItems([{ space: 'old', at: old, gone: true }, { space: 'recent', at: recent, gone: true }, { space: 'live', at: old }], [], id, NOW)
  assert.deepEqual(m.map((r) => r.space).sort(), ['live', 'recent'])
})

test('capLive keeps the newest live items and every tombstone', () => {
  const list: Room[] = [{ space: 'a', at: 9 }, { space: 'b', at: 8, gone: true }, { space: 'c', at: 7 }, { space: 'd', at: 6 }]
  assert.deepEqual(capLive(list, 2).map((r) => r.space), ['a', 'b', 'c'])
})

test('fitSize drops tombstones first, then the oldest live items, and stays under the limit', () => {
  const list: Room[] = []
  for (let i = 0; i < 40; i++) list.push({ space: `room-${i}`, at: 1000 - i, gone: i % 2 === 1, name: 'x'.repeat(30) })
  const fit = fitSize(list, 1200)
  assert.ok(JSON.stringify(fit).length <= 1200)
  assert.ok(fit.length > 0)
  assert.ok(fit.filter((r) => !r.gone).length >= fit.filter((r) => r.gone).length, 'live items outlast tombstones')
  assert.equal(fit[0].space, 'room-0')
})

test('prefs: newest wins as a whole, an untouched copy (at 0) never overwrites the account', () => {
  const server = { v: { theme: 'light' }, at: 500 }
  assert.deepEqual(mergePrefs({ v: { theme: 'dark' }, at: 0 }, server), server)
  assert.deepEqual(mergePrefs(null, server), server)
  assert.deepEqual(mergePrefs({ v: { theme: 'dark' }, at: 900 }, server), { v: { theme: 'dark' }, at: 900 })
  assert.deepEqual(mergePrefs({ v: { theme: 'dark' }, at: 100 }, server), server)
  assert.equal(mergePrefs({ v: { theme: 'dark' }, at: 0 }, null), null)
  const tieA = mergePrefs({ v: { theme: 'dark' }, at: 5 }, { v: { theme: 'light' }, at: 5 })
  const tieB = mergePrefs({ v: { theme: 'light' }, at: 5 }, { v: { theme: 'dark' }, at: 5 })
  assert.deepEqual(tieA, tieB)
})

test('prefs: only known fields of the right type come in from the server', () => {
  const clean = cleanPrefs({ theme: 'neon', cues: 'yes', cueVolume: 7, soundVolume: -2, volumes: { a: 80, b: 'loud' }, priority: { a: true, b: 1 }, evil: 1, nickname: 'x' })
  assert.deepEqual(clean, { cueVolume: 1, soundVolume: 0, volumes: { a: 80 }, priority: { a: true } })
  assert.deepEqual(Object.keys(pickPrefs({ theme: 'dark', nickname: 'n', micId: 'm', cues: true })).sort(), ['cueVolume', 'cues', 'localMutes', 'priority', 'soundMutes', 'soundVolume', 'theme', 'volumes'])
})

/* ------------------------------------------------------------------ pushing */

function harness(answers: PutResult[]) {
  const sent: Array<{ v: Room[]; base: number | null }> = []
  let local: Room[] = [{ space: 'mine', at: 10 }]
  let base: number | null = 1
  const applied: Room[][] = []
  const run = () =>
    pushKey<Room[]>({
      getLocal: () => local,
      getBase: () => base,
      setBase: (a) => (base = a),
      merge: (l, r) => mergeItems(l, r as Room[], id, NOW),
      applyLocal: (v) => {
        local = v
        applied.push(v)
      },
      put: async (v, _at, b) => {
        sent.push({ v, base: b })
        return answers[Math.min(sent.length - 1, answers.length - 1)]
      },
      now: () => NOW,
    })
  return { run, sent, applied, base: () => base, local: () => local }
}

test('push: a stale answer is merged and the send is repeated with the new base', async () => {
  const h = harness([{ ok: false, stale: { v: [{ space: 'theirs', at: 20 }], at: 7 } }, { ok: true, at: 8 }])
  assert.equal(await h.run(), 'ok')
  assert.equal(h.sent.length, 2)
  assert.equal(h.sent[0].base, 1)
  assert.equal(h.sent[1].base, 7)
  assert.deepEqual(h.sent[1].v.map((r) => r.space), ['theirs', 'mine'])
  assert.equal(h.base(), 8)
  assert.deepEqual(h.local().map((r) => r.space), ['theirs', 'mine'])
})

test('push: a server that always answers stale is tried three times and then left alone', async () => {
  const h = harness([{ ok: false, stale: { v: [{ space: 'theirs', at: 20 }], at: 7 } }])
  assert.equal(await h.run(), 'gave_up')
  assert.equal(h.sent.length, 3)
})

test('push: when the stale copy already holds everything, nothing is sent again', async () => {
  const h = harness([{ ok: false, stale: { v: [{ space: 'mine', at: 10 }], at: 9 } }])
  assert.equal(await h.run(), 'ok')
  assert.equal(h.sent.length, 1)
  assert.equal(h.base(), 9)
})
