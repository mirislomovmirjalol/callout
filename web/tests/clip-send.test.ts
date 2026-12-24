import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backlog, canSendPiece, keepClips } from '../src/lib/clips/clip-send-core.ts'
import { clipRange, fitSize, nextProfile, spanUs, type Piece } from '../src/lib/clips/recorder-core.ts'

const c = (id: string, kind: string) => ({ id, kind })

test('keeps the newest death clip and the last 3 others', () => {
  const list = [c('a', 'manual'), c('b', 'death'), c('d', 'moment'), c('e', 'manual'), c('f', 'manual'), c('g', 'death')]
  assert.deepEqual(keepClips(list).map((x) => x.id), ['a', 'b', 'd', 'e'])
})

test('a joining phone gets the backlog oldest first, minus what it has', () => {
  const list = [c('a', 'manual'), c('b', 'death'), c('d', 'moment')]
  assert.deepEqual(backlog(list, new Set()).map((x) => x.id), ['d', 'b', 'a'])
  assert.deepEqual(backlog(list, new Set(['b'])).map((x) => x.id), ['d', 'a'])
  assert.deepEqual(backlog([], new Set()), [])
})

test('pieces wait while the socket is backed up', () => {
  assert.equal(canSendPiece(0), true)
  assert.equal(canSendPiece(200_000), false)
})

test('a ring under 2 s gives no clip', () => {
  const short: Piece[] = Array.from({ length: 50 }, (_, i) => ({ ts: i * 33333, dur: 33333, key: i % 30 === 0, cfg: 1 }))
  assert.ok(spanUs(short) < 2e6)
  assert.equal(clipRange(short, 7), null)
  assert.equal(clipRange([], 7), null)
  const ok: Piece[] = Array.from({ length: 120 }, (_, i) => ({ ts: i * 33333, dur: 33333, key: i % 30 === 0, cfg: 1 }))
  assert.ok(clipRange(ok, 7))
})

test('fallback profile fits 720p with even sizes and stops after one', () => {
  assert.deepEqual(fitSize(1920, 1080, 1280, 720), { w: 1280, h: 720 })
  assert.deepEqual(fitSize(1000, 600, 1280, 720), { w: 1000, h: 600 })
  assert.deepEqual(fitSize(2560, 1081, 1280, 720), { w: 1280, h: 540 })
  assert.equal(nextProfile(0), 1)
  assert.equal(nextProfile(1), -1)
})
