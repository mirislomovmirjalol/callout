/**
 * Club-mode calibration. The gate has to separate YOUR close-talk voice from neighbours who shout at almost
 * the same level, so we measure two things with the real chain (suppressor, headset focus, voice-band
 * detector) and put the threshold where it separates them best.
 *
 * Levels are the gate's own detector values (dBFS), so what is measured here is exactly what the gate compares.
 * Measure again after changing noise suppression, the headset-focus filter or the microphone.
 */
import { AUTO_LEVEL_TARGET_DB, clampMicGainDb, type AudioEngine } from './audio'

export interface LevelStats {
  p50: number
  p95: number
  max: number
}

export interface MeasureOptions {
  /** Ignore reports quieter than this (dBFS): used to take the level of the speech only, not of the pauses. */
  above?: number
  /** Called with the latest level while measuring (for a live meter). */
  onLevel?: (db: number) => void
  signal?: AbortSignal
}

const MEASURE_REPORT_MS = 20

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return -120
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))
  return sorted[i]
}

/** Collect the processed level for `ms` and return its p50 / p95 / max in dBFS. */
export async function measure(engine: AudioEngine, ms: number, opts: MeasureOptions = {}): Promise<LevelStats> {
  const levels: number[] = []
  const unsubscribe = engine.addGateListener((report) => {
    levels.push(report.level)
    opts.onLevel?.(report.level)
  })
  engine.setReportInterval(MEASURE_REPORT_MS)
  try {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, ms)
      opts.signal?.addEventListener(
        'abort',
        () => {
          window.clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
    })
  } finally {
    unsubscribe()
    engine.setReportInterval(50)
  }
  let used = levels
  if (opts.above !== undefined) {
    const active = levels.filter((l) => l >= opts.above!)
    if (active.length >= 3) used = active
  }
  const sorted = [...used].sort((a, b) => a - b)
  return { p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max: sorted.length ? sorted[sorted.length - 1] : -120 }
}

export interface ThresholdSuggestion {
  /** Open threshold in dB (the gate closes 4 dB lower). */
  threshold: number
  /** Separation between your voice and the ambient level: voice p50 minus silence p95. */
  marginDb: number
  /** False when the margin is under 6 dB: voice activation cannot be trusted here, recommend push-to-talk. */
  ok: boolean
}

export const MIN_MARGIN_DB = 6

/**
 * Threshold about 40% of the way from the silence p95 to the voice p50 (a low-leaning point so quiet first
 * syllables still open the gate), but never less than 6 dB above the silence p95.
 *
 * `neighbors` is optional: if you also measured neighbours talking loudly while you stayed quiet, the threshold
 * is lifted to 3 dB above their p95 as long as that stays at least 3 dB under your own voice; `ok` then also
 * requires you to be 6 dB above them.
 */
export function suggestThreshold(
  silence: { p95: number },
  voice: { p50: number },
  neighbors?: { p95: number },
): ThresholdSuggestion {
  const margin = voice.p50 - silence.p95
  let threshold = silence.p95 + Math.max(MIN_MARGIN_DB, 0.4 * margin)
  let ok = margin >= MIN_MARGIN_DB
  if (neighbors) {
    const lifted = Math.min(neighbors.p95 + 3, voice.p50 - 3)
    threshold = Math.max(threshold, lifted)
    ok = ok && voice.p50 - neighbors.p95 >= MIN_MARGIN_DB
  }
  // Not separable: do not push the threshold above the voice itself, it would never open.
  if (!ok) threshold = Math.min(threshold, voice.p50 - 1)
  return { threshold: Math.round(threshold * 10) / 10, marginDb: Math.round(margin * 10) / 10, ok }
}

/**
 * Mic volume that would put the measured voice at the auto-level target (-18 dBFS). The measured level is the
 * gate's detector value (a voice-band peak envelope), a little above the RMS that auto level uses, so this errs
 * slightly low; auto level refines it from the first seconds of speech. Never attenuates, never above +24 dB.
 */
export function suggestMicGainDb(voice: { p50: number }): number {
  return Math.round(clampMicGainDb(AUTO_LEVEL_TARGET_DB - voice.p50) * 2) / 2
}

export interface ClubCheckResult extends ThresholdSuggestion {
  silence: LevelStats
  voice: LevelStats
  neighbors?: LevelStats
}

export type ClubCheckPhase = 'quiet' | 'speak' | 'neighbors'

/**
 * Whole wizard in one call: "stay quiet for 3 s ... now say a callout". Pass `neighborsMs` to add a third
 * phase where the neighbours get loud. `onPhase` fires when each phase starts so the UI can prompt.
 */
export async function runClubCheck(
  engine: AudioEngine,
  opts: {
    quietMs?: number
    speakMs?: number
    neighborsMs?: number
    onPhase?: (phase: ClubCheckPhase) => void
    onLevel?: (db: number, phase: ClubCheckPhase) => void
    signal?: AbortSignal
  } = {},
): Promise<ClubCheckResult> {
  opts.onPhase?.('quiet')
  const silence = await measure(engine, opts.quietMs ?? 3000, {
    signal: opts.signal,
    onLevel: (db) => opts.onLevel?.(db, 'quiet'),
  })
  let neighbors: LevelStats | undefined
  if (opts.neighborsMs) {
    opts.onPhase?.('neighbors')
    neighbors = await measure(engine, opts.neighborsMs, {
      signal: opts.signal,
      onLevel: (db) => opts.onLevel?.(db, 'neighbors'),
    })
  }
  opts.onPhase?.('speak')
  const voice = await measure(engine, opts.speakMs ?? 4000, {
    // Only the speech: pauses between words would drag the median down to the noise floor.
    above: silence.p95 + 3,
    signal: opts.signal,
    onLevel: (db) => opts.onLevel?.(db, 'speak'),
  })
  return { ...suggestThreshold(silence, voice, neighbors), silence, voice, neighbors }
}
