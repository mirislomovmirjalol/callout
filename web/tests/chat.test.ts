import { test } from 'node:test'
import assert from 'node:assert/strict'
import { confirmPending, failAll, newCid, oldestSending, pickHops, reconcile, winners, type Pending } from '../src/lib/room/chat-core.ts'

const p = (cid: string, text = cid, state: Pending['state'] = 'sending'): Pending => ({ cid, text, at: 1000, state })
const m = (extra: object) => ({ name: 'Me', text: 'hi', at: 1000, ...extra })

test('an echo confirms the line with its cid, or by text from a server without cid', () => {
  const out = [p('a', 'hi'), p('b', 'hi')]
  assert.deepEqual(confirmPending(out, m({ cid: 'b' }), true).map((x) => x.cid), ['a'])
  assert.deepEqual(confirmPending(out, m({}), true).map((x) => x.cid), ['b'])
  assert.equal(confirmPending(out, m({}), false), out)
  assert.equal(confirmPending(out, m({ cid: 'other' }), true), out)
})

test('a new history drops what arrived and keeps the rest as not sent', () => {
  const out = [p('a'), p('b'), p('c', 'old server')]
  const left = reconcile(out, [m({ cid: 'a' }), m({ text: 'old server' })], 'Me')
  assert.deepEqual(left, [p('b', 'b', 'failed')])
})

test('a drop fails everything; slow_down without a cid means the oldest one waiting', () => {
  assert.ok(failAll([p('a'), p('b')]).every((x) => x.state === 'failed'))
  assert.equal(oldestSending([p('a', 'a', 'failed'), p('b'), p('c')]), 'b')
})

test('cids are unique and fit the server rule', () => {
  const a = newCid()
  assert.match(a, /^[A-Za-z0-9-]{1,36}$/)
  assert.notEqual(a, newCid())
})

test('poll winners and the pick path', () => {
  assert.deepEqual(winners([[1], []]), [true, false])
  assert.deepEqual(winners([[], []]), [false, false])
  assert.deepEqual(winners([[1], [2]]), [true, true])
  const hops = pickHops(['a', 'b', 'c'], 'b', 0)
  assert.ok(hops.length >= 10)
  assert.equal(hops.at(-1), 'b')
  assert.deepEqual(pickHops(['a'], 'z', 0), [])
})
