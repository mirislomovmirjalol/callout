/**
 * Runs the voice gate worklet (public/worklets/gate.js, or the frozen classic copy) outside a browser: the worklet
 * globals are passed in as arguments, so the classic and the new gate can live side by side in one process.
 * Also holds the deterministic test signals. Shared by tests/gate.test.ts and scripts/gate-bench.mjs.
 */
import { readFileSync } from 'node:fs'

export const RATE = 48000
export const BLOCK = 128

export interface GateReportLike {
  level: number
  open: boolean
  speaking: boolean
  transmitting: boolean
  gainDb: number
  threshold?: number
  you?: number | null
}

export interface GateInstance {
  port: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => void) | null }
  process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean
  // Only my voice internals, for tests.
  you?: number | null
  learnS?: number
  duck?: number
  [key: string]: unknown
}

type GateClass = new (options: { processorOptions: Record<string, unknown> }) => GateInstance

export const NEW_GATE = new URL('../public/worklets/gate.js', import.meta.url)
/** A frozen copy of the gate as it was before Only my voice (what "bit-identical with onlyMe off" is measured against). */
export const CLASSIC_GATE = new URL('./fixtures/gate-classic.js', import.meta.url)

export function loadGate(file: URL, sampleRate = RATE): GateClass {
  const src = readFileSync(file, 'utf8')
  let found: GateClass | null = null
  class AudioWorkletProcessor {
    port = { postMessage: (_m: unknown) => {}, onmessage: null as ((e: { data: unknown }) => void) | null }
  }
  const register = (_name: string, cls: GateClass) => {
    found = cls
  }
  new Function('sampleRate', 'AudioWorkletProcessor', 'registerProcessor', src)(sampleRate, AudioWorkletProcessor, register)
  if (!found) throw new Error('gate did not register')
  return found
}

export interface RunResult {
  out: Float32Array
  gainSignal: Float32Array
  reports: GateReportLike[]
  /** Index of the first block that was processed after each scheduled message (for debugging). */
  gate: GateInstance
}

export type Schedule = Array<{ at: number; message: Record<string, unknown> }>

/** Feeds `input` through a gate in 128-sample blocks. Messages in `schedule` are delivered before the block at `at` (sample index). */
export function run(Gate: GateClass, options: Record<string, unknown>, input: Float32Array, schedule: Schedule = []): RunResult {
  const gate = new Gate({ processorOptions: options })
  const reports: GateReportLike[] = []
  gate.port.postMessage = (m: unknown) => reports.push(m as GateReportLike)
  return continueRun(gate, input, schedule, reports)
}

export function continueRun(gate: GateInstance, input: Float32Array, schedule: Schedule = [], reports: GateReportLike[] = []): RunResult {
  gate.port.postMessage = (m: unknown) => reports.push(m as GateReportLike)
  const out = new Float32Array(input.length)
  const gainSignal = new Float32Array(input.length)
  const inBlock = new Float32Array(BLOCK)
  const o0 = new Float32Array(BLOCK)
  const o1 = new Float32Array(BLOCK)
  let next = 0
  for (let at = 0; at < input.length; at += BLOCK) {
    while (next < schedule.length && schedule[next].at <= at) gate.port.onmessage?.({ data: schedule[next++].message })
    const n = Math.min(BLOCK, input.length - at)
    inBlock.fill(0)
    inBlock.set(input.subarray(at, at + n))
    gate.process([[inBlock]], [[o0], [o1]])
    out.set(o0.subarray(0, n), at)
    gainSignal.set(o1.subarray(0, n), at)
  }
  return { out, gainSignal, reports, gate }
}

// ---- deterministic test signals ------------------------------------------------------------------------------

/** Seeded PRNG so the signals never change between runs. */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Voice-like bursts: harmonics of f0 (weights 1/h up to 2.8 kHz) with a 5 Hz amplitude modulation (syllables),
 * `onMs` on / `offMs` off, at unit-ish amplitude. Deterministic.
 */
export function bursts(seconds: number, opts: { f0?: number; onMs?: number; offMs?: number; phase?: number; startMs?: number; flat?: boolean } = {}): Float32Array {
  const { f0 = 140, onMs = 150, offMs = 100, phase = 0, startMs = 0, flat = false } = opts
  const n = Math.round(seconds * RATE)
  const out = new Float32Array(n)
  const period = ((onMs + offMs) / 1000) * RATE
  const on = (onMs / 1000) * RATE
  const start = (startMs / 1000) * RATE
  const harmonics = Math.floor(2800 / f0)
  for (let i = 0; i < n; i++) {
    const t = i - start
    if (t < 0) continue
    const k = t % period
    if (k >= on) continue
    // 0 -> 1 -> 0 over the burst (flat: constant with 3 ms edges, a sustained word)
    const env = flat ? Math.min(1, k / 144, (on - k) / 144) : Math.sin((Math.PI * k) / on)
    const am = 0.65 + 0.35 * Math.sin(2 * Math.PI * 5 * (i / RATE) + phase)
    let s = 0
    for (let h = 1; h <= harmonics; h++) s += Math.sin((2 * Math.PI * f0 * h * i) / RATE + h * 0.7 + phase) / h
    out[i] = s * env * am
  }
  return out
}

export function tone(seconds: number, hz = 1000): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((2 * Math.PI * hz * i) / RATE)
  return out
}

/** Highest detector level (dBFS, as the gate reports it) a signal reaches: used to set signals to a known level. */
export function detectorPeakDb(signal: Float32Array): number {
  const { reports } = run(loadGate(CLASSIC_GATE), { threshold: 0, mode: 'voice', reportMs: 10 }, signal)
  return Math.max(...reports.map((r) => r.level))
}

/** `signal` scaled so its peak detector level is `db`. */
export function atLevel(signal: Float32Array, db: number): Float32Array {
  const k = Math.pow(10, (db - detectorPeakDb(signal)) / 20)
  const out = new Float32Array(signal.length)
  for (let i = 0; i < out.length; i++) out[i] = signal[i] * k
  return out
}

export function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function silence(seconds: number): Float32Array {
  return new Float32Array(Math.round(seconds * RATE))
}

export function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0
  for (let i = from; i < to; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, to - from))
}

export const toDb = (lin: number) => 20 * Math.log10(Math.max(lin, 1e-9))
