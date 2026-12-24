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
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLASSIC_GATE, NEW_GATE, RATE, BLOCK, loadGate, rng, run } from '../tests/gate-host.ts'
import { BANTER, CALLOUTS, NEIGHBOUR_VOICES, SEC, YOU_VOICE, activeRms, convolve, put, roomImpulse, speak, suppress } from '../tests/bench-audio.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const QUICK = args.includes('--quick')
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null

const LOOKAHEAD = Math.round((5 * RATE) / 1000) // 240 samples
const RELS = QUICK ? [-14] : [-10, -14, -18, -22]
const THRESHOLDS = [-50, -38]
const KS = [10, 12, 14, 18]
const STRETCH = {
  quiet1: [0, 3],
  you1: [3, 14],
  neighbours: [14, 24],
  both: [24, 35],
  quiet2: [35, 38],
  you2: [38, 46],
}
const TOTAL = SEC(46)

// ---- signal helpers -----------------------------------------------------------------------------------------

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

const Classic = loadGate(CLASSIC_GATE)
const New = loadGate(NEW_GATE)

/** The gate settings the engine uses in voice mode (voiceGateOptions in src/lib/audio/audio.ts). */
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
