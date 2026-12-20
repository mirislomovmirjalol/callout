import { createStore, useStore } from '@/lib/store'

const KEY = 'callout.clubcheck.v1'
/** Set by the old setup wizard: anyone who finished it has already been offered the check. */
const OLD_KEY = 'callout.onboarded.v1'
/** The networks this device already ran (or skipped) the mic check on: opaque ids from the server, newest last. */
const NETS_KEY = 'callout.checkednets.v1'
const MAX_NETS = 20

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1' || localStorage.getItem(OLD_KEY) === '1'
  } catch {
    return false
  }
}

function readNets(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(NETS_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-MAX_NETS) : []
  } catch {
    return []
  }
}

const store = createStore({ done: read(), placeHere: false, nets: readNets() })

/** The mic check's flags: done on this device, a sound place saved for where you are, the networks already checked. */
export function useCheckFlags() {
  return useStore(store, (s) => s)
}

/** True once the mic check ran or was skipped on this device, or a sound place already exists for where you are. */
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

/** The mic check ran or was skipped here: it does not start by itself on this network (or device) again. */
export function setNetChecked(net: string | null) {
  setClubCheckDone()
  if (!net || store.get().nets.includes(net)) return
  const nets = [...store.get().nets, net].slice(-MAX_NETS)
  try {
    localStorage.setItem(NETS_KEY, JSON.stringify(nets))
  } catch {
    // not kept: it may run again next visit
  }
  store.patch({ nets })
}

/** places.ts says whether a saved place remembers the network you are on. */
export function setPlaceHere(placeHere: boolean) {
  store.patch({ placeHere })
}

/** A club PC that signed out forgets the check too, so the next player gets it. */
export function resetClubCheck() {
  try {
    localStorage.removeItem(KEY)
    localStorage.removeItem(NETS_KEY)
  } catch {
    // nothing to remove
  }
  store.patch({ done: false, placeHere: false, nets: [] })
}
