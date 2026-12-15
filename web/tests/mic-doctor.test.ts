import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PROBE_PULSES,
  PROBE_SECONDS,
  QUIET_SECONDS,
  SPEECH_SECONDS,
  combineFixes,
  describeChanges,
  diagnose,
  suggestGainDb,
  suggestThreshold,
  type DoctorContext,
  type IssueKind,
  type Recording,
} from '../src/lib/mic-doctor-core.ts'

const SR = 16000 // plenty for the checks, and fast

let seed = 7
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 0x100000000 - 0.5
}
const db = (x: number) => Math.pow(10, x / 20)

/** Voice-like: harmonics of 140 Hz up to `top` Hz, 4 Hz syllables, on top of noise at `noiseDb` RMS. */
function signal(seconds: number, opts: { voiceDb?: number; noiseDb?: number; top?: number; burstDb?: number; clip?: boolean } = {}): Float32Array {
  const n = Math.round(seconds * SR)
  const out = new Float32Array(n)
  const top = opts.top ?? 3800
  for (let i = 0; i < n; i++) {
    const t = i / SR
    let v = 0
    if (opts.voiceDb !== undefined) {
      const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t)
      let s = 0
      let h = 0
      for (let f = 140; f < top; f += 140) {
        s += Math.sin(2 * Math.PI * f * t) / (1 + f / 600)
        h++
      }
      v += (s / Math.sqrt(h / 2)) * env * db(opts.voiceDb) * 2.4
    }
    if (opts.noiseDb !== undefined) v += rand() * 3.46 * db(opts.noiseDb)
    out[i] = opts.clip ? Math.max(-1, Math.min(1, v * 8)) : v
  }
  return out
}

const rec = (quiet: Float32Array, speech: Float32Array, probe: Float32Array | null = null): Recording => ({ sampleRate: SR, quiet, speech, probe })

const ctx = (patch: Partial<DoctorContext> = {}): DoctorContext => ({
  micGainDb: 0,
  micAuto: false,
  echoCancellation: true,
  suppression: 'rnnoise',
  transmitMode: 'voice',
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

test('a healthy mic reports nothing', () => {
  assert.deepEqual(kinds(rec(signal(QUIET_SECONDS, { noiseDb: -66 }), signal(SPEECH_SECONDS, { voiceDb: -24, noiseDb: -66 }))), [])
})

test('digital silence is "muted by the system", and it hides every other finding', () => {
  const d = diagnose(ctx(), rec(new Float32Array(SR * 3), new Float32Array(SR * 5)))
  assert.deepEqual(d.issues.map((i) => i.kind), ['muted'])
  assert.equal(d.issues[0].fix?.patch.micId, 'mic-b') // one tap: another mic
  assert.equal(d.issues[0].fix?.rerun, true)
})

test('a track the browser reports as muted counts as muted', () => {
  assert.deepEqual(kinds(rec(signal(3, { noiseDb: -80 }), signal(5, { noiseDb: -80 })), ctx({ trackMuted: true })), ['muted'])
})

test('hiss only, nothing rising while speaking, is "no signal or wrong device"', () => {
  assert.deepEqual(kinds(rec(signal(3, { noiseDb: -62 }), signal(5, { noiseDb: -62 }))), ['no-signal'])
})

test('a loopback input is the wrong device even if it is loud', () => {
  const r = rec(signal(3, { noiseDb: -66 }), signal(5, { voiceDb: -24, noiseDb: -66 }))
  const d = diagnose(ctx({ trackLabel: 'Stereo Mix (Realtek)' }), r)
  assert.equal(d.issues[0].kind, 'no-signal')
  assert.match(d.issues[0].text, /records the computer/)
})

test('too quiet: a faint voice, and the fix raises the mic volume', () => {
  const d = diagnose(ctx(), rec(signal(3, { noiseDb: -84 }), signal(5, { voiceDb: -50, noiseDb: -84 })))
  assert.deepEqual(d.issues.map((i) => i.kind), ['quiet'])
  assert.equal(d.issues[0].fix?.patch.micAuto, true)
  assert.ok((d.issues[0].fix?.patch.micGainDb ?? 0) >= 20)
})

test('already at full boost and still quiet has no fix, only advice', () => {
  const d = diagnose(ctx({ micAuto: true, micGainDb: 24 }), rec(signal(3, { noiseDb: -90 }), signal(5, { voiceDb: -56, noiseDb: -90 })))
  assert.equal(d.issues[0].kind, 'quiet')
  assert.equal(d.issues[0].fix, null)
})

test('clipping: samples at the rail, the fix lowers the volume', () => {
  const d = diagnose(ctx({ micGainDb: 9 }), rec(signal(3, { noiseDb: -66 }), signal(5, { voiceDb: -10, noiseDb: -66, clip: true })))
  assert.ok(d.issues.some((i) => i.kind === 'clipping'))
  const fix = d.issues.find((i) => i.kind === 'clipping')!.fix
  assert.equal(fix?.patch.micGainDb, 3)
  assert.equal(fix?.patch.micAuto, false)
})

test('constant background noise (a fan) asks for a stronger noise filter', () => {
  const d = diagnose(ctx({ suppression: 'off' }), rec(signal(3, { noiseDb: -40 }), signal(5, { voiceDb: -24, noiseDb: -40 })))
  assert.ok(d.issues.some((i) => i.kind === 'noise'))
  assert.equal(d.issues.find((i) => i.kind === 'noise')!.fix?.patch.suppression, 'rnnoise')
  assert.equal(diagnose(ctx({ suppression: 'gtcrn' }), rec(signal(3, { noiseDb: -40 }), signal(5, { voiceDb: -24, noiseDb: -40 }))).issues.find((i) => i.kind === 'noise')?.fix, null)
})

/** Loud room: voices around, so the floor jumps around instead of staying put. */
function chatter(seconds: number): Float32Array {
  const out = signal(seconds, { voiceDb: -34, noiseDb: -58, top: 3000 })
  // a second, offset "voice" that stops and starts
  const n = out.length
  for (let i = 0; i < n; i++) if (Math.floor(i / (SR * 0.6)) % 3 === 0) out[i] *= 0.12
  return out
}

test('a loud room is not constant noise: the gate is the fix', () => {
  const d = diagnose(ctx(), rec(chatter(3), signal(5, { voiceDb: -18, noiseDb: -58 })))
  const loud = d.issues.find((i) => i.kind === 'loud-room')
  assert.ok(loud, JSON.stringify(d.issues.map((i) => i.kind)))
  assert.equal(d.issues.some((i) => i.kind === 'noise'), false)
})

test('a loud room with push to talk already chosen is not a problem', () => {
  const d = diagnose(ctx({ transmitMode: 'ptt' }), rec(chatter(3), signal(5, { voiceDb: -18, noiseDb: -58 })))
  assert.equal(d.issues.some((i) => i.kind === 'loud-room'), false)
})

test('headset in call mode: narrow audio plus a headset name', () => {
  const narrow = signal(5, { voiceDb: -24, noiseDb: -70, top: 3600 })
  const wide = signal(5, { voiceDb: -24, noiseDb: -70, top: 7600 })
  const headset = ctx({ trackLabel: 'Headset (AirPods Pro Hands-Free)', devices: ctx().devices })
  assert.ok(diagnose(headset, rec(signal(3, { noiseDb: -70 }), narrow)).issues.some((i) => i.kind === 'bluetooth'))
  assert.equal(diagnose(headset, rec(signal(3, { noiseDb: -70 }), wide)).issues.some((i) => i.kind === 'bluetooth'), false)
  // A narrow USB mic is not a headset: no false alarm.
  assert.equal(diagnose(ctx(), rec(signal(3, { noiseDb: -70 }), narrow)).issues.some((i) => i.kind === 'bluetooth'), false)
})

/** The mic hears the probe tones `lagMs` late, `levelDb` loud, over the room's hiss. */
function probeRecording(levelDb: number | null, lagMs = 120): Float32Array {
  const out = signal(PROBE_SECONDS, { noiseDb: -66 })
  if (levelDb === null) return out
  for (const [a, b] of PROBE_PULSES) {
    for (let i = Math.round((a + lagMs / 1000) * SR); i < Math.round((b + lagMs / 1000) * SR) && i < out.length; i++) {
      out[i] += Math.sin((2 * Math.PI * 1000 * i) / SR) * db(levelDb)
    }
  }
  return out
}

test('echo: the probe tones show up in the mic', () => {
  const quiet = signal(3, { noiseDb: -66 })
  const speech = signal(5, { voiceDb: -24, noiseDb: -66 })
  const heard = diagnose(ctx({ echoCancellation: false }), rec(quiet, speech, probeRecording(-30)))
  assert.ok(heard.issues.some((i) => i.kind === 'echo'))
  assert.equal(heard.issues.find((i) => i.kind === 'echo')!.fix?.patch.echoCancellation, true)
  assert.equal(diagnose(ctx(), rec(quiet, speech, probeRecording(-30))).issues.find((i) => i.kind === 'echo')!.fix, null) // headphones
  assert.equal(diagnose(ctx(), rec(quiet, speech, probeRecording(null))).issues.some((i) => i.kind === 'echo'), false)
})

test('the gate sits above the room and below the voice, and push to talk is advised when they overlap', () => {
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
  const fan = diagnose(ctx({ suppression: 'off' }), rec(signal(3, { noiseDb: -40 }), signal(5, { voiceDb: -24, noiseDb: -40 }))).issues
  const loud = diagnose(ctx({ micGainDb: 9 }), rec(signal(3, { noiseDb: -66 }), signal(5, { voiceDb: -10, noiseDb: -66, clip: true }))).issues
  const all = combineFixes([...loud, ...fan])
  assert.ok(all)
  assert.equal(all.patch.suppression, 'rnnoise')
  assert.equal(all.patch.micGainDb, 3)
  assert.equal(combineFixes([]), null)
})

test('changes read as short lines', () => {
  const before = { micId: 'a', micGainDb: 0, micAuto: false, suppression: 'off', echoCancellation: false, transmitMode: 'voice', threshold: -50 } as const
  const after = { ...before, micId: 'b', micGainDb: 12, micAuto: true, suppression: 'rnnoise', threshold: -44 } as const
  assert.deepEqual(describeChanges(before, after, [{ id: 'b', label: 'Built-in' }]), ['Mic: Built-in', 'Auto level on', 'Mic volume +12 dB', 'Noise: AI filter', 'Gate −44 dB'])
  assert.deepEqual(describeChanges(before, before), [])
})
