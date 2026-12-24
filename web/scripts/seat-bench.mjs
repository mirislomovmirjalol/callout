#!/usr/bin/env node
/**
 * Can the seat order in a club be heard? A simulated row of players, real speech (macOS `say`), the real seat finder
 * (src/lib/audio/seats-core.ts). macOS only; no other dependency. The speech wavs are cached like the gate bench's.
 *
 *   node scripts/seat-bench.mjs [--quick] [--seeds 8] [--minutes 10] [--from 1] [--save runs.json | --load runs.json] [--tune]
 *
 * The club, simulated at 12 kHz (the finder only sees 10.7 ms loudness frames, so the band hardly matters):
 *   players   3 or 5 in a row, 0.75 m apart, each talking about 25% of the time (callouts and banter); per player
 *             talker loudness +-4 dB, mic sensitivity +-6 dB, boom distance +-2 dB (uniform)
 *   leak      a teammate's voice in my mic: the direct sound, ADJ dB under their own boom level at the next seat and
 *             6 dB less per doubling of the distance, plus a room tail (Schroeder reverb, RT60 0.6 s) at the level
 *             the direct sound has at 1.5 m (the critical distance of a busy room)
 *   club      six strangers talking (35% each), mostly reverberant, BABBLE dB under my own voice; keyboard clicks
 *             (5 a second, peaks 30 dB under my voice); mic hiss 65 dB under
 *   streams   each player's mic through an ideal gate (open on their own voice), levelled to -20 dBFS, arriving
 *             80-120 ms later with the delay wandering +-15 ms (a jitter buffer at work)
 * Every PC runs a LeakMeter on its own mic and the club streams; once a minute the rows go to solveSeats.
 * Reported per club and talk time: right order (or its mirror) / wrong order / not sure, over the seeds; then what
 * the meters measured for neighbours and for farther pairs.
 * Not modelled: the browser's echo canceller on the mic, a gate opened by a neighbour's voice, people moving.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FRAME_RATE, LeakMeter, SEAT_OPTIONS, TRUST, solveSeats } from '../src/lib/audio/seats-core.ts'

const args = process.argv.slice(2)
const num = (name, dflt) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : dflt)
const str = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const QUICK = args.includes('--quick')
const SEEDS = num('--seeds', QUICK ? 3 : 8)
const FROM = num('--from', 1)
const MINUTES = num('--minutes', QUICK ? 6 : 10)
const SR = 12000
const F = 128 // one finder frame: 512 samples at 48 kHz
const MIN_FRAMES = Math.round(60 * FRAME_RATE)
const cache = process.env.GATE_BENCH_DIR || path.join(os.tmpdir(), 'callout-gate-bench')
mkdirSync(cache, { recursive: true })

const CLUBS = [
  { name: 'calm club', adj: -28, babble: -45 },
  { name: 'loud club', adj: -28, babble: -32 },
  { name: 'loud club, quiet talkers', adj: -34, babble: -32 },
]
const SIZES = [3, 5]

function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- speech -------------------------------------------------------------------------------------------------

function parseWav(file) {
  const buf = readFileSync(file)
  let at = 12
  let fmt = null
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'fmt ') fmt = { tag: buf.readUInt16LE(at + 8), channels: buf.readUInt16LE(at + 10), rate: buf.readUInt32LE(at + 12), bits: buf.readUInt16LE(at + 22) }
    if (id === 'data') {
      if (!fmt || fmt.tag !== 3 || fmt.bits !== 32 || fmt.channels !== 1 || fmt.rate !== 48000) throw new Error(`unexpected wav format in ${file}`)
      const n = Math.min(size, buf.length - at - 8) >> 2
      const out = new Float32Array(n)
      for (let i = 0; i < n; i++) out[i] = buf.readFloatLE(at + 8 + i * 4)
      return out
    }
    at += 8 + size + (size & 1)
  }
  throw new Error(`no data chunk in ${file}`)
}

function speak(voice, text) {
  const name = `${voice}-${Buffer.from(text).toString('hex').slice(0, 24)}`.replace(/[^\w-]/g, '_')
  const wav = path.join(cache, `${name}.wav`)
  if (!existsSync(wav)) {
    const aiff = path.join(cache, `${name}.aiff`)
    execFileSync('say', ['-v', voice, '-o', aiff, text])
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEF32@48000', '-c', '1', aiff, wav])
  }
  const x = parseWav(wav)
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]) < 0.003) a++
  while (b > a && Math.abs(x[b - 1]) < 0.003) b--
  // 48 -> 12 kHz (a 4-tap average is enough for loudness frames), speech level -20 dBFS
  const y = new Float32Array(Math.floor((b - a) / 4))
  for (let i = 0; i < y.length; i++) y[i] = (x[a + 4 * i] + x[a + 4 * i + 1] + x[a + 4 * i + 2] + x[a + 4 * i + 3]) / 4
  let e = 0
  for (const v of y) e += v * v
  const k = 0.1 / Math.sqrt(e / y.length)
  for (let i = 0; i < y.length; i++) y[i] *= k
  return y
}

const TEAM = ['Daniel', 'Fred', 'Karen', 'Moira', 'Ralph']
const STRANGERS = ['Samantha', 'Tessa', 'Rishi', 'Albert', 'Kathy', 'Junior']
const CALLOUTS = ['one B', 'flash out', "he's low, 20 HP", 'rotate A', 'two long', 'smoke mid', 'eco round', 'plant down', 'rush B, rush B', 'watch the flank', 'one A short', 'fall back', 'defuse, defuse', 'they are stacked A']
const BANTER = [
  'Bro did you see that? He just flicked me through the smoke, that is so unfair!',
  'No way, I had him, I swear the server is broken today, let us go again!',
  'Hey, who has the charger? My mouse is dying and the round is about to start.',
  'That was insane, did you hear him scream? Everybody in the row heard that!',
  'Okay okay okay, one more, then we get food. I am starving, honestly.',
  'Rush the middle, rush the middle, I am telling you, they never watch it!',
  'Why is nobody buying? We are rich, buy the rifles, come on, come on!',
  'Oh my god, no, no, no, he is behind you, turn around, turn around!',
  'We won! We actually won! Tell the manager to bring us tea!',
  'Wait, wait, my headset is cutting out, can you hear me now? Hello?',
]

// ---- the club -----------------------------------------------------------------------------------------------

function talkTrack(clips, rand, total, activity, gain = 1) {
  const out = new Float32Array(total)
  let t = Math.floor(rand() * SR * 4)
  while (t < total) {
    const clip = clips[Math.floor(rand() * clips.length)]
    const n = Math.min(clip.length, total - t)
    for (let i = 0; i < n; i++) out[t + i] += clip[i] * gain
    t += clip.length + Math.floor((-Math.log(1 - rand()) * clip.length * (1 - activity)) / activity)
  }
  return out
}

/** Schroeder reverb (4 combs, 2 allpasses), RT60 `rt60` s, scaled to the input's energy. */
function reverb(x, seed, rt60 = 0.6) {
  const rand = rng(seed)
  const combs = [1116, 1188, 1277, 1356].map((d) => Math.round((d * SR) / 44100) + Math.floor(rand() * 20))
  const out = new Float32Array(x.length)
  const bufs = combs.map((d) => new Float32Array(d))
  const gains = combs.map((d) => Math.pow(10, (-3 * d) / (rt60 * SR)))
  const idx = [0, 0, 0, 0]
  for (let t = 0; t < x.length; t++) {
    let s = 0
    for (let c = 0; c < 4; c++) {
      const b = bufs[c]
      const y = b[idx[c]]
      b[idx[c]] = x[t] + y * gains[c]
      idx[c] = idx[c] + 1 === b.length ? 0 : idx[c] + 1
      s += y
    }
    out[t] = s
  }
  for (const d0 of [556, 441]) {
    const b = new Float32Array(Math.round((d0 * SR) / 44100) + Math.floor(rand() * 10))
    let i = 0
    for (let t = 0; t < out.length; t++) {
      const bv = b[i]
      const input = out[t]
      out[t] = -input + bv
      b[i] = input + bv * 0.5
      i = i + 1 === b.length ? 0 : i + 1
    }
  }
  let ex = 0
  let eo = 0
  for (let t = 0; t < x.length; t++) {
    ex += x[t] * x[t]
    eo += out[t] * out[t]
  }
  const k = eo > 0 ? Math.sqrt(ex / eo) : 0
  for (let t = 0; t < out.length; t++) out[t] *= k
  return out
}

const dbu = (x) => Math.pow(10, x / 20)

function simulate(club, n, seed, voices, strangers) {
  const rand = rng(seed * 7919 + n * 104729 + club.adj * 31 + club.babble)
  const total = MINUTES * 60 * SR
  const frames = Math.floor(total / F)
  const uni = (w) => (rand() * 2 - 1) * w
  // Seats 0..n-1 get shuffled ids and voices, so neither the names nor the voices give the order away.
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].slice(0, n).sort(() => rand() - 0.5)
  const who = [...TEAM].sort(() => rand() - 0.5).slice(0, n)
  const people = ids.map((id, seat) => ({ id, seat, loud: uni(4), sens: uni(6), boom: uni(2) }))
  const voice = people.map((p, i) => talkTrack(voices[who[i]], rand, total, 0.25, dbu(p.loud)))
  const room = voice.map((v, i) => reverb(v, seed * 13 + i))
  let babble = new Float32Array(total)
  for (const s of STRANGERS) {
    const tr = talkTrack(strangers[s], rand, total, 0.35)
    for (let t = 0; t < total; t++) babble[t] += tr[t]
  }
  const wet = reverb(babble, seed * 17 + 5)
  for (let t = 0; t < total; t++) babble[t] = 0.3 * babble[t] + wet[t]
  let eb = 0
  for (let t = 0; t < total; t++) eb += babble[t] * babble[t]
  const bk = (0.1 * dbu(club.babble)) / Math.sqrt(eb / total)
  for (let t = 0; t < total; t++) babble[t] *= bk

  const mic = []
  const own = []
  for (const p of people) {
    const sens = dbu(p.sens)
    const boom = dbu(p.boom)
    const others = people
      .filter((q) => q !== p)
      .map((q, k) => {
        const d = 0.75 * Math.abs(q.seat - p.seat)
        return { v: voice[people.indexOf(q)], r: room[people.indexOf(q)], g: dbu(club.adj) * (0.75 / d), gr: dbu(club.adj) * 0.5, tau: Math.round((d / 343) * SR), k }
      })
    const off = Math.floor(rand() * total)
    const clickAmp = 0.3 * dbu(-30)
    const hiss = 0.1 * dbu(-65) * Math.sqrt(3)
    const m = new Float64Array(frames)
    const o = new Float64Array(frames)
    const pv = voice[people.indexOf(p)]
    let nextClick = Math.floor(-Math.log(1 - rand()) * (SR / 5))
    let clickAt = -1e9
    for (let f = 0; f < frames; f++) {
      let e = 0
      let eo = 0
      for (let k = 0; k < F; k++) {
        const t = f * F + k
        const mine = boom * pv[t]
        let x = mine
        for (const q of others) x += q.g * (t >= q.tau ? q.v[t - q.tau] : 0) + q.gr * q.r[t]
        if (t === nextClick) {
          clickAt = t
          nextClick += 1 + Math.floor(-Math.log(1 - rand()) * (SR / 5))
        }
        const ct = t - clickAt
        if (ct < 48) x += (rand() * 2 - 1) * clickAmp * Math.exp(-ct / 12)
        x += babble[(t + off) % total] + (rand() * 2 - 1) * hiss
        x *= sens
        e += x * x
        eo += mine * mine
      }
      m[f] = e / F
      o[f] = eo / F
    }
    mic.push(m)
    own.push(o)
  }

  // What each player sends: their mic through a gate that opens on their own voice, levelled to -20 dBFS.
  const sent = people.map((p, i) => {
    let sum = 0
    let cnt = 0
    for (const v of own[i]) if (v > 1e-6) (sum += v), cnt++
    const open = (sum / Math.max(cnt, 1)) * dbu(-50)
    const gate = new Uint8Array(frames)
    let hold = 0
    for (let f = 0; f < frames; f++) {
      hold = own[i][f] > open ? 15 : Math.max(0, hold - 1)
      gate[f] = hold > 0 ? 1 : 0
    }
    let es = 0
    let ns = 0
    for (let f = 0; f < frames; f++) if (gate[f]) (es += mic[i][f]), ns++
    const agc = 0.01 / (es / Math.max(ns, 1))
    const s = new Float64Array(frames)
    for (let f = 0; f < frames; f++) s[f] = gate[f] ? mic[i][f] * agc : 1e-9
    return s
  })
  const links = people.map(() => people.map(() => ({ base: 80 + rand() * 40, period: 40 + rand() * 50, phase: rand() * 2 * Math.PI })))

  const meters = people.map(() => new LeakMeter())
  const checks = []
  for (let f = 0; f < frames; f++) {
    for (let r = 0; r < n; r++) {
      const streams = {}
      for (let q = 0; q < n; q++) {
        if (q === r) continue
        const l = links[r][q]
        const lag = ((l.base + 15 * Math.sin((2 * Math.PI * f) / FRAME_RATE / l.period + l.phase)) / 1000) * FRAME_RATE
        const x = f - lag
        const i = Math.floor(x)
        const a = x - i
        streams[people[q].id] = i < 0 ? 1e-9 : sent[q][i] * (1 - a) + sent[q][Math.min(i + 1, frames - 1)] * a
      }
      meters[r].push(mic[r][f], streams)
    }
    if ((f + 1) % MIN_FRAMES === 0) {
      const rows = {}
      people.forEach((p, r) => (rows[p.id] = meters[r].row()))
      checks.push(rows)
    }
  }
  return { ids, truth: [...people].sort((a, b) => a.seat - b.seat).map((p) => p.id), people, checks }
}

// ---- run ----------------------------------------------------------------------------------------------------

const t0 = Date.now()
let all
if (str('--load')) {
  all = JSON.parse(readFileSync(str('--load'), 'utf8'))
} else {
  const voices = Object.fromEntries(TEAM.map((v) => [v, [...CALLOUTS, ...BANTER].map((s) => speak(v, s))]))
  const strangers = Object.fromEntries(STRANGERS.map((v) => [v, BANTER.map((s) => speak(v, s))]))
  console.log(`speech ready in ${((Date.now() - t0) / 1000).toFixed(1)} s; ${SEEDS} seeds x ${MINUTES} min per club`)
  all = []
  for (const club of CLUBS) for (const n of SIZES) for (let seed = FROM; seed < FROM + SEEDS; seed++) all.push({ club: club.name, n, seed, ...simulate(club, n, seed, voices, strangers) })
  if (str('--save')) writeFileSync(str('--save'), JSON.stringify(all))
}

const verdict = (res, truth) => (!res ? 'unsure' : res.row.join() === truth.join() || res.row.join() === [...truth].reverse().join() ? 'right' : 'wrong')
const OPTION_SETS = [
  { label: 'default', o: SEAT_OPTIONS },
  ...(args.includes('--tune')
    ? [
        { label: 'margin 3', o: { ...SEAT_OPTIONS, minMargin: 3 } },
        { label: 'margin 5', o: { ...SEAT_OPTIONS, minMargin: 5 } },
        { label: 'm5 s12', o: { ...SEAT_OPTIONS, minMargin: 5, minSecs: 12 } },
      ]
    : []),
]
const leaks = []
for (const club of CLUBS) {
  for (const n of SIZES) {
    const runs = all.filter((r) => r.club === club.name && r.n === n)
    if (!runs.length) continue
    for (const { label, o } of OPTION_SETS) {
      const cells = []
      for (let m = 0; m < runs[0].checks.length; m++) {
        const c = { right: 0, wrong: 0, unsure: 0 }
        for (const run of runs) c[verdict(solveSeats(run.ids, run.checks[m], o), run.truth)] += 1
        cells.push(`${c.right}/${c.wrong}/${c.unsure}`)
      }
      console.log(`${club.name.padEnd(26)} n=${n} ${label.padEnd(10)} ${cells.map((c, i) => `${i + 1}m ${c}`.padEnd(11)).join(' ')}`)
    }
    for (const run of runs) {
      const last = run.checks[run.checks.length - 1]
      for (const p of run.people) {
        for (const q of run.people) {
          const l = last[p.id]?.[q.id]
          if (l) leaks.push({ club: club.name, d: Math.abs(p.seat - q.seat), ...l })
        }
      }
    }
  }
}
console.log('\nright/wrong/not sure over the seeds, per minute of play. What the meters saw at the end:')
const pct = (xs, q) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : NaN)
const med = (xs) => pct(xs, 0.5)
for (const club of CLUBS) {
  for (const d of [1, 2, 3, 4]) {
    const ls = leaks.filter((l) => l.club === club.name && l.d === d)
    if (!ls.length) continue
    const ok = ls.filter((l) => l.fit >= TRUST.fit && l.peak >= TRUST.peak && l.secs >= SEAT_OPTIONS.minSecs)
    console.log(
      `${club.name.padEnd(26)} ${d} seat(s) apart: trusted ${ok.length}/${ls.length}, leak ${med(ls.map((l) => l.db))} dB (10-90%: ${pct(ls.map((l) => l.db), 0.1)} to ${pct(ls.map((l) => l.db), 0.9)}), fit ${med(ls.map((l) => l.fit))}, peak ${med(ls.map((l) => l.peak))}, lag ${med(ls.map((l) => l.lagMs))} ms, ${med(ls.map((l) => l.secs))} s alone`,
    )
  }
}
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
