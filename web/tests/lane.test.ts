// The fast lane: the receiving worklet's buffer, and the choice between the lane and the normal path.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CLEAN_REPORTS, LaneJudge, type LaneReport } from '../src/lib/call/lane-core.ts'

interface Recv {
  port: { postMessage(m: unknown): void; onmessage: (e: { data: unknown }) => void }
  packet(b: unknown): void
  process(i: unknown[], o: Float32Array[][]): boolean
  end: number
  at: number
  safe: number
}
const classes: Record<string, new () => Recv> = {}
class Base {
  port = { postMessage: (_m: unknown) => {}, onmessage: (_e: { data: unknown }) => {} }
}
new Function('AudioWorkletProcessor', 'registerProcessor', readFileSync(new URL('../public/worklets/lane.js', import.meta.url), 'utf8'))(Base, (n: string, c: new () => Recv) => (classes[n] = c))

const wave = (n: number) => Math.sin((2 * Math.PI * 440 * n) / 48000) * 0.5
function packet(seq: number, silent = false): ArrayBuffer {
  const pcm = new Int16Array(silent ? 2 : 258)
  new Uint32Array(pcm.buffer, 0, 1)[0] = seq
  if (!silent) for (let i = 0; i < 256; i++) pcm[2 + i] = Math.round(wave(seq * 256 + i) * 32767)
  return pcm.buffer
}

/** Plays `blocks` render blocks; `arrive` says which packets come in just before each. */
function play(blocks: number, arrive: (block: number) => ArrayBuffer[]) {
  const recv = new classes['callout-lane-recv']()
  const said: Array<Record<string, number | boolean>> = []
  recv.port.postMessage = (m) => said.push(m as Record<string, number>)
  recv.port.onmessage({ data: { play: true } }) // a tone is never quiet, so it is heard after 3 s (1125 blocks)
  const out: number[] = []
  for (let b = 0; b < blocks; b++) {
    for (const p of arrive(b)) recv.packet(p)
    const y = new Float32Array(128)
    recv.process([], [[y]])
    out.push(...y)
  }
  return { recv, said, out }
}
const steady = (b: number) => (b % 2 === 0 ? [packet(b / 2)] : [])
const biggestStep = (x: number[]) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : 0), 0)

test('a steady stream plays whole, with a few ms waiting', () => {
  const { recv, said, out } = play(3750, steady)
  assert.equal(said.reduce((s, r) => s + ((r.under as number) ?? 0), 0), 0)
  assert.ok(recv.end - recv.at < 48 * 9, `${(recv.end - recv.at) / 48} ms waiting`)
  assert.ok(biggestStep(out.slice(1200 * 128)) < 0.031, 'no clicks')
})

test('bursts every 10 ms settle without gaps', () => {
  // 480 samples a time, as Windows hands sound over: packets only arrive with every 4th block.
  let sent = 0
  const { said } = play(7500, (b) => {
    if (b % 4 !== 0) return []
    const list = []
    while (sent * 2 < b + 4) list.push(packet(sent++))
    return list
  })
  const late = said.slice(-40)
  assert.equal(late.reduce((s, r) => s + ((r.under as number) ?? 0), 0), 0)
})

test('a lost packet is covered without a click and counted', () => {
  const { said, out } = play(2000, (b) => (b === 1500 ? [] : steady(b)))
  assert.equal(said.reduce((s, r) => s + ((r.lost as number) ?? 0), 0), 1)
  assert.ok(biggestStep(out.slice(1400 * 128)) < 0.1)
})

test('a long gap hands the voice back, and the buffer shrinks again afterwards', () => {
  const held: ArrayBuffer[] = []
  const { recv, said } = play(9000, (b) => {
    const now = steady(b)
    if (b < 2000 || b > 2060) return [...held.splice(0), ...now]
    held.push(...now) // 160 ms of nothing, then all of it at once
    return []
  })
  assert.ok(said.some((r) => r.stalled))
  assert.ok(recv.end - recv.at < 48 * 20, `${(recv.end - recv.at) / 48} ms waiting`)
})

test('clocks that differ by 0.02 % never run dry for long', () => {
  let sent = 0
  const { said } = play(37500, (b) => {
    const list = []
    while (sent * 2 <= b * 0.9998) list.push(packet(sent++))
    return list
  })
  const under = said.reduce((s, r) => s + ((r.under as number) ?? 0), 0)
  assert.ok(under <= 2, `${under} gaps in 100 s`)
})

test('packets of a wrong size or from a restarted sender do no harm', () => {
  const recv = new classes['callout-lane-recv']()
  for (const junk of [new ArrayBuffer(0), new ArrayBuffer(7), 'x', null]) recv.packet(junk)
  assert.equal(recv.end, -1)
  recv.packet(packet(4_000_000_000))
  recv.packet(packet(0))
  assert.equal(recv.end, 256)
})

const good: LaneReport = { got: 47, under: 0, lost: 0, depthMs: 7 }
test('the lane plays only when it is clean and clearly faster', () => {
  const j = new LaneJudge()
  const feed = (n: number, r: LaneReport, lane: number | null, normal: number | null, now = 0) => Array.from({ length: n }, () => j.report(r, lane, normal, now)).at(-1)
  assert.equal(feed(50, good, 40, null), null)
  assert.equal(feed(50, good, 58, 60), null)
  assert.equal(feed(1, good, 40, 70), true)
  assert.equal(feed(100, good, 70, 70), null)
  assert.equal(feed(1, good, 80, 70, 1000), false)
  assert.equal(feed(CLEAN_REPORTS * 2, good, 40, 70, 5000), null, 'rests first')
  assert.equal(feed(1, good, 40, 70, 12_000), true)
  assert.equal(feed(1, { ...good, got: 0 }, 40, 70, 13_000), false)
  assert.equal(feed(50, good, 40, 70, 30_000), null, 'rests longer the second time')
})
