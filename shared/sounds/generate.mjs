// Writes the soundboard clips next to this file: node shared/sounds/generate.mjs
// Every clip is synthesised from scratch with a seeded noise source, so the output is the same on every run.
// Format: 48 kHz, mono, 16-bit. Clips are scaled to the same loudness (about -18 dBFS RMS where the peak ceiling allows) and never peak above -6 dBFS.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RATE = 48000
const TAU = Math.PI * 2
const PEAK = 10 ** (-6 / 20)
const TARGET_RMS = 10 ** (-18 / 20)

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

const buffer = (seconds) => new Float64Array(Math.round(seconds * RATE))
const saw = (phase) => 2 * (phase - Math.floor(phase + 0.5))
const square = (phase) => (phase - Math.floor(phase) < 0.5 ? 1 : -1)

/** Attack-decay envelope: linear rise, exponential fall. */
function env(t, attack, decay) {
  return t < attack ? t / attack : Math.exp(-(t - attack) / decay)
}

/** One-pole low-pass, applied in place. */
function lowpass(x, hz) {
  const a = 1 - Math.exp((-TAU * hz) / RATE)
  let y = 0
  for (let i = 0; i < x.length; i++) x[i] = y += a * (x[i] - y)
}

/** One-pole high-pass, applied in place. */
function highpass(x, hz) {
  const a = Math.exp((-TAU * hz) / RATE)
  let prevIn = 0
  let prevOut = 0
  for (let i = 0; i < x.length; i++) {
    const out = a * (prevOut + x[i] - prevIn)
    prevIn = x[i]
    prevOut = out
    x[i] = out
  }
}

/** Adds `fn(t)` for the part of the clip from `start` to `start + length`. */
function add(out, start, length, fn) {
  const first = Math.round(start * RATE)
  const count = Math.round(length * RATE)
  for (let i = 0; i < count && first + i < out.length; i++) out[first + i] += fn(i / RATE)
}

// ---- clips ---------------------------------------------------------------------------------

function airhorn() {
  const out = buffer(1.5)
  const blast = (start, length, root) => {
    const tmp = buffer(length)
    const phases = [0, 0, 0, 0]
    const ratios = [1, 1.26, 1.5, 2.002]
    for (let i = 0; i < tmp.length; i++) {
      const t = i / RATE
      const bend = 1 + 0.07 * Math.exp(-t * 22)
      let v = 0
      ratios.forEach((r, k) => {
        phases[k] += (root * r * bend) / RATE
        v += (k % 2 ? square(phases[k]) : saw(phases[k])) / ratios.length
      })
      const gate = Math.min(1, t / 0.012) * Math.min(1, (length - t) / 0.06)
      tmp[i] = v * gate
    }
    lowpass(tmp, 2600)
    for (let i = 0; i < tmp.length; i++) out[Math.round(start * RATE) + i] += tmp[i]
  }
  blast(0, 0.62, 392)
  blast(0.72, 0.7, 392)
  return out
}

function rimshot() {
  const out = buffer(1.1)
  const rand = rng(11)
  const drum = (start, from, to, level) =>
    add(out, start, 0.3, (t) => {
      const f = to + (from - to) * Math.exp(-t * 28)
      return level * (Math.sin(TAU * f * t) * env(t, 0.002, 0.07) + (rand() * 2 - 1) * 0.25 * env(t, 0.001, 0.02))
    })
  drum(0.0, 260, 150, 1)
  drum(0.17, 200, 110, 1)
  const crash = buffer(0.8)
  for (let i = 0; i < crash.length; i++) crash[i] = (rand() * 2 - 1) * env(i / RATE, 0.002, 0.16)
  highpass(crash, 5000)
  for (let i = 0; i < crash.length; i++) out[Math.round(0.36 * RATE) + i] += crash[i] * 0.9
  return out
}

function sadTrombone() {
  const out = buffer(1.9)
  const note = (start, length, hz, slide, vibrato) => {
    const tmp = buffer(length)
    let phase = 0
    for (let i = 0; i < tmp.length; i++) {
      const t = i / RATE
      const f = hz * (1 - slide * (t / length)) * (1 + vibrato * Math.sin(TAU * 5.5 * t) * Math.min(1, t / 0.4))
      phase += f / RATE
      // The "wah": a mute opening and closing over the note, done with a moving low-pass mix.
      const open = 0.35 + 0.65 * Math.sin((Math.PI * Math.min(t, 0.32)) / 0.32)
      tmp[i] = saw(phase) * (0.4 + 0.6 * open) * Math.min(1, t / 0.03) * Math.min(1, (length - t) / 0.05)
    }
    lowpass(tmp, 900)
    for (let i = 0; i < tmp.length; i++) out[Math.round(start * RATE) + i] += tmp[i]
  }
  note(0.0, 0.34, 233.1, 0, 0)
  note(0.38, 0.34, 220, 0, 0)
  note(0.76, 0.34, 207.7, 0, 0)
  note(1.14, 0.74, 196, 0.12, 0.03)
  return out
}

function ding() {
  const out = buffer(1.4)
  const partials = [
    [1, 1, 0.9],
    [2.76, 0.45, 0.45],
    [5.4, 0.22, 0.22],
  ]
  add(out, 0, 1.4, (t) => {
    let v = 0
    for (const [ratio, level, decay] of partials) v += level * Math.sin(TAU * 1318.5 * ratio * t) * env(t, 0.002, decay / 2.2)
    return v
  })
  return out
}

function buzzer() {
  const out = buffer(0.85)
  let a = 0
  let b = 0
  add(out, 0, 0.85, (t) => {
    a += 118 / RATE
    b += 124 / RATE
    return (square(a) * 0.6 + saw(b) * 0.5) * Math.min(1, t / 0.008) * Math.min(1, (0.85 - t) / 0.03)
  })
  lowpass(out, 3200)
  return out
}

function crickets() {
  const out = buffer(1.8)
  const rand = rng(7)
  const chirp = (start, hz) => {
    for (let burst = 0; burst < 3; burst++) {
      const t0 = start + burst * 0.2
      add(out, t0, 0.14, (t) => {
        // Three pulses of a 4 kHz tone: the "tri-tri-tri" of one cricket.
        const pulse = Math.max(0, Math.sin(TAU * 21 * t))
        return Math.sin(TAU * hz * t) * pulse * pulse * Math.min(1, t / 0.01) * Math.min(1, (0.14 - t) / 0.02)
      })
    }
  }
  chirp(0.05, 4300)
  chirp(0.33, 4650)
  chirp(0.95, 4300)
  chirp(1.18, 4650)
  for (let i = 0; i < out.length; i++) out[i] += (rand() * 2 - 1) * 0.004
  return out
}

function fanfare() {
  const out = buffer(1.75)
  const note = (start, length, hz) => {
    const tmp = buffer(length)
    let phase = 0
    for (let i = 0; i < tmp.length; i++) {
      const t = i / RATE
      phase += (hz * (1 + 0.004 * Math.sin(TAU * 6 * t))) / RATE
      const swell = Math.min(1, t / 0.025) * Math.min(1, (length - t) / 0.08)
      tmp[i] = (saw(phase) * 0.7 + square(phase * 2) * 0.2) * swell
    }
    lowpass(tmp, 3000)
    for (let i = 0; i < tmp.length; i++) out[Math.round(start * RATE) + i] += tmp[i]
  }
  note(0.0, 0.16, 523.3)
  note(0.2, 0.16, 523.3)
  note(0.4, 0.16, 523.3)
  note(0.6, 0.3, 523.3)
  note(0.95, 0.28, 415.3)
  note(1.25, 0.28, 466.2)
  note(1.55, 0.2, 523.3)
  return out
}

function boing() {
  const out = buffer(1.0)
  let phase = 0
  add(out, 0, 1.0, (t) => {
    const wobble = Math.sin(TAU * 8 * t) * Math.exp(-t * 3.2)
    const f = 150 + 520 * Math.exp(-t * 3.4) * (0.55 + 0.45 * wobble) + 120 * wobble
    phase += f / RATE
    return (Math.sin(TAU * phase) + 0.35 * Math.sin(TAU * phase * 2)) * env(t, 0.004, 0.3) * Math.min(1, (1.0 - t) / 0.05)
  })
  return out
}

// ---- output --------------------------------------------------------------------------------

const maxAbs = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length)

/** Equal loudness over the audible part, then never above the peak ceiling. Peaky clips stop at the ceiling. */
function finish(x) {
  const floor = 0.01 * maxAbs(x)
  const gain = TARGET_RMS / rms(x.filter((v) => Math.abs(v) > floor))
  const y = x.map((v) => v * gain)
  const scale = Math.min(1, PEAK / maxAbs(y))
  return y.map((v) => v * scale)
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((v, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), i * 2))
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

const clips = { airhorn, rimshot, 'sad-trombone': sadTrombone, ding, buzzer, crickets, fanfare, boing }
const dir = path.dirname(fileURLToPath(import.meta.url))
for (const [id, make] of Object.entries(clips)) {
  const samples = finish(make())
  writeFileSync(path.join(dir, `${id}.wav`), wav(samples))
  const peakDb = 20 * Math.log10(maxAbs(samples))
  console.log(`${id}.wav  ${(samples.length / RATE).toFixed(2)} s  peak ${peakDb.toFixed(1)} dBFS  rms ${(20 * Math.log10(rms(samples))).toFixed(1)} dBFS`)
}
