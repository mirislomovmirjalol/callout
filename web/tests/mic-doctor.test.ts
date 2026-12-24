import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MIN_TAKE_SECONDS,
  Meter,
  TAKE_SECONDS,
  analyze,
  combineFixes,
  cueLeak,
  cueWave,
  decide,
  describeChanges,
  diagnose,
  lineText,
  suggestGainDb,
  suggestThreshold,
  tune,
  type DoctorContext,
  type IssueKind,
  type Recording,
} from '../src/lib/audio/mic-doctor-core.ts'
import { YOU_VOICE, CALLOUTS, cachedSpeech, put } from './bench-audio.ts'

const SR = 16000 // plenty for the checks, and fast

let seed = 7
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 0x100000000 - 0.5
}
const db = (x: number) => Math.pow(10, x / 20)

/** Voice-like: harmonics of `f0` up to `top` Hz with 4 Hz syllables. */
function voice(at: number, f0 = 140, top = 3800, phase = 0): number {
  const t = at / SR
  const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t + phase)
  let s = 0
  let h = 0
  for (let f = f0; f < top; f += f0) {
    s += Math.sin(2 * Math.PI * f * t + h) / (1 + f / 600)
    h++
  }
  return (s / Math.sqrt(h / 2)) * env * 2.4
}

interface Talk {
  /** Your phrases' level (dBFS RMS-ish); `soft` makes every third phrase this many dB softer. */
  voiceDb?: number
  soft?: number
  /** Steady hiss under everything. */
  noiseDb?: number
  /** Steady low-passed noise (a fan). */
  fanDb?: number
  /** Two other voices talking all the time, this level. */
  babbleDb?: number
  top?: number
  clip?: boolean
  seconds?: number
}

/** One take the way the check hears it: you say short phrases (0.6 s on, 0.4 s off) from 0.4 s, over the room. */
function take(o: Talk = {}): Float32Array {
  const n = Math.round((o.seconds ?? TAKE_SECONDS) * SR)
  const out = new Float32Array(n)
  let fan = 0
  let fan2 = 0
  const a = Math.exp((-2 * Math.PI * 700) / SR)
  for (let i = 0; i < n; i++) {
    let v = 0
    const t = i / SR - 0.4
    if (o.voiceDb !== undefined && t >= 0 && t % 1 < 0.6) {
      const phrase = Math.floor(t)
      const level = o.voiceDb - (o.soft && phrase % 3 === 2 ? o.soft : 0)
      v += voice(i, 140, o.top ?? 3800) * db(level)
    }
    if (o.babbleDb !== undefined) {
      // Two neighbours: other pitches and syllable rates, never silent together.
      v += (voice(i, 190, 3000, 1.3) * 0.7 + voice(Math.round(i * 1.37), 115, 3000, 2.1) * 0.7) * db(o.babbleDb)
    }
    if (o.noiseDb !== undefined) v += rand() * 3.46 * db(o.noiseDb)
    if (o.fanDb !== undefined) {
      fan = (1 - a) * rand() * 2 + a * fan
      fan2 = (1 - a) * fan + a * fan2
      v += fan2 * 6.7 * db(o.fanDb) // about `fanDb` dBFS RMS
    }
    out[i] = o.clip ? Math.max(-1, Math.min(1, v * 8)) : v
  }
  return out
}

const rec = (samples: Float32Array, cueAt: number | null = null): Recording => ({ sampleRate: SR, take: samples, cueAt })

const ctx = (patch: Partial<DoctorContext> = {}): DoctorContext => ({
  micGainDb: 0,
  micAuto: true,
  echoCancellation: true,
  suppression: 'rnnoise',
  transmitMode: 'voice',
  highpass: true,
  onlyMe: false,
  threshold: -50,
  micId: 'mic-a',
  trackMuted: false,
  trackLabel: 'USB Microphone',
  captureRate: 48000,
  devices: [
    { id: 'default', label: 'Default' },
    { id: 'mic-a', label: 'USB Microphone' },
    { id: 'mic-b', label: 'Built-in Microphone' },
  ],
  ...patch,
})

const kinds = (r: Recording, c = ctx()): IssueKind[] => diagnose(c, r).issues.map((i) => i.kind)
const check = (r: Recording, c = ctx()) => tune(c, diagnose(c, r))

test('a quiet room: the AI filter, Only my voice off, a gate under -40 and auto level from the right volume', () => {
  const r = rec(take({ voiceDb: -30, noiseDb: -75 }))
  assert.deepEqual(kinds(r), [])
  const t = check(r)
  assert.equal(t.ok, true)
  assert.equal(t.room, 'quiet')
  assert.equal(t.line, 'Tuned for a quiet room.')
  assert.equal(t.patch.suppression, 'rnnoise')
  assert.equal(t.patch.onlyMe, false)
  assert.ok(t.patch.threshold <= -40 && t.patch.threshold >= -60, String(t.patch.threshold))
  assert.equal(t.patch.micAuto, true)
  assert.ok(t.patch.micGainDb > 0)
  assert.deepEqual(t.issues, [])
})

test('a quiet room never keeps the strongest filter (it costs delay)', () => {
  assert.equal(check(rec(take({ voiceDb: -30, noiseDb: -75 })), ctx({ suppression: 'gtcrn' })).patch.suppression, 'rnnoise')
  assert.equal(check(rec(take({ voiceDb: -30, noiseDb: -75 })), ctx({ suppression: 'browser' })).patch.suppression, 'browser')
})

test('digital silence is "muted by the system": nothing changes, one tap tries another mic', () => {
  const r = rec(new Float32Array(SR * 4))
  const d = diagnose(ctx(), r)
  assert.deepEqual(d.issues.map((i) => i.kind), ['muted'])
  assert.equal(d.issues[0].fix?.patch.micId, 'mic-b')
  assert.equal(d.issues[0].fix?.rerun, true)
  assert.equal(d.issues[0].fixName, 'Built-in Microphone')
  const t = tune(ctx(), d)
  assert.equal(t.ok, false)
  assert.equal(t.line, d.issues[0].text)
  assert.deepEqual(t.patch, { suppression: 'rnnoise', onlyMe: false, highpass: true, echoCancellation: true, threshold: -50, micAuto: true, micGainDb: 0 })
})

test('a track the browser reports as muted counts as muted', () => {
  assert.deepEqual(kinds(rec(take({ noiseDb: -90 })), ctx({ trackMuted: true })), ['muted'])
})

test('next to nothing coming in is the wrong device; hiss without a voice is "did not hear you"', () => {
  assert.deepEqual(kinds(rec(take({ noiseDb: -84 }))), ['no-signal'])
  const unheard = diagnose(ctx(), rec(take({ noiseDb: -55 })))
  assert.deepEqual(unheard.issues.map((i) => i.kind), ['unheard'])
  assert.match(unheard.issues[0].text, /Talk like in a match/)
  assert.equal(tune(ctx(), unheard).ok, false)
})

test('a loopback input is the wrong device even if it is loud', () => {
  const d = diagnose(ctx({ trackLabel: 'Stereo Mix (Realtek)' }), rec(take({ voiceDb: -24, noiseDb: -66 })))
  assert.equal(d.issues[0].kind, 'no-signal')
  assert.match(d.issues[0].text, /records the computer/)
})

test('a faint voice: auto level starts higher; at full boost it says to raise the system volume', () => {
  const soft = check(rec(take({ voiceDb: -44, noiseDb: -90 })))
  assert.equal(soft.ok, true)
  assert.ok(soft.patch.micGainDb >= 18, String(soft.patch.micGainDb))
  const faint = check(rec(take({ voiceDb: -58, noiseDb: -100 })))
  assert.equal(faint.patch.micGainDb, 24)
  assert.equal(faint.issues[0]?.kind, 'quiet')
  assert.equal(faint.issues[0].fix, null)
})

test('a mic that clips by itself: volume 0, and the advice to lower it in the system', () => {
  const t = check(rec(take({ voiceDb: -10, noiseDb: -66, clip: true })), ctx({ micGainDb: 9, micAuto: false }))
  assert.equal(t.ok, true)
  assert.equal(t.patch.micGainDb, 0)
  assert.equal(t.issues[0]?.kind, 'clipping')
  assert.match(t.issues[0].text, /system sound settings/)
})

test('a fan: the AI filter takes it, Only my voice stays off', () => {
  const r = rec(take({ voiceDb: -28, fanDb: -48 }))
  const t = check(r, ctx({ suppression: 'off' }))
  assert.equal(t.room, 'noisy')
  assert.equal(t.line, 'Tuned for a noisy room: the filter takes out the steady noise.')
  assert.equal(t.patch.suppression, 'rnnoise')
  assert.equal(t.patch.onlyMe, false)
})

test('neighbours talking: Only my voice; the strongest filter when they are close, the AI filter when far', () => {
  const near = check(rec(take({ voiceDb: -26, babbleDb: -39, noiseDb: -80 })))
  assert.equal(near.room, 'loud')
  assert.equal(near.patch.onlyMe, true)
  assert.equal(near.patch.suppression, 'gtcrn')
  const far = check(rec(take({ voiceDb: -26, babbleDb: -48, noiseDb: -80 })))
  assert.equal(far.room, 'loud')
  assert.equal(far.patch.onlyMe, true)
  assert.equal(far.patch.suppression, 'rnnoise')
  // Only my voice decides the gate: it stays at least 16 dB under you.
  assert.ok(near.patch.threshold <= -38)
})

test('neighbours nearly as loud as you: push to talk is the advice', () => {
  const t = check(rec(take({ voiceDb: -26, babbleDb: -31, noiseDb: -80 })))
  assert.equal(t.room, 'loud')
  assert.equal(t.line, 'Tuned for a loud room: the filter keeps neighbours down.')
  const loud = t.issues.find((i) => i.kind === 'loud-room')
  assert.ok(loud, JSON.stringify(t.issues.map((i) => i.kind)))
  assert.equal(loud.fix?.patch.transmitMode, 'ptt')
})

test('your own softer phrases and quiet clicks are not neighbours', () => {
  const samples = take({ voiceDb: -28, soft: 11, noiseDb: -78 })
  for (let at = Math.round(0.2 * SR); at < samples.length - 64; at += Math.round(0.37 * SR)) {
    for (let i = 0; i < 64; i++) samples[at + i] += rand() * db(-34) * (1 - i / 64)
  }
  const r = analyze(rec(samples))
  assert.equal(r.neighbours, false)
  const t = check(rec(samples))
  assert.equal(t.room, 'quiet')
  assert.equal(t.patch.onlyMe, false)
})

test('push to talk: the room is set, but a gate warning would be pointless', () => {
  const t = check(rec(take({ voiceDb: -26, babbleDb: -31, noiseDb: -80 })), ctx({ transmitMode: 'ptt' }))
  assert.equal(t.room, 'loud')
  assert.equal(t.issues.some((i) => i.kind === 'loud-room'), false)
  assert.equal(t.line, 'Tuned for a loud room: the filter keeps neighbours down.')
})

test('headset in call mode: narrow audio plus a headset name', () => {
  const headset = ctx({ trackLabel: 'Headset (AirPods Pro Hands-Free)' })
  assert.ok(kinds(rec(take({ voiceDb: -26, noiseDb: -70, top: 3600 })), headset).includes('bluetooth'))
  assert.equal(kinds(rec(take({ voiceDb: -26, noiseDb: -70, top: 7600 })), headset).includes('bluetooth'), false)
  // A narrow USB mic is not a headset: no false alarm.
  assert.equal(kinds(rec(take({ voiceDb: -26, noiseDb: -70, top: 3600 }))).includes('bluetooth'), false)
  const t = check(rec(take({ voiceDb: -26, noiseDb: -70, top: 3600 })), headset)
  assert.equal(t.issues[0]?.kind, 'bluetooth')
  assert.equal(t.issues[0].fix?.patch.micId, 'mic-b')
})

/** The cue as the mic hears it, `levelDb` re what was played, `lagMs` late. */
function withCue(samples: Float32Array, cueAt: number, levelDb: number | null, lagMs: number): Float32Array {
  const out = samples.slice()
  if (levelDb === null) return out
  const cue = cueWave(SR)
  const at = cueAt + Math.round((lagMs / 1000) * SR)
  for (let i = 0; i < cue.length && at + i < out.length; i++) out[at + i] += cue[i] * db(levelDb)
  return out
}

test('the cue: found when the mic hears the speakers, with its level and delay; not found with headphones', () => {
  const at = Math.round(0.03 * SR)
  const base = take({ voiceDb: -28, noiseDb: -72 })
  const loud = cueLeak(rec(withCue(base, at, -25, 140), at))
  assert.ok(loud?.found)
  assert.ok(Math.abs(loud.db + 25) < 2, String(loud.db))
  assert.ok(Math.abs(loud.lagMs - 140) <= 10, String(loud.lagMs))
  assert.equal(cueLeak(rec(withCue(base, at, null, 0), at))?.found ?? false, false)
  assert.equal(cueLeak(rec(base, null)), null)
})

test('speakers heard loudly: Only my voice and echo cancellation on, and the advice to turn down', () => {
  const at = Math.round(0.03 * SR)
  const r = rec(withCue(take({ voiceDb: -28, noiseDb: -72 }), at, -25, 140), at)
  const off = check(r, ctx({ echoCancellation: false }))
  assert.equal(off.patch.echoCancellation, true)
  assert.equal(off.patch.onlyMe, true)
  const on = check(r)
  assert.equal(on.issues[0]?.kind, 'echo')
  assert.match(on.issues[0].text, /Turn the volume down/)
  // A faint trace (closed headphones) changes nothing.
  assert.equal(check(rec(withCue(take({ voiceDb: -28, noiseDb: -72 }), at, -65, 120), at)).patch.onlyMe, false)
})

test('the take stops early once it heard enough of you and of the room, never before 2.5 s', () => {
  const samples = take({ voiceDb: -28, noiseDb: -72 })
  const m = new Meter(SR)
  let stop = 0
  for (let at = 0; at < samples.length; at += 2048) {
    m.push(samples.subarray(at, at + 2048))
    if (m.enough(null)) {
      stop = m.seconds
      break
    }
  }
  assert.ok(stop >= MIN_TAKE_SECONDS && stop < TAKE_SECONDS, String(stop))
  const silent = new Meter(SR)
  silent.push(take({ noiseDb: -72 }))
  assert.equal(silent.enough(null), false)
})

test('the gate sits above the room and below the voice; mic volume moves the voice to the target', () => {
  const ok = suggestThreshold({ p95: -60 }, { p50: -24 })
  assert.equal(ok.ok, true)
  assert.ok(ok.threshold > -60 && ok.threshold < -24)
  const bad = suggestThreshold({ p95: -26 }, { p50: -24 })
  assert.equal(bad.ok, false)
  assert.ok(bad.threshold <= -25)
  assert.equal(suggestGainDb(-30), 12)
  assert.equal(suggestGainDb(-10), 0)
  assert.equal(suggestGainDb(-60), 24)
})

test('every fix of a result combines into one change, most urgent first', () => {
  const c = ctx({ trackLabel: 'Headset (AirPods Pro Hands-Free)', micGainDb: 9, micAuto: false })
  const thin = diagnose(c, rec(take({ voiceDb: -26, noiseDb: -70, top: 3600 }))).issues
  const cracks = diagnose(c, rec(take({ voiceDb: -10, noiseDb: -66, clip: true }))).issues
  const all = combineFixes([...thin, ...cracks])
  assert.ok(all)
  assert.equal(all.patch.micId, 'mic-b')
  assert.equal(all.patch.micGainDb, 3)
  assert.equal(all.rerun, true)
  assert.equal(combineFixes([]), null)
})

test('changes read as short lines', () => {
  const before = { micId: 'a', micGainDb: 0, micAuto: false, suppression: 'off', echoCancellation: false, transmitMode: 'voice', threshold: -50, onlyMe: false, highpass: false } as const
  const after = { ...before, micId: 'b', micGainDb: 12, micAuto: true, suppression: 'gtcrn', echoCancellation: true, threshold: -44, onlyMe: true, highpass: true } as const
  assert.deepEqual(describeChanges(before, after, [{ id: 'b', label: 'Built-in' }]).map(lineText), [
    'Mic: Built-in',
    'Auto level on',
    'Mic volume +12 dB',
    'Noise: strongest filter',
    'Only my voice on',
    'Voice focus on',
    'Echo cancellation on',
    'Gate −44 dB',
  ])
  assert.deepEqual(describeChanges(before, before), [])
})

test('a real voice (the gate bench fixture): a quiet room stays quiet', (t) => {
  const lines = CALLOUTS.slice(0, 4).map((c) => cachedSpeech(YOU_VOICE, c))
  if (lines.some((l) => l === null)) return t.skip('no cached TTS fixtures (run npm run bench:gate once on a Mac)')
  const RATE = 48000
  const out = new Float32Array(RATE * TAKE_SECONDS)
  let at = Math.round(0.5 * RATE)
  for (const clip of lines as Float32Array[]) {
    let peak = 0
    for (const v of clip) peak = Math.max(peak, Math.abs(v))
    if (at + clip.length > out.length) break
    at = put(out, clip, at, db(-14) / peak) + Math.round(0.45 * RATE)
  }
  for (let i = 0; i < out.length; i++) out[i] += rand() * db(-78)
  const r: Recording = { sampleRate: RATE, take: out, cueAt: null }
  const c = ctx()
  const tuning = tune(c, diagnose(c, r))
  assert.equal(tuning.ok, true)
  assert.equal(tuning.room, 'quiet')
  assert.equal(decide(c, analyze(r)).onlyMe, false)
})
