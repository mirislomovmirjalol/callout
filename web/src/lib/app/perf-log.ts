// ?perf=1 (lib/app/debug.ts): slow taps and key presses (Event Timing, the way INP is measured) and, on Chrome, Long
// Animation Frames with the script behind each, in the console as "[perf] ...". Loaded only with the flag.
// Earlier entries are not lost: the browser keeps a buffer of them for an observer that starts late.
import { frameSummary, inpOf, interactions, type EventLike, type FrameLike, type FrameSummary, type Interaction } from './perf-core'

/** A tap this slow is logged; from 200 ms it is a warning (INP's "good" ends at 200 ms). */
const SLOW_MS = 100
const WARN_MS = 200
/** Frames are only reported from 50 ms; these are logged. */
const FRAME_MS = 100
const KEEP = 50

export interface PerfReport {
  /** The INP so far: the slowest tap, or one in fifty from the top. Only taps over 40 ms are counted. */
  inp: number | null
  slow: Interaction[]
  frames: FrameSummary[]
}

const worst = new Map<number, number>()
const logged = new Map<number, number>()
const slow: Interaction[] = []
const frames: FrameSummary[] = []
let started = false

function keep<T>(list: T[], item: T) {
  list.push(item)
  if (list.length > KEEP) list.shift()
}

export function startPerfLog() {
  if (started || typeof PerformanceObserver === 'undefined') return
  started = true
  const types = PerformanceObserver.supportedEntryTypes ?? []
  if (types.includes('event')) {
    new PerformanceObserver((list) => {
      for (const i of interactions(list.getEntries() as unknown as EventLike[])) {
        worst.set(i.id, Math.max(worst.get(i.id) ?? 0, i.duration))
        // One line per interaction, even when its events come in two batches.
        if (i.duration < SLOW_MS || (logged.get(i.id) ?? 0) >= i.duration) continue
        logged.set(i.id, i.duration)
        keep(slow, i)
        const line = `[perf] slow ${i.name} ${i.duration} ms on ${i.target} (waited ${i.input}, ran ${i.work}, painted ${i.paint})`
        if (i.duration >= WARN_MS) console.warn(line)
        else console.info(line)
      }
    }).observe({ type: 'event', buffered: true, durationThreshold: 40 } as PerformanceObserverInit)
  }
  if (types.includes('long-animation-frame')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const f = frameSummary(entry as unknown as FrameLike)
        if (f.duration < FRAME_MS) continue
        keep(frames, f)
        console.info(`[perf] long frame ${f.duration} ms, blocking ${f.blocking} ms${f.top ? `: ${f.top}` : ''}`)
      }
    }).observe({ type: 'long-animation-frame', buffered: true })
  }
  console.info(`[perf] on: ${['event', 'long-animation-frame'].filter((t) => types.includes(t)).join(' and ') || 'nothing this browser can measure'}`)
}

export const perfReport = (): PerfReport => ({ inp: inpOf([...worst.values()]), slow: slow.slice(), frames: frames.slice() })
