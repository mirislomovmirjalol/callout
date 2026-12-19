#!/usr/bin/env node
/**
 * Does "Only my voice" keep the neighbours out of your mic, and what does it cost you?  (macOS only: the speech
 * fixtures come from `say` and `afconvert`; no other dependency.)
 *
 *   node scripts/gate-bench.mjs [--quick] [--json out.json]
 *
 * What it builds (deterministic apart from the macOS voices themselves; the wavs are cached in $GATE_BENCH_DIR or the
 * OS temp folder):
 *   "you"        one voice saying CS2 callouts, dry, speech peaks about -12 dBFS (the boom mic is on your mouth)
 *   "neighbours" two other voices talking over each other, convolved with a synthetic room (direct sound plus an
 *                exponentially decaying noise tail, RT60 0.6 s), mixed in at -10 / -14 / -18 / -22 dB under you
 *                (long-term RMS of the active parts)
 *   timeline     0-3 quiet | 3-14 you | 14-24 neighbours | 24-35 both | 35-38 quiet | 38-46 you   (seconds)
 *
 * The chain is the real one: mix -> RNNoise (public/worklets/rnnoise.js + its wasm) -> gate (the frozen classic
 * gate, or public/worklets/gate.js with Only my voice). The gate is a pure per-sample gain on its delayed input, so
 * the gain trace g = out / delayed input is recovered from the gate's own output and applied to the separate
 * stems (each stem run through the same suppressor on its own): that tells what part of YOU and what part of the
 * NEIGHBOURS leaves the mic. Both come out of one run, so the numbers describe the same gate decisions.
 *
 * Reported per configuration:
 *   nbOnly share     share of the neighbour-only stretch (14-24 s) during which the gate passes (g > 0.5)
 *   nbOnly energy    neighbour energy passed in that stretch, dB re what the suppressor delivered (0 = all of it)
 *   overlap energy   the same during the overlap stretch (24-35 s), while you also talk
 *   overlap n/y      neighbour-to-you energy ratio in what is SENT during the overlap (more negative = better)
 *   you passed       share of your speech energy that passes (all of it should)
 *   onset loss       worst / mean ms between your first syllable (after >= 0.5 s of silence) and the gate
 *                    reaching g >= 0.5 (negative = already open when it starts: the look-ahead at work)
 * and the suppressors: RNNoise against GTCRN on the neighbour-only stretch.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLASSIC_GATE, NEW_GATE, RATE, BLOCK, loadGate, rng, run } from '../tests/gate-host.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const QUICK = args.includes('--quick')
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null
const cache = process.env.GATE_BENCH_DIR || path.join(os.tmpdir(), 'callout-gate-bench')
mkdirSync(cache, { recursive: true })

const LOOKAHEAD = Math.round((5 * RATE) / 1000) // 240 samples
const RELS = QUICK ? [-14] : [-10, -14, -18, -22]
const THRESHOLDS = [-50, -38]
const KS = [10, 12, 14, 18]
const SEC = (s) => Math.round(s * RATE)
const STRETCH = {
  quiet1: [0, 3],
  you1: [3, 14],
  neighbours: [14, 24],
  both: [24, 35],
  quiet2: [35, 38],
  you2: [38, 46],
}
const TOTAL = SEC(46)

// ---- fixtures -----------------------------------------------------------------------------------------------

function parseWav(file) {
  const buf = readFileSync(file)
  let at = 12
  let fmt = null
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

function trimSilence(x, floor = 0.003) {
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]) < floor) a++
  while (b > a && Math.abs(x[b - 1]) < floor) b--
  return x.slice(a, b)
}

function speak(voice, text) {
  const name = `${voice}-${Buffer.from(text).toString('hex').slice(0, 24)}`.replace(/[^\w-]/g, '_')
  const wav = path.join(cache, `${name}.wav`)
  if (!existsSync(wav)) {
    const aiff = path.join(cache, `${name}.aiff`)
    execFileSync('say', ['-v', voice, '-o', aiff, text])
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEF32@48000', '-c', '1', aiff, wav])
  }
  return trimSilence(parseWav(wav))
}

const YOU_VOICE = 'Daniel'
const NEIGHBOUR_VOICES = ['Karen', 'Ralph']
const CALLOUTS = ['one B', 'flash out', "he's low, 20 HP", 'rotate A', 'two long', 'smoke mid', 'eco round', 'plant down', 'rush B, rush B', 'watch the flank', 'one A short', 'fall back', 'defuse, defuse', 'they are stacked A']
const BANTER = [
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

// ---- signal helpers -----------------------------------------------------------------------------------------

function fft(re, im, inverse) {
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

function convolve(x, h) {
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
function roomImpulse(seed, rt60 = 0.6) {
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

function put(stem, clip, startSample, gain = 1, endSample = stem.length) {
  const n = Math.min(clip.length, endSample - startSample)
  const fade = SEC(0.02)
  for (let i = 0; i < n; i++) {
    const edge = Math.min(1, (n - i) / fade)
    stem[startSample + i] += clip[i] * gain * edge
  }
  return startSample + n
}

/** Root-mean-square over the parts of a stem that are speech (20 ms envelope within 35 dB of the peak). */
function activeRms(x) {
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

const energy = (x, from, to, g = null) => {
  let e = 0
  for (let i = from; i < to; i++) {
    const v = g ? x[i] * g[i] : x[i]
    e += v * v
  }
  return e
}
const db = (ratio) => (ratio < 1e-6 ? -Infinity : 10 * Math.log10(ratio))

// ---- the timeline ---------------------------------------------------------------------------------------------

function buildStems() {
  const rand = rng(7)
  const you = new Float32Array(TOTAL)
  const onsets = []
  let phrase = 0
  const sayYou = (from, to) => {
    let at = SEC(from + 0.3)
    while (true) {
      const clip = speak(YOU_VOICE, CALLOUTS[phrase++ % CALLOUTS.length])
      if (at + clip.length > SEC(to - 0.2)) return
      let peak = 0
      for (const v of clip) peak = Math.max(peak, Math.abs(v))
      const level = Math.pow(10, (-12 - rand() * 4) / 20) // speech peaks between -16 and -12 dBFS
      at = put(you, clip, at, level / peak)
      onsets.push(at - clip.length)
      at += SEC(0.9 + rand() * 0.7)
    }
  }
  sayYou(...STRETCH.you1)
  sayYou(...STRETCH.both)
  sayYou(...STRETCH.you2)
  let peak = 0
  for (const v of you) peak = Math.max(peak, Math.abs(v))
  const k = Math.pow(10, -12 / 20) / peak
  for (let i = 0; i < you.length; i++) you[i] *= k

  // Two neighbours: back to back, a different phrase each, starting at different moments, through their own room response.
  const neighbours = new Float32Array(TOTAL)
  NEIGHBOUR_VOICES.forEach((voice, v) => {
    const dry = new Float32Array(TOTAL)
    let at = SEC(STRETCH.neighbours[0] + 0.3 + v * 0.9)
    const end = SEC(STRETCH.both[1])
    for (let i = 0; at < end; i++) {
      at = put(dry, speak(voice, BANTER[v][i % BANTER[v].length]), at, 1, end) + SEC(0.2 + rand() * 0.4)
    }
    const wet = convolve(dry, roomImpulse(100 + v))
    const level = activeRms(wet)
    for (let i = 0; i < wet.length; i++) neighbours[i] += wet[i] / level
  })
  return { you, neighbours, onsets }
}

// ---- processors -------------------------------------------------------------------------------------------------

const wasmDir = new URL('../node_modules/@sapphi-red/web-noise-suppressor/dist/', import.meta.url)
const SUPPRESSORS = {
  rnnoise: { cls: loadGate(new URL('../public/worklets/rnnoise.js', import.meta.url)), wasm: readFileSync(new URL('rnnoise.wasm', wasmDir)) },
  gtcrn: { cls: loadGate(new URL('../public/worklets/gtcrn.js', import.meta.url)), wasm: readFileSync(new URL('gtcrn.wasm', wasmDir)) },
}

function suppress(kind, x) {
  const { cls, wasm } = SUPPRESSORS[kind]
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

const Classic = loadGate(CLASSIC_GATE)
const New = loadGate(NEW_GATE)

/** The gate settings the engine uses in voice mode (voiceGateOptions in src/lib/audio.ts). */
const gateOptions = (threshold, onlyMe, K) => ({ mode: 'voice', reportMs: 10, threshold, lookaheadMs: 5, voiceBand: true, holdMs: 200, hysteresisDb: 4, ...(onlyMe ? { onlyMe: true, onlyMeDb: K } : {}) })

/**
 * g = out / delayed input. Where the input is too small to tell (|x| < 2e-4) g is interpolated across gaps up to 2 ms
 * and otherwise left at 0 (such samples carry no energy); `valid` marks the samples that were really measured.
 */
function recoverGain(input, out) {
  const g = new Float32Array(input.length)
  const valid = new Uint8Array(input.length)
  let last = -1
  let lastV = 0
  const maxGap = SEC(0.002)
  for (let i = LOOKAHEAD; i < input.length; i++) {
    const x = input[i - LOOKAHEAD]
    if (Math.abs(x) < 2e-4) continue
    const v = Math.min(1.2, Math.max(0, out[i] / x))
    if (last >= 0 && i - last <= maxGap) for (let j = last + 1; j < i; j++) g[j] = lastV + ((v - lastV) * (j - last)) / (i - last)
    g[i] = v
    valid[i] = 1
    last = i
    lastV = v
  }
  return { g, valid }
}

/** Lag in samples at which `y` best follows `x` (the suppressor's delay), searched on a 2 s excerpt of speech. */
function lagOf(x, y, from) {
  const n = SEC(2)
  let best = 0
  let bestV = -Infinity
  for (let lag = 0; lag < 3000; lag += 1) {
    let c = 0
    for (let i = from; i < from + n; i += 2) c += x[i] * y[i + lag]
    if (c > bestV) (bestV = c), (best = lag)
  }
  return best
}

// ---- measuring --------------------------------------------------------------------------------------------------

/**
 * Everything is lined up on the original timeline: the suppressed stems lose their suppressor delay (`sdelay`), the gain
 * trace loses suppressor delay plus the gate's 240 look-ahead samples.
 */
function measure({ g, valid, reports, youS, nbS, onsets, sdelay }) {
  const align = (x, shift) => {
    const out = new Float32Array(TOTAL)
    out.set(x.subarray(shift, shift + TOTAL))
    return out
  }
  const ya = align(youS, sdelay)
  const na = align(nbS, sdelay)
  const ga = align(g, sdelay + LOOKAHEAD)
  const va = align(valid, sdelay + LOOKAHEAD)
  const [n0, n1] = STRETCH.neighbours.map(SEC)
  const [b0, b1] = STRETCH.both.map(SEC)

  // Share of the neighbour-only stretch during which the gate passes: from its own reports (every 4 blocks = 512 samples).
  let open = 0
  let seen = 0
  reports.forEach((r, k) => {
    const t = (k + 1) * 4 * BLOCK - sdelay
    if (t >= n0 && t < n1) (seen++, r.open && open++)
  })
  const nbOnly = db(energy(na, n0, n1, ga) / energy(na, n0, n1))
  const nbBoth = energy(na, b0, b1, ga)
  const overlap = db(nbBoth / energy(na, b0, b1))
  const sentRatio = db(nbBoth / energy(ya, b0, b1, ga))
  const youPassed = (100 * energy(ya, 0, TOTAL, ga)) / energy(ya, 0, TOTAL)
  // Your speech frames (20 ms, above -45 dBFS: quiet syllables count as much as loud ones) that get through (mean gain >= 0.5).
  const fw = SEC(0.02)
  let frames = 0
  let framesOpen = 0
  for (let a = 0; a + fw <= TOTAL; a += fw) {
    if (Math.sqrt(energy(ya, a, a + fw) / fw) < Math.pow(10, -45 / 20)) continue
    frames++
    let m = 0
    for (let i = a; i < a + fw; i++) m += ga[i]
    if (m / fw >= 0.5) framesOpen++
  }

  // Onset loss: first syllables that start after at least 0.5 s of silence, in the stretches where you talk alone.
  const win = SEC(0.005)
  const quiet = Math.pow(10, -40 / 20)
  const losses = []
  for (const at of onsets) {
    const stretch = Object.entries(STRETCH).find(([, [a, b]]) => at >= SEC(a) && at < SEC(b))?.[0]
    if (stretch !== 'you1' && stretch !== 'you2') continue
    let t0 = at
    while (t0 < at + SEC(0.3) && Math.sqrt(energy(ya, t0, t0 + win) / win) < quiet) t0++
    if (t0 >= at + SEC(0.3) || energy(ya, Math.max(0, t0 - SEC(0.5)), t0) / SEC(0.5) > 1e-6) continue
    let t = t0 - SEC(0.02)
    while (t < t0 + SEC(0.3) && !(va[t] && ga[t] >= 0.5)) t++
    losses.push(((t - t0) * 1000) / RATE)
  }
  return {
    openShare: (100 * open) / Math.max(1, seen),
    nbOnly,
    overlap,
    sentRatio,
    youPassed,
    youFrames: (100 * framesOpen) / Math.max(1, frames),
    lossWorst: losses.length ? Math.max(...losses) : NaN,
    lossMean: losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : NaN,
    onsets: losses.length,
  }
}

const f1 = (v) => (v === -Infinity ? '< -60' : Number.isFinite(v) ? v.toFixed(1) : '-')
const pad = (s, n) => String(s).padEnd(n)

function table(rows, head) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)))
  const line = (r) => '| ' + r.map((c, i) => pad(c, widths[i])).join(' | ') + ' |'
  return [line(head), '|' + widths.map((w) => '-'.repeat(w + 2)).join('|') + '|', ...rows.map(line)].join('\n')
}

function latencyProbe() {
  const x = new Float32Array(SEC(1.5))
  for (let i = SEC(1); i < x.length; i++) x[i] = 0.1 * Math.cos((2 * Math.PI * 700 * (i - SEC(1))) / RATE)
  const first = (cls, opts) => {
    const out = run(cls, opts, x).out
    return out.findIndex((v) => Math.abs(v) > 1e-4)
  }
  const old = first(Classic, gateOptions(-50, false))
  const fresh = first(New, gateOptions(-50, true, 14))
  const off = first(New, gateOptions(-50, false))
  return { old, fresh, off }
}

// ---- main -------------------------------------------------------------------------------------------------------

const t0 = Date.now()
const { you, neighbours, onsets } = buildStems()
const noise = rng(11)
const floorNoise = new Float32Array(TOTAL)
for (let i = 0; i < TOTAL; i++) floorNoise[i] = (noise() * 2 - 1) * Math.pow(10, -80 / 20)
console.log(`fixtures ready in ${((Date.now() - t0) / 1000).toFixed(1)} s: you active RMS ${(20 * Math.log10(activeRms(you))).toFixed(1)} dBFS, ${onsets.length} callouts, neighbours ${NEIGHBOUR_VOICES.join(' + ')}, you ${YOU_VOICE}`)

const youRn = suppress('rnnoise', you)
const youGt = suppress('gtcrn', you)
const DELAY = { rnnoise: lagOf(you, youRn, SEC(4)), gtcrn: lagOf(you, youGt, SEC(4)) }
console.log(`suppressor delays measured on your voice: RNNoise ${DELAY.rnnoise} samples (${((DELAY.rnnoise * 1000) / RATE).toFixed(1)} ms), GTCRN ${DELAY.gtcrn} samples (${((DELAY.gtcrn * 1000) / RATE).toFixed(1)} ms)\n`)
const youRms = activeRms(you)
const nbRms = activeRms(neighbours)
const CONFIGS = [{ name: 'old', onlyMe: false, K: 0 }, ...KS.map((K) => ({ name: `K=${K}`, onlyMe: true, K }))]

const head = ['neighbours', 'gate', 'config', 'nbOnly open %', 'nbOnly energy dB', 'overlap energy dB', 'overlap n/y dB', 'you passed %', 'you frames %', 'onset loss worst/mean ms']
const rowOf = (r) => [`${r.rel} dB`, r.threshold, r.config, f1(r.openShare), f1(r.nbOnly), f1(r.overlap), f1(r.sentRatio), f1(r.youPassed), f1(r.youFrames), `${f1(r.lossWorst)} / ${f1(r.lossMean)}`]

/** Mix at `rel`, suppress, gate with every configuration. */
function chain(kind, rel, configs, youS) {
  const scale = (youRms * Math.pow(10, rel / 20)) / nbRms
  const nb = neighbours.map((v) => v * scale)
  const mix = new Float32Array(TOTAL)
  for (let i = 0; i < TOTAL; i++) mix[i] = you[i] + nb[i] + floorNoise[i]
  const mixS = suppress(kind, mix)
  const nbS = suppress(kind, nb)
  const rows = []
  for (const threshold of THRESHOLDS) {
    for (const c of configs) {
      const run1 = run(c.onlyMe ? New : Classic, gateOptions(threshold, c.onlyMe, c.K), mixS)
      const { g, valid } = recoverGain(mixS, run1.out)
      if (c.K === 14 && threshold === -50 && !QUICK) traces.push({ rel, kind, reports: run1.reports })
      rows.push({ rel, threshold, suppressor: kind, config: c.name, ...measure({ g, valid, reports: run1.reports, youS, nbS, onsets, sdelay: DELAY[kind] }) })
    }
  }
  return { rows, nb, nbS }
}

const traces = []
const results = []
const supRows = []
const gtcrnResults = []
const [n0, n1] = STRETCH.neighbours.map(SEC)
const [y0, y1] = STRETCH.you1.map(SEC)
for (const rel of RELS) {
  const { rows, nb, nbS } = chain('rnnoise', rel, CONFIGS, youRn)
  results.push(...rows)
  const nbG = suppress('gtcrn', nb)
  supRows.push([
    `${rel} dB`,
    f1(db(energy(nbS, n0 + DELAY.rnnoise, n1 + DELAY.rnnoise) / energy(nb, n0, n1))),
    f1(db(energy(nbG, n0 + DELAY.gtcrn, n1 + DELAY.gtcrn) / energy(nb, n0, n1))),
    f1(db(energy(youRn, y0 + DELAY.rnnoise, y1 + DELAY.rnnoise) / energy(you, y0, y1))),
    f1(db(energy(youGt, y0 + DELAY.gtcrn, y1 + DELAY.gtcrn) / energy(you, y0, y1))),
  ])
  if (!QUICK) gtcrnResults.push(...chain('gtcrn', rel, CONFIGS.filter((c) => c.K === 0 || c.K === 14), youGt).rows)
  console.log(`done rel ${rel} dB (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
}

for (const threshold of THRESHOLDS) {
  console.log(`\n### Gate ${threshold} dB, RNNoise in front (neighbour level = dB re your speech)\n`)
  console.log(table(results.filter((r) => r.threshold === threshold).map(rowOf), head))
}
console.log('\n### RNNoise against GTCRN (energy left, dB re the input, in the stretch where only that voice talks)\n')
console.log(table(supRows, ['neighbours', 'RNNoise: neighbours', 'GTCRN: neighbours', 'RNNoise: you', 'GTCRN: you']))
if (gtcrnResults.length) {
  console.log('\n### The same gates behind GTCRN (Max filter)\n')
  console.log(table(gtcrnResults.map(rowOf), head))
}

console.log('\n### What the gate had learned (K=14, gate -50): your level and the open threshold it was using, at moments of the timeline\n')
const marks = [10, 13.9, 20, 30, 34, 37, 45]
console.log(
  table(
    traces
      .filter((t) => t.kind === 'rnnoise')
      .map((t) => [`${t.rel} dB`, ...marks.map((m) => { const r = t.reports[Math.floor((m * RATE + DELAY.rnnoise) / (4 * BLOCK))]; return r?.you == null ? 'unknown' : `${r.you.toFixed(1)} / ${r.threshold.toFixed(1)}` })]),
    ['neighbours', ...marks.map((m) => `${m} s: you / eff`)],
  ),
)

const lat = latencyProbe()
console.log(`\n### Latency\n\nFirst output sample of a hard onset at sample 48000: old gate ${lat.old}, new gate with onlyMe off ${lat.off}, new gate with onlyMe on ${lat.fresh} -> added latency ${(((lat.fresh - lat.old) * 1000) / RATE).toFixed(2)} ms (the 5 ms look-ahead = 240 samples is the same in all of them).`)
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ results, gtcrn: gtcrnResults, latency: lat, delays: DELAY }, null, 2))
console.log(`\ntotal ${((Date.now() - t0) / 1000).toFixed(0)} s`)
void here
