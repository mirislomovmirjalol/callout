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

const store = createStore({ done: read(), placeHere: false })

/** True once the "Loud room?" nudge was used or dismissed on this device, or a sound place already exists for where you are. */
export function useClubCheckDone(): boolean {
  return useStore(store, (s) => s.done || s.placeHere)
}

export function setClubCheckDone() {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    // private mode: the card shows again next visit
  }
  store.patch({ done: true })
}

/** places.ts says whether a saved place remembers the network you are on. */
export function setPlaceHere(placeHere: boolean) {
  store.patch({ placeHere })
}

/** A club PC that signed out forgets the nudge too, so the next player gets it. */
export function resetClubCheck() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // nothing to remove
  }
  store.patch({ done: false, placeHere: false })
}
