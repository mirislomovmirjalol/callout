import { createStore, useStore } from '@/lib/store'

const KEY = 'callout.onboarded.v1'

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

const store = createStore({ done: read() })

/** True once this device has been through the three-step setup (or skipped it). */
export function useOnboarded(): boolean {
  return useStore(store, (s) => s.done)
}

export function setOnboarded(done: boolean) {
  try {
    if (done) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // private mode: the setup then shows again next visit
  }
  store.patch({ done })
}

const INTRO_KEY = 'callout.intro.v1'

function readIntro(): boolean {
  try {
    return localStorage.getItem(INTRO_KEY) === '1'
  } catch {
    return false
  }
}

const intro = createStore({ seen: readIntro() })

/** True once the first-visit intro was finished or skipped. */
export function useIntroSeen(): boolean {
  return useStore(intro, (s) => s.seen)
}

export function setIntroSeen() {
  try {
    localStorage.setItem(INTRO_KEY, '1')
  } catch {
    // private mode: the intro shows again next visit
  }
  intro.patch({ seen: true })
}
