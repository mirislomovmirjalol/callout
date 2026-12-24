#!/usr/bin/env node
/**
 * What does the 5-second mic check pick in each kind of room?  (macOS only: the voices come from `say`, cached like the
 * gate bench's; see tests/bench-audio.ts.)
 *
 *   node scripts/mic-check-bench.mjs [--verbose]
 *
 * Each scenario is one 5 s take the way the check hears it: the cue at 0 s (and, with closed headphones, a trace of it
 * at -65 dB in the mic), then "you" (Daniel, CS2 callouts, peaks -12 to -16 dBFS) starting at about 0.5 s with 0.25 to
 * 0.8 s pauses between phrases. On top of that, per scenario:
 *   quiet room       a -80 dBFS floor
 *   fan noise        steady low-passed noise at -45 dBFS
 *   neighbours -N dB two other voices talking all the time through a synthetic room (the gate bench's banter and room),
 *                    N dB under you (long-term level of the speech parts, as in the gate bench)
 *   headphone leak   the cue heard 150 ms late at -25 dB (headphones turned up loud)
 *   clipping mic     you driven 8 dB past full scale, hard-clipped
 *   quiet, real-ish  the negative control: phrases up to 12 dB softer than others, mouse and key clicks in the pauses
 * The take is cut where the app would stop listening (enough of you and of the room, fed in 2048-sample chunks), then
 * goes through the analysis, the noise filter it picks (the real RNNoise or GTCRN worklet), the gate placement and the
 * decision, exactly as in the app (src/lib/audio/mic-doctor-core.ts). "room opens mic %" runs the picked filter and the real
 * gate (public/worklets/gate.js), seeded with the level the check measured as the app does, over 3 s of you and then
 * 8 s of the same room alone: the share of 50 ms reports in which the mic is open while only the room makes sound.
 */
import { NEW_GATE, RATE, concat, loadGate, rng, run } from '../tests/gate-host.ts'
import { BANTER, CALLOUTS, NEIGHBOUR_VOICES, SEC, YOU_VOICE, activeRms, convolve, put, roomImpulse, speak, suppress } from '../tests/bench-audio.ts'
import { CUE_SECONDS, Meter, TAKE_SECONDS, analyze, cueWave, decide, diagnose, tune } from '../src/lib/audio/mic-doctor-core.ts'

const VERBOSE = process.argv.includes('--verbose')
const TOTAL = SEC(TAKE_SECONDS)
const CUE_AT = SEC(0.03)
const DELAY = { rnnoise: 928, gtcrn: 1530 }

const ctx = {
  micGainDb: 0,
  micAuto: true,
  echoCancellation: true,
  suppression: 'rnnoise',
  transmitMode: 'voice',
  highpass: true,
  onlyMe: false,
  threshold: -50,
  micId: '',
  trackMuted: false,
  trackLabel: 'USB Microphone',
  captureRate: 48000,
  devices: [],
}

/** You saying callouts from about 0.5 s, `soft` = some phrases up to 12 dB softer. */
function you(seed, { soft = false, seconds = TAKE_SECONDS, start = 0.45 } = {}) {
  const rand = rng(seed)
  const out = new Float32Array(SEC(seconds))
  let at = SEC(start + rand() * 0.15)
  let i = seed
  while (true) {
    const clip = speak(YOU_VOICE, CALLOUTS[i++ % CALLOUTS.length])
    if (at + clip.length > out.length) break
    let peak = 0
    for (const v of clip) peak = Math.max(peak, Math.abs(v))
    const levelDb = -12 - rand() * 4 - (soft && rand() < 0.4 ? 6 + rand() * 6 : 0)
    at = put(out, clip, at, Math.pow(10, levelDb / 20) / peak)
    at += SEC(0.25 + rand() * 0.55)
  }
  return out
}

/** Two neighbours talking all the time through their own room, scaled so their speech is `rel` dB under `ref`. */
function neighbours(ref, rel, seconds = TAKE_SECONDS, seed = 3) {
  const rand = rng(seed)
  const out = new Float32Array(SEC(seconds))
  NEIGHBOUR_VOICES.forEach((voice, v) => {
    const dry = new Float32Array(SEC(seconds + 1))
    let at = -SEC(rand() * 2) // already talking when the take starts
    for (let i = Math.floor(rand() * 5); at < dry.length; i++) {
      const clip = speak(voice, BANTER[v][i % BANTER[v].length])
      if (at < 0) {
        const cut = clip.subarray(Math.min(clip.length, -at))
        at = put(dry, cut, 0, 1) + SEC(0.2 + rand() * 0.4)
        continue
      }
      at = put(dry, clip, at, 1) + SEC(0.2 + rand() * 0.4)
    }
    const wet = convolve(dry, roomImpulse(100 + v)).subarray(0, out.length)
    const level = activeRms(wet)
    for (let i = 0; i < out.length; i++) out[i] += wet[i] / level
  })
  const k = (activeRms(ref) * Math.pow(10, rel / 20)) / activeRms(out)
  for (let i = 0; i < out.length; i++) out[i] *= k
  return out
}

function floor(n, db, seed = 11) {
  const rand = rng(seed)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = (rand() * 2 - 1) * Math.pow(10, db / 20)
  return out
}

/** Steady fan noise: white noise through two one-pole low-passes (about 700 Hz), at `db` dBFS RMS. */
function fan(n, db, seed = 21) {
  const rand = rng(seed)
  const out = new Float32Array(n)
  const a = Math.exp((-2 * Math.PI * 700) / RATE)
  let y1 = 0
  let y2 = 0
  let sq = 0
  for (let i = 0; i < n; i++) {
    y1 = (1 - a) * (rand() * 2 - 1) + a * y1
    y2 = (1 - a) * y1 + a * y2
    out[i] = y2
    sq += y2 * y2
  }
  const k = Math.pow(10, db / 20) / Math.sqrt(sq / n)
  for (let i = 0; i < n; i++) out[i] *= k
  return out
}

/** Mouse and key clicks in the pauses: 4 ms broadband ticks at about -34 dBFS. */
function clicks(n, seed = 31) {
  const rand = rng(seed)
  const out = new Float32Array(n)
  for (let at = SEC(0.2); at < n - SEC(0.01); at += SEC(0.18 + rand() * 0.5)) {
    const len = SEC(0.004)
    for (let i = 0; i < len; i++) out[at + i] += (rand() * 2 - 1) * Math.pow(10, -34 / 20) * (1 - i / len)
  }
  return out
}

function mix(...parts) {
  const n = parts[0].length
  const out = new Float32Array(n)
  for (const p of parts) for (let i = 0; i < n; i++) out[i] += p[i] ?? 0
  return out
}

/** The cue as the mic hears it: `db` re what was played, `lagS` late. */
function leak(n, db, lagS) {
  const cue = cueWave(RATE)
  const out = new Float32Array(n)
  const at = CUE_AT + SEC(lagS)
  for (let i = 0; i < cue.length && at + i < n; i++) out[at + i] = cue[i] * Math.pow(10, db / 20)
  return out
}

const headphones = (n) => leak(n, -65, 0.12)

function scenarios() {
  const y = you(1)
  const list = [
    { name: 'Quiet room', take: mix(y, floor(TOTAL, -80), headphones(TOTAL)), room: () => floor(SEC(8), -80) },
    { name: 'Fan noise', take: mix(y, fan(TOTAL, -45), headphones(TOTAL)), room: () => fan(SEC(8), -45, 22) },
  ]
  for (const rel of [-10, -14, -22]) {
    list.push({ name: `Neighbours ${rel} dB`, take: mix(y, neighbours(y, rel), floor(TOTAL, -80), headphones(TOTAL)), room: () => neighbours(y, rel, 8, 9) })
  }
  list.push({ name: 'Loud headphone leak', take: mix(y, floor(TOTAL, -80), leak(TOTAL, -25, 0.15)), room: () => floor(SEC(8), -80) })
  const hot = you(1).map((v) => Math.max(-1, Math.min(1, v * Math.pow(10, 20 / 20))))
  list.push({ name: 'Clipping mic', take: mix(hot, floor(TOTAL, -80), headphones(TOTAL)), room: () => floor(SEC(8), -80) })
  const soft = you(5, { soft: true })
  list.push({ name: 'Quiet room, real-ish (control)', take: mix(soft, floor(TOTAL, -70), clicks(TOTAL), headphones(TOTAL)), room: () => mix(floor(SEC(8), -70), clicks(SEC(8), 32)) })
  return list
}

/** The take after the picked filter, lined up with the raw take (the suppressor's delay removed). */
function filtered(kind, x) {
  if (kind !== 'rnnoise' && kind !== 'gtcrn') return x
  const padded = new Float32Array(x.length + DELAY[kind])
  padded.set(x)
  return suppress(kind, padded).subarray(DELAY[kind])
}

/**
 * Share of 50 ms windows in which the real gate opens on the room alone, with the picked filter in front: the gate
 * starts from the level the check measured (as the app seeds it), hears you for 3 s, then 8 s of the room alone.
 */
function roomOpens(roomSignal, kind, patch, youDb) {
  const opts = { mode: 'voice', reportMs: 50, threshold: patch.threshold, lookaheadMs: 5, voiceBand: true, holdMs: 200, hysteresisDb: 4, onlyMe: patch.onlyMe, youDb }
  const first = you(7, { seconds: 3, start: 0.2 })
  const r = run(loadGate(NEW_GATE), opts, filtered(kind, concat(first, roomSignal.subarray(0, SEC(8)))))
  const after = r.reports.slice(Math.round((first.length / RATE) * 20))
  return (100 * after.filter((x) => x.open).length) / Math.max(1, after.length)
}

const pad = (s, n) => String(s).padEnd(n)
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '-')
function table(rows, head) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)))
  const line = (r) => '| ' + r.map((c, i) => pad(c, widths[i])).join(' | ') + ' |'
  return [line(head), '|' + widths.map((w) => '-'.repeat(w + 2)).join('|') + '|', ...rows.map(line)].join('\n')
}

const t0 = Date.now()
const rows = []
const details = []
/** Where the check stops listening: fed in the recorder's 2048-sample chunks, as in the app. */
function stopAt(take) {
  const meter = new Meter(RATE)
  for (let at = 0; at < take.length; at += 2048) {
    meter.push(take.subarray(at, Math.min(take.length, at + 2048)))
    if (meter.enough(CUE_AT)) return Math.min(take.length, at + 2048)
  }
  return take.length
}

for (const s of scenarios()) {
  const take = s.take.subarray(0, stopAt(s.take))
  const rec = { sampleRate: RATE, take, cueAt: CUE_AT }
  const reading = analyze(rec)
  const choice = decide(ctx, reading)
  const processed = filtered(choice.suppression, take)
  const d = diagnose(ctx, rec, processed, reading)
  const t = tune(ctx, d)
  const p = t.patch
  const opens = t.ok ? roomOpens(s.room(), p.suppression, p, d.plan.youDb) : NaN
  rows.push([
    s.name,
    p.suppression,
    p.onlyMe ? 'on' : 'off',
    `${p.threshold}`,
    p.micAuto ? `auto from +${p.micGainDb}` : `+${p.micGainDb}`,
    p.highpass ? 'on' : 'off',
    p.echoCancellation ? 'on' : 'off',
    t.line,
    t.issues.map((i) => i.kind).join(', ') || '-',
    f1(opens),
    f1(take.length / RATE),
  ])
  details.push([
    s.name,
    f1(reading.speechSeconds),
    f1(reading.gapSeconds),
    f1(reading.youVb),
    f1(reading.youDet),
    f1(reading.floorVb),
    f1(reading.gapTopVb),
    f1(reading.activeShare * 100),
    f1(reading.neighboursDb),
    reading.leak ? `${f1(reading.leak.db)}${reading.leak.found ? '' : '?'} @${reading.leak.lagMs}` : '-',
    f1(reading.rumbleDb),
    reading.clipped,
    `${d.plan.threshold}${d.plan.gateOk ? '' : ' !'}`,
    f1(d.plan.youDb),
    f1(d.plan.headroomDb),
  ])
}

console.log(`\n### What the check picks (starting from the defaults: AI filter, gate -50, Only my voice off)\n`)
console.log(table(rows, ['scenario', 'noise filter', 'only my voice', 'gate dB', 'mic volume', 'voice focus', 'echo canc.', 'the one line', 'still wrong', 'room opens mic %', 'listened s']))
if (VERBOSE) {
  console.log(`\n### What it heard\n`)
  console.log(table(details, ['scenario', 'speech s', 'gaps s', 'you vb', 'you det', 'floor vb', 'gap top', 'active %', 'neighbours dB', 'leak dB @ms', 'rumble', 'clipped', 'plan gate', 'seed', 'headroom']))
}
console.log(`\ncue ${CUE_SECONDS * 1000} ms; total ${((Date.now() - t0) / 1000).toFixed(1)} s`)
