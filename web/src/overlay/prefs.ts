import { createStore } from '@/lib/store'

export type OverlayTheme = 'stealth' | 'app'
export type OverlayDensity = 'auto' | 'strip' | 'list'

export interface OverlayPrefs {
  /** `stealth`: always dark and low-contrast for use over a game. `app`: follow the app's light or dark theme. */
  theme: OverlayTheme
  density: OverlayDensity
}

const PREFS_KEY = 'callout.overlay.prefs.v1'
const TIP_KEY = 'callout.overlay.tip.v1'

function load(): OverlayPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<OverlayPrefs> | null
    return {
      theme: raw?.theme === 'app' ? 'app' : 'stealth',
      density: raw?.density === 'strip' || raw?.density === 'list' ? raw.density : 'auto',
    }
  } catch {
    return { theme: 'stealth', density: 'auto' }
  }
}

export const overlayPrefs = createStore<OverlayPrefs>(load())

export function updateOverlayPrefs(partial: Partial<OverlayPrefs>) {
  overlayPrefs.patch(partial)
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(overlayPrefs.get()))
  } catch {
    // Storage can be blocked; the choice then only lasts for this session.
  }
}

export function tipSeen(): boolean {
  try {
    return localStorage.getItem(TIP_KEY) === '1'
  } catch {
    return true
  }
}

export function markTipSeen() {
  try {
    localStorage.setItem(TIP_KEY, '1')
  } catch {
    // ignore
  }
}

export function resetTip() {
  try {
    localStorage.removeItem(TIP_KEY)
  } catch {
    // ignore
  }
}
