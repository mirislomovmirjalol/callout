/**
 * Speech fixtures and offline processors shared by the benches (scripts/gate-bench.mjs, scripts/mic-check-bench.mjs)
 * and the fixture-backed unit test. The voices come from macOS `say` and `afconvert`; the wavs are cached in
 * $GATE_BENCH_DIR or the OS temp folder, so a test can read them without running `say` (see `cachedSpeech`).
 * The noise filters are the real worklets (public/worklets/rnnoise.js and gtcrn.js with their wasm), run in node.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BLOCK, RATE, loadGate, rng } from './gate-host.ts'

export const BENCH_DIR = process.env.GATE_BENCH_DIR || path.join(os.tmpdir(), 'callout-gate-bench')
export const SEC = (s: number) => Math.round(s * RATE)

export const YOU_VOICE = 'Daniel'
export const NEIGHBOUR_VOICES = ['Karen', 'Ralph']
export const CALLOUTS = ['one B', 'flash out', "he's low, 20 HP", 'rotate A', 'two long', 'smoke mid', 'eco round', 'plant down', 'rush B, rush B', 'watch the flank', 'one A short', 'fall back', 'defuse, defuse', 'they are stacked A']
export const BANTER = [
  [
    'Bro did you see that? He just flicked me through the smoke, that is so unfair!',
    'No way, I had him, I swear the server is broken today, let us go again!',
    'Hey, who has the charger? My mouse is dying and the round is about to start.',
    'That was insane, did you hear him scream? Everybody in the row heard that!',
    'Okay okay okay, one more, then we get food. I am starving, honestly.',
  ],
  [
    'Rush the middle, rush the middle, I am telling you, they never watch it!',
    'Why is nobody buying? We are rich, buy the rifles, come on, come on!',
    'Oh my god, no, no, no, he is behind you, turn around, turn around!',
    'We won! We actually won! Tell the manager to bring us tea!',
    'Wait, wait, my headset is cutting out, can you hear me now? Hello?',
  ],
]

// ---- wav files ------------------------------------------------------------------------------------------------

export function parseWav(file: string): Float32Array {
  const buf = readFileSync(file)
  let at = 12
  let fmt: { tag: number; channels: number; rate: number; bits: number } | null = null
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'fmt ') fmt = { tag: buf.readUInt16LE(at + 8), channels: buf.readUInt16LE(at + 10), rate: buf.readUInt32LE(at + 12), bits: buf.readUInt16LE(at + 22) }
    if (id === 'data') {
      if (!fmt || fmt.tag !== 3 || fmt.bits !== 32 || fmt.channels !== 1 || fmt.rate !== RATE) throw new Error(`unexpected wav format in ${file}: ${JSON.stringify(fmt)}`)
      const n = Math.min(size, buf.length - at - 8) >> 2
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) out[i] = buf.readFloatLE(at + 8 + i * 4)
      return out
    }
    at += 8 + size + (size & 1)
  }
  throw new Error(`no data chunk in ${file}`)
}

export function trimSilence(x: Float32Array, floor = 0.003): Float32Array {
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]) < floor) a++
  while (b > a && Math.abs(x[b - 1]) < floor) b--
  return x.slice(a, b)
}

const wavPath = (voice: string, text: string) => path.join(BENCH_DIR, `${`${voice}-${Buffer.from(text).toString('hex').slice(0, 24)}`.replace(/[^\w-]/g, '_')}.wav`)

/** `text` in `voice`, made with `say` on first use and cached. macOS only. */
export function speak(voice: string, text: string): Float32Array {
  mkdirSync(BENCH_DIR, { recursive: true })
  const wav = wavPath(voice, text)
  if (!existsSync(wav)) {
    const aiff = wav.replace(/\.wav$/, '.aiff')
    execFileSync('say', ['-v', voice, '-o', aiff, text])
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEF32@48000', '-c', '1', aiff, wav])
  }
  return trimSilence(parseWav(wav))
}

/** The cached wav of `text`, or null when it was never made (never runs `say`: safe in a unit test). */
export function cachedSpeech(voice: string, text: string): Float32Array | null {
  const wav = wavPath(voice, text)
  return existsSync(wav) ? trimSilence(parseWav(wav)) : null
}

// ---- signal helpers -------------------------------------------------------------------------------------------

function fft(re: Float64Array, im: Float64Array, inverse: boolean) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
      const ti = im[i]
      im[i] = im[j]
      im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const xr = re[b] * cr - im[b] * ci
        const xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n)
}

export function convolve(x: Float32Array, h: Float64Array | Float32Array): Float32Array {
  let n = 1
  while (n < x.length + h.length) n <<= 1
  const ar = new Float64Array(n)
  const ai = new Float64Array(n)
  const br = new Float64Array(n)
  const bi = new Float64Array(n)
  ar.set(x)
  br.set(h)
  fft(ar, ai, false)
  fft(br, bi, false)
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] - ai[i] * bi[i]
    ai[i] = ar[i] * bi[i] + ai[i] * br[i]
    ar[i] = r
  }
  fft(ar, ai, true)
  const out = new Float32Array(x.length)
  for (let i = 0; i < out.length; i++) out[i] = ar[i]
  return out
}

/** A small room: the direct sound, then a noise tail that decays 60 dB in `rt60` seconds, with half the direct energy. */
export function roomImpulse(seed: number, rt60 = 0.6): Float64Array {
  const rand = rng(seed)
  const len = SEC(rt60 * 1.4)
  const h = new Float64Array(len)
  const start = SEC(0.004)
  let energy = 0
  for (let i = start; i < len; i++) {
    const v = (rand() * 2 - 1) * Math.pow(10, (-3 * (i - start)) / (rt60 * RATE))
    h[i] = v
    energy += v * v
  }
  const k = Math.sqrt(0.5 / energy)
  for (let i = start; i < len; i++) h[i] *= k
  h[0] = 1
  return h
}

/** Adds `clip` into `stem` from `startSample` with a 20 ms fade-out, at most up to `endSample`. Returns where it ended. */
export function put(stem: Float32Array, clip: Float32Array, startSample: number, gain = 1, endSample = stem.length): number {
  const n = Math.min(clip.length, endSample - startSample)
  const fade = SEC(0.02)
  for (let i = 0; i < n; i++) {
    const edge = Math.min(1, (n - i) / fade)
    stem[startSample + i] += clip[i] * gain * edge
  }
  return startSample + n
}

/** Root-mean-square over the parts of a stem that are speech (20 ms envelope within 35 dB of the peak). */
export function activeRms(x: Float32Array): number {
  const win = SEC(0.02)
  let peak = 0
  for (const v of x) peak = Math.max(peak, Math.abs(v))
  const floor = peak * Math.pow(10, -35 / 20)
  let sum = 0
  let n = 0
  for (let a = 0; a + win <= x.length; a += win) {
    let e = 0
    for (let i = a; i < a + win; i++) e += x[i] * x[i]
    if (Math.sqrt(e / win) >= floor) {
      sum += e
      n += win
    }
  }
  return Math.sqrt(sum / Math.max(1, n))
}

// ---- the real noise filters, offline --------------------------------------------------------------------------

const wasmDir = new URL('../node_modules/@sapphi-red/web-noise-suppressor/dist/', import.meta.url)
type Kind = 'rnnoise' | 'gtcrn'
const loaded: Partial<Record<Kind, { cls: ReturnType<typeof loadGate>; wasm: Buffer }>> = {}

function suppressor(kind: Kind) {
  loaded[kind] ??= { cls: loadGate(new URL(`../public/worklets/${kind}.js`, import.meta.url)), wasm: readFileSync(new URL(`${kind}.wasm`, wasmDir)) }
  return loaded[kind]!
}

/** `x` through RNNoise or GTCRN, block by block, exactly as the worklet runs in the browser (delay included). */
export function suppress(kind: Kind, x: Float32Array): Float32Array {
  const { cls, wasm } = suppressor(kind)
  const node = new cls({ processorOptions: { wasmBinary: wasm } })
  const out = new Float32Array(x.length)
  const inBlock = new Float32Array(BLOCK)
  const outBlock = new Float32Array(BLOCK)
  for (let at = 0; at < x.length; at += BLOCK) {
    inBlock.fill(0)
    inBlock.set(x.subarray(at, Math.min(x.length, at + BLOCK)))
    node.process([[inBlock]], [[outBlock]])
    out.set(outBlock.subarray(0, Math.min(BLOCK, x.length - at)), at)
  }
  return out
}
