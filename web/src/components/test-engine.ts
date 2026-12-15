import { measure, type LevelStats, type MeasureOptions } from '@/lib/calibrate'
import { AudioEngine, type MicConfig } from '@/lib/audio'
import { getEngine, levelStore, sessionStore } from '@/lib/session'
import { settingsStore } from '@/lib/settings'

/** Mic settings as the session would apply them, for a throwaway engine. */
function micConfig(): MicConfig {
  const s = settingsStore.get()
  return {
    deviceId: s.micId,
    rnnoise: s.suppression === 'rnnoise' || s.suppression === 'gtcrn',
    suppression: s.suppression,
    echoCancellation: s.echoCancellation,
  }
}

/**
 * The engine behind the Club check and the mic test.
 *
 * Outside a space it is a throwaway engine on the user's current mic settings. It must be created inside a click.
 * Inside a space, a second engine would unregister the live call's cue context and latency provider when it
 * closes, so we only borrow the session's own engine.
 */
export interface EngineLease {
  engine: AudioEngine
  /** Closes a throwaway engine; does nothing for a borrowed one. */
  release: () => void
}

const sessionEngine = (): AudioEngine | null => getEngine()

export class InSpaceError extends Error {}

export async function acquireEngine(onLevel?: (db: number) => void): Promise<EngineLease> {
  if (sessionStore.get().phase !== 'lobby') {
    const live = sessionEngine()
    if (!live) throw new InSpaceError('A space is using the microphone.')
    return { engine: live, release: () => undefined }
  }
  const s = settingsStore.get()
  const engine = new AudioEngine()
  if (onLevel) engine.onGate = (r) => onLevel(r.level)
  try {
    // Open gate: calibration and the mic test must hear everything the chain produces.
    await engine.start(micConfig(), s.threshold, false)
    engine.setHighpass(s.highpass)
  } catch (err) {
    engine.close()
    throw err
  }
  return { engine, release: () => engine.close() }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return -120
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]
}

/** Same statistics as `measure`, taken from the live call's meter when no engine is reachable. */
function measureLive(ms: number, opts: MeasureOptions): Promise<LevelStats> {
  return new Promise((resolve) => {
    const levels: number[] = []
    const take = () => {
      const db = levelStore.get().level
      levels.push(db)
      opts.onLevel?.(db)
    }
    const timer = window.setInterval(take, 25)
    window.setTimeout(() => {
      window.clearInterval(timer)
      let used = levels
      if (opts.above !== undefined) {
        const active = levels.filter((l) => l >= opts.above!)
        if (active.length >= 3) used = active
      }
      const sorted = [...used].sort((a, b) => a - b)
      resolve({ p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max: sorted[sorted.length - 1] ?? -120 })
    }, ms)
  })
}

/** Measures levels through the engine when there is one, otherwise from the live call's level store. */
export function measureLevels(lease: EngineLease | null, ms: number, opts: MeasureOptions): Promise<LevelStats> {
  return lease ? measure(lease.engine, ms, opts) : measureLive(ms, opts)
}
