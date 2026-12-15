/**
 * Synthesized UI cues (no audio files). Soft sine/triangle blips of 80-180 ms with distinct pitches.
 * They play through the AudioEngine's AudioContext (registered via setCueContext) so they keep working in a
 * background tab and follow the chosen output device. Before an engine exists (or after it closed) a private
 * context is created lazily.
 */

export type CueKind =
  | 'join'
  | 'leave'
  | 'move'
  | 'mute'
  | 'unmute'
  | 'deafen'
  | 'undeafen'
  | 'ptt-on'
  | 'ptt-off'
  | 'disconnect'
  | 'chat'

interface Note {
  /** start offset in seconds */
  at: number
  /** Hz (start) */
  from: number
  /** Hz (end, glide); defaults to `from` */
  to?: number
  dur: number
  type?: OscillatorType
  gain?: number
}

const CUES: Record<CueKind, Note[]> = {
  // rising fifth
  join: [
    { at: 0, from: 659.3, dur: 0.07 },
    { at: 0.07, from: 987.8, dur: 0.11 },
  ],
  // falling fifth
  leave: [
    { at: 0, from: 784, dur: 0.07 },
    { at: 0.07, from: 523.3, dur: 0.11 },
  ],
  // one quick upward blip
  move: [{ at: 0, from: 440, to: 740, dur: 0.12, type: 'triangle' }],
  mute: [{ at: 0, from: 520, to: 330, dur: 0.1, type: 'triangle' }],
  unmute: [{ at: 0, from: 330, to: 520, dur: 0.1, type: 'triangle' }],
  // lower and longer than mute: two steps down / up
  deafen: [
    { at: 0, from: 392, dur: 0.07, type: 'triangle' },
    { at: 0.07, from: 261.6, dur: 0.1, type: 'triangle' },
  ],
  undeafen: [
    { at: 0, from: 261.6, dur: 0.07, type: 'triangle' },
    { at: 0.07, from: 392, dur: 0.1, type: 'triangle' },
  ],
  // tiny, high, dry
  'ptt-on': [{ at: 0, from: 1175, dur: 0.045, gain: 0.7 }],
  'ptt-off': [{ at: 0, from: 880, dur: 0.05, gain: 0.55 }],
  // one soft, high tick: quieter than a join so chat never startles
  chat: [{ at: 0, from: 1046.5, dur: 0.06, gain: 0.5 }],
  // three falling notes, minor feel
  disconnect: [
    { at: 0, from: 466.2, dur: 0.06 },
    { at: 0.06, from: 370, dur: 0.06 },
    { at: 0.12, from: 277.2, dur: 0.14 },
  ],
}

let shared: AudioContext | null = null
let own: AudioContext | null = null

/** Called by AudioEngine. Pass `null` plus the closing context to unregister it. */
export function setCueContext(ctx: AudioContext | null, closing?: AudioContext): void {
  if (ctx === null && closing && shared !== closing) return
  shared = ctx
}

/** The context cues play through (the engine's, so they follow the chosen output device). Also used by the voice assistant. */
export function cueContext(): AudioContext | null {
  if (shared && shared.state !== 'closed') return shared
  if (typeof AudioContext === 'undefined') return null
  if (!own || own.state === 'closed') {
    try {
      own = new AudioContext({ latencyHint: 'interactive' })
    } catch {
      return null
    }
  }
  return own
}

/** Fire and forget. Never throws. `volume` is 0..1 (0.5 is a comfortable default). */
export function playCue(kind: CueKind, volume = 0.5): void {
  const v = Math.min(1, Math.max(0, volume))
  if (v === 0) return
  const ctx = cueContext()
  const notes = CUES[kind]
  if (!ctx || !notes) return
  if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
  try {
    const t0 = ctx.currentTime + 0.01
    // Gentle low-pass keeps the blips soft; master level stays well below speech.
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 3800
    const master = ctx.createGain()
    master.gain.value = 0.32 * v * v + 0.02 * v
    lp.connect(master)
    master.connect(ctx.destination)
    let end = 0
    for (const n of notes) {
      const osc = ctx.createOscillator()
      osc.type = n.type ?? 'sine'
      const start = t0 + n.at
      osc.frequency.setValueAtTime(n.from, start)
      if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, start + n.dur)
      const env = ctx.createGain()
      const peak = n.gain ?? 1
      env.gain.setValueAtTime(0.0001, start)
      env.gain.exponentialRampToValueAtTime(peak, start + 0.008)
      env.gain.exponentialRampToValueAtTime(0.0001, start + n.dur + 0.02)
      osc.connect(env)
      env.connect(lp)
      osc.start(start)
      osc.stop(start + n.dur + 0.04)
      end = Math.max(end, n.at + n.dur + 0.04)
    }
    window.setTimeout(() => {
      lp.disconnect()
      master.disconnect()
    }, (end + 0.1) * 1000)
  } catch {
    /* a cue must never break the call */
  }
}
