// When a page takes a new build (lib/app/updates.ts, public/sw.js). No browser APIs, shared by the app and the tests.

export type Phase = 'lobby' | 'joining' | 'room'
export type RecorderState = 'off' | 'asking' | 'on' | 'error'

/** A reload now would cut something off: a call (or joining one, or the phone deck's own room), or a recording. */
export const isBusy = (phase: Phase, recorder: RecorderState) => phase !== 'lobby' || recorder === 'on' || recorder === 'asking'

export interface UpdateView {
  /** The page is out of sight (another app or tab in front). */
  hidden: boolean
  busy: boolean
  /** A new build is installed and waiting to take over. */
  waiting: boolean
  /** A newer build already took over while this page kept running its own. */
  stale: boolean
}

/** What to do now: nothing, let the waiting build take over (the page reloads once it has), or just reload. */
export function nextStep(v: UpdateView): 'none' | 'activate' | 'reload' {
  if (v.busy || !v.hidden) return 'none'
  if (v.waiting) return 'activate'
  if (v.stale) return 'reload'
  return 'none'
}

/** At most one update reload per this long, so a page can never reload in a loop. */
export const RELOAD_GAP_MS = 10 * 60_000
export const reloadAllowed = (last: number | null, now: number) => last === null || !(now - last < RELOAD_GAP_MS && now >= last)

/** How often a long-lived page (a Home Screen app that only ever resumes) asks for a new build. */
export const CHECK_EVERY_MS = 30 * 60_000
