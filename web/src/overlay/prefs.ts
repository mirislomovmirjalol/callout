import { createStore } from '@/lib/app/store'

const KEY = 'callout.overlay.prefs.v2'

interface OverlayPrefs {
  /** List everyone in the channel, not only the people who are talking. */
  showAll: boolean
}

function load(): OverlayPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<OverlayPrefs> | null
    return { showAll: raw?.showAll === true }
  } catch {
    return { showAll: false }
  }
}

export const overlayPrefs = createStore<OverlayPrefs>(load())

export function setOverlayShowAll(showAll: boolean) {
  overlayPrefs.patch({ showAll })
  try {
    localStorage.setItem(KEY, JSON.stringify(overlayPrefs.get()))
  } catch {
    // Storage can be blocked; the choice then only lasts for this session.
  }
}
