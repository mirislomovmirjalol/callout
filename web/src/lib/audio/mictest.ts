/**
 * "Hear yourself": plays the live, processed mic back to you, so you hear what your friends hear.
 */
import type { AudioEngine } from './audio'

export interface MonitorOptions {
  /** 0..1, default 0.8 */
  volume?: number
  /** Called when the feedback guard stopped monitoring. */
  onFeedback?: () => void
}

/**
 * How late you hear yourself in "Hear yourself", in ms: the processing your friends get (suppression and gate
 * look-ahead) plus the audio output. The mic capture delay of the device is not measurable and not included.
 */
export function monitorDelayMs(engine: AudioEngine): number {
  const { suppressionMs, gateMs, outputMs } = engine.latencyBreakdown()
  return Math.round(suppressionMs + gateMs + outputMs)
}

/** The text to show next to the "Hear yourself" button. */
export function monitorWarning(delayMs?: number): string {
  const late = delayMs && delayMs > 0 ? `about ${delayMs} ms late` : 'a little late'
  return `Wear headphones: through speakers your mic will pick yourself up and howl. You will also hear yourself ${late}, which is normal.`
}

/** Transparent below -2 dBFS, then a smooth knee to 1.0: protects your ears without adding latency or colour. */
function limiterCurve(): Float32Array<ArrayBuffer> {
  const n = 4096
  const curve = new Float32Array(n)
  const knee = 0.8
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    const a = Math.abs(x)
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee))
    curve[i] = Math.sign(x) * y
  }
  return curve
}

/**
 * Plays the signal that is sent to your friends (after noise suppression, voice focus and the gate) to your
 * output, with no processing of its own: the engine's gate settings are what decide what you hear, so a closed
 * gate is silent here just as it is for them. A zero-latency limiter and a feedback guard (stops after ~1.2 s of
 * near-full-scale output, i.e. a speaker howl) protect your ears. Returns stop().
 */
export function startMonitor(engine: AudioEngine, opts: MonitorOptions = {}): () => void {
  const gate = engine.postGateNode
  if (!gate) return () => undefined
  const ctx = engine.ctx
  void ctx.resume().catch(() => undefined)
  const out = ctx.createGain()
  out.gain.value = Math.min(1, Math.max(0, opts.volume ?? 0.8))
  const limiter = ctx.createWaveShaper()
  limiter.curve = limiterCurve()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  gate.connect(out)
  out.connect(limiter)
  limiter.connect(ctx.destination)
  out.connect(analyser)

  let stopped = false
  const buf = new Float32Array(analyser.fftSize)
  let loudSince = 0
  const stop = () => {
    if (stopped) return
    stopped = true
    window.clearInterval(timer)
    try {
      gate.disconnect(out)
    } catch {
      /* already gone */
    }
    out.disconnect()
    limiter.disconnect()
    analyser.disconnect()
  }
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(buf)
    let peak = 0
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]))
    // Sustained near-full-scale output is a feedback howl, speech does not stay that loud for over a second.
    if (peak > 0.7) {
      loudSince ||= performance.now()
      if (performance.now() - loudSince > 1200) {
        stop()
        engine.onNotice('Stopped: that was feedback. Use headphones for "Hear yourself".')
        opts.onFeedback?.()
      }
    } else loudSince = 0
  }, 100)
  return stop
}
