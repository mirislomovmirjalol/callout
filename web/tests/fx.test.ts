/// <reference lib="dom" />
// The voice changer and Replay, through the same C interface the worklets use, on the committed fx.wasm.
// (The DSP itself is tested in web/fx/tests/dsp.rs; this checks that the shipped binary and the TypeScript side agree.)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isReplayKey, MIN_TALK_MS, REPLAY_MS } from '../src/lib/audio/replay-core.ts'
import { VOICE_FX } from '../src/lib/audio/voice-fx-core.ts'

const bytes = readFileSync(new URL('../public/worklets/fx.wasm', import.meta.url))

interface Exports {
  memory: WebAssembly.Memory
  io_ptr(): number
  fx_init(rate: number): void
  fx_voice(v: number): void
  fx_process(n: number): void
  fx_settled(): number
  fx_delay(): number
  fx_max_delay(): number
  ring_init(rate: number): void
  ring_write(n: number): void
  ring_take(ms: number, copy: number): number
  ring_out_len(): number
  ring_rate(): number
}

function load(): Exports {
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as unknown as Exports
}

const tone = (hz: number, n: number, from = 0) => Float32Array.from({ length: n }, (_, i) => 0.4 * Math.sin((2 * Math.PI * hz * (from + i)) / 48000))

function run(x: Exports, input: Float32Array): Float32Array {
  const io = new Float32Array(x.memory.buffer, x.io_ptr(), 512)
  const out = new Float32Array(input.length)
  for (let at = 0; at < input.length; at += 128) {
    io.set(input.subarray(at, at + 128))
    x.fx_process(128)
    out.set(io.subarray(0, 128), at)
  }
  return out
}

function hz(x: Float32Array): number {
  let crossings = 0
  for (let i = 1; i < x.length; i++) if (x[i - 1] <= 0 && x[i] > 0) crossings++
  return crossings / (x.length / 48000)
}

test('the module is small, self-contained and the voice list matches it', () => {
  assert.ok(bytes.length < 30 * 1024, `${bytes.length} bytes`)
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), [])
  // Picker order, not module order: every module voice 0..12 appears exactly once.
  assert.deepEqual([...VOICE_FX.map((v) => v.index)].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  assert.equal(new Set(VOICE_FX.map((v) => v.id)).size, 13)
})

test('each voice does what the picker says', () => {
  const ratio: Record<string, number> = { deep: 0.8, giant: 0.65, high: 1.4 }
  for (const v of VOICE_FX) {
    const x = load()
    x.fx_init(48000)
    x.fx_voice(v.index)
    const out = run(x, tone(220, 48000))
    assert.ok(out.every((s) => Number.isFinite(s) && Math.abs(s) <= 1), v.id)
    const delayMs = (x.fx_delay() / 48000) * 1000
    assert.ok(Math.abs(delayMs - v.delayMs) <= 2, `${v.id}: says ${v.delayMs} ms, the module has ${delayMs.toFixed(1)} ms`)
    // Alien's shifter peaks at 20.2 ms; anything past 21 ms is a regression.
    assert.ok((x.fx_max_delay() / 48000) * 1000 <= 21, `${v.id} may add more than 21 ms`)
    if (ratio[v.id]) {
      const got = hz(out.subarray(12000, 44000))
      assert.ok(Math.abs(got / (220 * ratio[v.id]) - 1) < 0.03, `${v.id}: ${got} Hz`)
    }
    assert.equal(x.fx_settled(), 1)
  }
})

test('a switch finishes within about 25 ms and silence stays silence', () => {
  const x = load()
  x.fx_init(48000)
  x.fx_voice(1)
  run(x, tone(200, 6400))
  assert.equal(x.fx_settled(), 1)
  x.fx_voice(0)
  assert.equal(x.fx_settled(), 0)
  run(x, tone(200, 128 * 12, 6400)) // 32 ms
  assert.equal(x.fx_settled(), 1)
  const quiet = run(x, new Float32Array(4864))
  assert.ok(quiet.every((s) => s === 0))
})

test('the ring keeps talking and answers the way the worklet expects', () => {
  const x = load()
  x.ring_init(48000)
  assert.equal(x.ring_rate(), 24000)
  const io = new Float32Array(x.memory.buffer, x.io_ptr(), 512)
  const feed = (samples: Float32Array) => {
    for (let at = 0; at < samples.length; at += 128) {
      io.set(samples.subarray(at, at + 128))
      x.ring_write(128)
    }
  }
  feed(new Float32Array(48000 * 2))
  assert.equal(x.ring_take(REPLAY_MS, 0), 0)
  feed(tone(500, 48000 * 3))
  feed(new Float32Array(48000 * 2))
  const talk = x.ring_take(REPLAY_MS, 1)
  assert.ok(talk >= MIN_TALK_MS && talk <= 3200, `${talk} ms`)
  const len = x.ring_out_len()
  assert.ok(len > 3 * 24000 && len < 3.5 * 24000, `${len} frames`)
})

test('the R key asks for a replay, but never while typing or with a modifier', () => {
  class FakeElement {
    isContentEditable = false
    tagName: string
    constructor(tagName: string) {
      this.tagName = tagName
    }
  }
  const key = (over: Record<string, unknown>) => {
    const event = { key: 'r', ctrlKey: false, metaKey: false, altKey: false, repeat: false, target: new FakeElement('BODY'), ...over }
    return { handled: isReplayKey(event) }
  }
  assert.equal(key({ key: 'x' }).handled, false)
  assert.equal(key({ target: new FakeElement('INPUT') }).handled, false)
  assert.equal(key({ target: new FakeElement('TEXTAREA') }).handled, false)
  assert.equal(key({ metaKey: true }).handled, false)
  assert.equal(key({ ctrlKey: true }).handled, false)
  assert.equal(key({ repeat: true }).handled, false)
  const asked = key({})
  assert.deepEqual(asked, { handled: true })
  assert.equal(key({ key: 'R' }).handled, true)
})
