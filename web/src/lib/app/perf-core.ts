// Slow taps and long frames, summed up for the console (lib/app/perf-log.ts, on with ?perf=1). No browser APIs here: the
// entries come in as plain shapes, so the tests can make them.

/** The parts of a PerformanceEventTiming entry used here. */
export interface EventLike {
  name: string
  interactionId?: number
  startTime: number
  duration: number
  processingStart: number
  processingEnd: number
  target?: TargetLike | null
}

export interface TargetLike {
  tagName?: string
  id?: string
  getAttribute?(name: string): string | null
  textContent?: string | null
}

/** One tap or key press: the longest of its events (a tap fires pointerdown, pointerup and click). */
export interface Interaction {
  id: number
  name: string
  /** From the input to the next paint, ms (what INP measures). */
  duration: number
  /** Waiting for the main thread before the handlers ran. */
  input: number
  /** The handlers themselves. */
  work: number
  /** From the handlers to the next frame on screen. */
  paint: number
  target: string
  at: number
}

const ms = (n: number) => Math.max(0, Math.round(n))

/** A short name for what was tapped: `button "Horn"`, `input#chat-input`. */
export function describeTarget(target: TargetLike | null | undefined): string {
  if (!target?.tagName) return '(gone)'
  const tag = target.tagName.toLowerCase()
  const label = target.getAttribute?.('aria-label') || target.textContent?.trim().replace(/\s+/g, ' ') || ''
  const id = target.id ? `#${target.id}` : ''
  return label ? `${tag}${id} "${label.length > 30 ? `${label.slice(0, 29)}…` : label}"` : `${tag}${id}`
}

/** Event Timing entries, one per interaction (entries without an interaction, like mouse moves, are left out). */
export function interactions(entries: readonly EventLike[]): Interaction[] {
  const by = new Map<number, Interaction>()
  for (const e of entries) {
    if (!e.interactionId) continue
    const seen = by.get(e.interactionId)
    if (seen && seen.duration >= e.duration) continue
    by.set(e.interactionId, {
      id: e.interactionId,
      name: e.name,
      duration: ms(e.duration),
      input: ms(e.processingStart - e.startTime),
      work: ms(e.processingEnd - e.processingStart),
      paint: ms(e.startTime + e.duration - e.processingEnd),
      target: describeTarget(e.target),
      at: ms(e.startTime),
    })
  }
  return [...by.values()]
}

/** INP the way browsers report it: the slowest interaction, or one in fifty from the top once there are 50 or more. */
export function inpOf(durations: readonly number[]): number | null {
  if (!durations.length) return null
  const sorted = [...durations].sort((a, b) => b - a)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length / 50))]
}

/** The parts of a PerformanceLongAnimationFrameTiming entry (Chrome 123+) used here. */
export interface FrameLike {
  startTime: number
  duration: number
  blockingDuration?: number
  scripts?: ReadonlyArray<{ duration: number; invoker?: string; sourceURL?: string; sourceFunctionName?: string }>
}

export interface FrameSummary {
  at: number
  duration: number
  blocking: number
  /** The longest script in the frame: what ran it, and where it lives. */
  top: string
}

export function frameSummary(f: FrameLike): FrameSummary {
  const top = [...(f.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0]
  let where = ''
  if (top) {
    const file = (top.sourceURL ?? '').split('/').pop() ?? ''
    where = [top.invoker, top.sourceFunctionName && `${top.sourceFunctionName}()`, file].filter(Boolean).join(' ')
    where = `${where} ${ms(top.duration)} ms`.trim()
  }
  return { at: ms(f.startTime), duration: ms(f.duration), blocking: ms(f.blockingDuration ?? 0), top: where }
}
