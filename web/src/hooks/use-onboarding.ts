import { createStore, useStore } from '@/lib/store'

const KEY = 'callout.clubcheck.v1'
/** Set by the old setup wizard: anyone who finished it has already been offered the check. */
const OLD_KEY = 'callout.onboarded.v1'

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1' || localStorage.getItem(OLD_KEY) === '1'
  } catch {
    return false
  }
}

const store = createStore({ done: read() })

/** True once the Club check card was used or dismissed on this device. */
export function useClubCheckDone(): boolean {
  return useStore(store, (s) => s.done)
}

export function setClubCheckDone() {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    // private mode: the card shows again next visit
  }
  store.patch({ done: true })
}
