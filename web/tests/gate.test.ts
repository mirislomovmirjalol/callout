import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  atLevel,
  bursts,
  BLOCK,
  CLASSIC_GATE,
  concat,
  loadGate,
  NEW_GATE,
  RATE,
  rms,
  run,
  silence,
  toDb,
  tone,
  type GateInstance,
} from './gate-host.ts'

const Classic = loadGate(CLASSIC_GATE)
const New = loadGate(NEW_GATE)

const sec = (s: number) => Math.round(s * RATE)
const maxAbs = (x: Float32Array, from = 0, to = x.length) => {
  let m = 0
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(x[i]))
  return m
}
const lastYou = (r: { reports: Array<{ you?: number | null }> }) => r.reports[r.reports.length - 1].you ?? null

/** Learn-first helper: `lead` seconds of loud bursts, then `rest`. */
const ME = -20
const REPORT_S = (38 * BLOCK) / RATE // reportMs 100 fires every 38 blocks

test('onlyMe off: the output is bit-identical to the classic gate', () => {
  // Bursts at many levels, a stretch of silence, a loud tone, with auto level and a threshold / mute change on the way.
  const parts: Float32Array[] = []
  for (const db of [-60, -48, -40, -30, -20, -12]) parts.push(atLevel(bursts(2, { f0: 120 + db }), db), silence(0.4))
  parts.push(atLevel(tone(1), -25), silence(1))
  const input = concat(...parts)
  const options = { micGainDb: 6, autoLevel: true, threshold: -50, mode: 'voice' }
  const schedule = [
    { at: sec(3), message: { threshold: -42 } },
    { at: sec(6), message: { muted: true } },
    { at: sec(6.5), message: { muted: false } },
    { at: sec(9), message: { resetYou: true } },
    { at: sec(10), message: { youDb: -20, onlyMeDb: 10 } },
    { at: sec(12), message: { threshold: -50, hysteresisDb: 6 } },
  ]
  const a = run(Classic, options, input, schedule)
  const b = run(New, { ...options, onlyMe: false }, input, schedule)
  assert.equal(a.out.length, b.out.length)
  for (let i = 0; i < a.out.length; i++) {
    if (a.out[i] !== b.out[i]) assert.fail(`audio differs at sample ${i}: ${a.out[i]} vs ${b.out[i]}`)
    if (a.gainSignal[i] !== b.gainSignal[i]) assert.fail(`gain signal differs at sample ${i}`)
  }
  assert.equal(a.reports.length, b.reports.length)
  a.reports.forEach((r, i) => {
    const n = b.reports[i]
    assert.deepEqual({ level: n.level, open: n.open, speaking: n.speaking, transmitting: n.transmitting, gainDb: n.gainDb }, r)
  })
})

test('the look-ahead is unchanged: 240 samples, and the first syllable arrives at full gain', () => {
  const N = sec(1) + 37
  const onset = atLevel(tone(1, 700), -20) // hard onset: the very first sample is already loud
  const input = concat(new Float32Array(N), onset)
  for (const onlyMe of [false, true]) {
    const { out } = run(New, { onlyMe, threshold: -50, mode: 'voice' }, input)
    assert.equal(maxAbs(out, 0, N + 240), 0, 'nothing before the delayed onset')
    // The look-ahead of 240 samples: sample N of the input is sample N + 240 of the output, at full gain.
    let worst = 0
    let counted = 0
    for (let k = 0; k < 600; k++) {
      const x = input[N + k]
      if (Math.abs(x) < 1e-4) continue
      worst = Math.max(worst, Math.abs(out[N + 240 + k] - x) / Math.abs(x))
      counted++
    }
    assert.ok(counted > 100)
    assert.ok(worst < 1e-6, `onlyMe=${onlyMe}: onset not at full gain (worst relative error ${worst})`)
  }
})

test('once it knows your voice, voices 20 dB under yours never open the mic; 8 dB under still do', () => {
  const lead = atLevel(bursts(6, { f0: 140 }), ME)
  const quiet = atLevel(bursts(10, { f0: 190, phase: 1 }), ME - 20)
  const near = atLevel(bursts(10, { f0: 190, phase: 1 }), ME - 8)

  const q = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, concat(lead, quiet))
  assert.ok(maxAbs(q.out, lead.length + sec(0.5)) === 0, 'a neighbour 20 dB under you leaked through')
  const you = lastYou(q)
  assert.ok(you !== null && you > ME - 3 && you < ME + 1.5, `learned you = ${you}`)
  assert.ok((q.reports[q.reports.length - 1].threshold ?? -99) > -50, 'the effective threshold follows your voice')

  const n = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, concat(lead, near))
  assert.ok(maxAbs(n.out, lead.length + sec(0.5)) > 0.001, 'a voice 8 dB under yours must still open the gate')

  // Without Only my voice the same quiet voice opens the gate (the problem this feature solves).
  const off = run(New, { onlyMe: false, threshold: -50, mode: 'voice' }, concat(lead, quiet))
  assert.ok(maxAbs(off.out, lead.length + sec(0.5)) > 0.001)
})

test('30 s of voices below the effective threshold leave `you` where it was', () => {
  const lead = atLevel(bursts(8, { f0: 140 }), ME)
  const first = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, lead)
  const before = lastYou(first)
  const quiet = atLevel(bursts(30, { f0: 200, phase: 2 }), ME - 18)
  const r = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, concat(lead, quiet))
  const after = lastYou(r)
  assert.ok(before !== null && after !== null)
  assert.ok(Math.abs(after - before) < 0.5, `you moved from ${before} to ${after}`)
})

test('a level learned too high comes down slowly through the mid zone, and settles on your real level', () => {
  // A shout at -10 teaches `you`; from then on you talk at -20 (10 dB lower: not a top window, but above the effective threshold).
  const shout = atLevel(bursts(6, { f0: 140 }), -10)
  const talk = atLevel(bursts(90, { f0: 140, phase: 0.5 }), ME - 4)
  const r = run(New, { onlyMe: true, threshold: -50, mode: 'voice', reportMs: 100 }, concat(shout, talk))
  const at = (s: number) => {
    const rep = r.reports[Math.round(s / REPORT_S)]
    return rep.you ?? NaN
  }
  const start = at(6)
  assert.ok(start > -12.5 && start < -8, `learned the shout: ${start}`)
  // Nothing happens for the first 10 s of no top windows.
  assert.ok(Math.abs(at(15) - start) < 0.6, `moved too early: ${at(15)} vs ${start}`)
  // Then it goes down by at most 0.3 dB/s while it is still in the mid zone (until your talk reaches the top band).
  let prev = at(16)
  for (let s = 17; s < 96 && prev > -15.5; s++) {
    const v = at(s)
    assert.ok(prev - v < 0.31, `dropped ${prev - v} dB in 1 s at ${s} s`)
    prev = v
  }
  assert.ok(at(30) < start - 0.5, `no recovery yet at 30 s: ${at(30)}`)
  const final = at(95)
  assert.ok(final < -21 && final > -29, `settled at ${final}, your voice is about ${ME - 4}`)
})

test('resetYou forgets, youDb seeds', () => {
  const lead = atLevel(bursts(6, { f0: 140 }), ME)
  const input = concat(lead, silence(1))
  const forgot = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, input, [{ at: lead.length + 100, message: { resetYou: true } }])
  assert.equal(lastYou(forgot), null)
  assert.equal(forgot.reports[forgot.reports.length - 1].threshold, -50)
  const seeded = run(New, { onlyMe: true, youDb: -22, threshold: -50, mode: 'voice' }, silence(1))
  assert.equal(lastYou(seeded), -22)
  assert.equal(seeded.reports[seeded.reports.length - 1].threshold, -36)
  assert.equal((seeded.gate as GateInstance).learnS, 2)
  // A seed of 0 dB is clamped to -3.
  assert.equal(lastYou(run(New, { onlyMe: true, youDb: 0, mode: 'voice' }, silence(0.2))), -3)
})

test('the threshold is never below the setting, and PTT / open mic are untouched', () => {
  const r = run(New, { onlyMe: true, youDb: -60, threshold: -50, mode: 'voice' }, silence(1))
  assert.equal(r.reports[r.reports.length - 1].threshold, -50, 'you - K is under the setting, so the setting wins')
  const open = run(New, { onlyMe: true, youDb: -20, threshold: -50, mode: 'open' }, silence(0.5))
  assert.equal(open.reports[open.reports.length - 1].threshold, -50)
  assert.equal(maxAbs(run(New, { onlyMe: true, youDb: -20, mode: 'open' }, tone(0.2)).out, sec(0.1)) > 0.5, true)
})

test('soft hold: the tail after a word ducks to about -12 dB before the hold ends, and the next word is at full gain', () => {
  const word = atLevel(bursts(1, { f0: 140, offMs: 0, onMs: 1000, flat: true }), ME)
  // After the word, a low steady hum that is under the close level (so the gate only stays open for its hold time).
  const hum = atLevel(tone(1.2, 700), ME - 30)
  const next = atLevel(tone(1, 700), ME) // hard onset
  const lead = atLevel(bursts(5, { f0: 140 }), ME) // teaches `you`
  const input = concat(lead, silence(0.3), word, hum, silence(0.2), next)
  const wordEnd = lead.length + sec(0.3) + word.length
  const delay = 240

  const ratioDb = (out: Float32Array, a: number, b: number) => toDb(rms(out, a + delay, b + delay)) - toDb(rms(input, a, b))
  const on = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, input)
  const off = run(New, { onlyMe: false, threshold: -50, mode: 'voice' }, input)

  const early = ratioDb(on.out, wordEnd + sec(0.01), wordEnd + sec(0.05))
  const mid = ratioDb(on.out, wordEnd + sec(0.1), wordEnd + sec(0.12))
  const late = ratioDb(on.out, wordEnd + sec(0.18), wordEnd + sec(0.195))
  assert.ok(Math.abs(early) < 0.5, `ducked too early: ${early} dB`)
  assert.ok(mid < -3 && mid > late, `the duck should be on its way: ${mid} dB`)
  // 60 ms of waiting plus a 40 ms time constant: about -11 dB when the 200 ms hold ends.
  assert.ok(late < -10 && late > -12.5, `hold tail should be near -12 dB, got ${late}`)
  // The classic hold lets the hum through at full level.
  assert.ok(Math.abs(ratioDb(off.out, wordEnd + sec(0.18), wordEnd + sec(0.195))) < 0.5)

  // The next word starts at full gain (look-ahead): first 20 ms of it after the gate closed and reopened.
  // (A word that follows within the hold time is the test above: the duck must be gone before its first sample.)
  const nextStart = input.length - next.length
  let worst = 0
  for (let k = 0; k < sec(0.02); k++) {
    const x = input[nextStart + k]
    if (Math.abs(x) < 1e-3) continue
    worst = Math.max(worst, Math.abs(on.out[nextStart + delay + k] - x) / Math.abs(x))
  }
  assert.ok(worst < 0.01, `the next word did not start at full gain (error ${worst})`)
})

test('a word that comes while the tail is already ducked starts at full gain', () => {
  const lead = atLevel(bursts(5, { f0: 140 }), ME)
  const word = atLevel(bursts(1, { f0: 140, offMs: 0, onMs: 1000, flat: true }), ME)
  const hum = atLevel(tone(0.15, 700), ME - 30) // 150 ms: the gate is still in its hold, and the duck is about -8 dB
  const next = atLevel(tone(0.5, 700), ME)
  const input = concat(lead, silence(0.3), word, hum, next)
  const r = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, input)
  const nextStart = input.length - next.length
  // (the output is 240 samples late: this is the hum as it is played in the 20 ms before the word is detected)
  const humRatio = toDb(rms(r.out, nextStart - sec(0.02), nextStart)) - toDb(rms(input, nextStart - sec(0.02) - 240, nextStart - 240))
  assert.ok(humRatio < -5, `the hum was not ducked before the word (${humRatio} dB), so the test shows nothing`)
  let worst = 0
  for (let k = 0; k < sec(0.01); k++) {
    const x = input[nextStart + k]
    if (Math.abs(x) < 1e-3) continue
    worst = Math.max(worst, Math.abs(r.out[nextStart + 240 + k] - x) / Math.abs(x))
  }
  assert.ok(worst < 0.01, `the word came out ducked (error ${worst})`)
})

test('a voice just under the open level cannot hold the gate open once you stop (hysteresis <= 2 dB while lifted)', () => {
  const lead = atLevel(bursts(5, { f0: 140 }), ME)
  const learned = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, lead)
  const eff = learned.reports[learned.reports.length - 1].threshold ?? NaN
  assert.ok(eff > -40 && eff < -30, `effective threshold ${eff}`)
  const tail = (db: number) => {
    const r = run(New, { onlyMe: true, threshold: -50, mode: 'voice' }, concat(lead, atLevel(tone(2, 700), db)))
    return maxAbs(r.out, lead.length + sec(1))
  }
  assert.ok(tail(eff - 1) > 0.001, 'within 2 dB of the open level still holds (the probe works)')
  assert.equal(tail(eff - 3), 0, 'a tone 3 dB under the open level kept the gate open')
})

test('auto level learns from you only: neighbours that open the gate do not move the makeup gain', () => {
  const lead = atLevel(bursts(10, { f0: 140 }), ME)
  const neighbour = atLevel(bursts(15, { f0: 200, phase: 1 }), ME - 11) // above eff (-34) but 11 dB under you
  const r = run(New, { onlyMe: true, threshold: -50, mode: 'voice', autoLevel: true, micGainDb: 0, reportMs: 100 }, concat(lead, neighbour))
  const gainAt = (s: number) => r.reports[Math.round(s / REPORT_S)].gainDb
  assert.ok(Math.abs(gainAt(24) - gainAt(10.5)) < 0.5, `gain moved from ${gainAt(10.5)} to ${gainAt(24)}`)
})

test('no allocation per block: process() reuses its state (smoke check on object shape)', () => {
  const gate = new New({ processorOptions: { onlyMe: true } })
  const before = Object.keys(gate).sort().join()
  const inp = [[new Float32Array(BLOCK).fill(0.1)]]
  const outp = [[new Float32Array(BLOCK)], [new Float32Array(BLOCK)]]
  for (let i = 0; i < 1000; i++) gate.process(inp, outp)
  assert.equal(Object.keys(gate).sort().join(), before)
})
