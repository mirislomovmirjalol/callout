import { setClubCheckDone, setPlaceHere, useCheckFlags } from '@/hooks/use-onboarding'
import { useEffect, useMemo, useState } from 'react'
import { pushNotice } from '@/lib/app/notices'
import {
  checkDue,
  cleanPlaces,
  currentPlace,
  matches,
  PRESETS,
  placeForNet,
  removePlace,
  renamePlace,
  revertPlaces,
  savePlace,
  savePlaceForNet,
  settingsPatch,
  takeSettings,
  updatePlace,
  type CheckDue,
  type Current,
  type Place,
  type SoundSettings,
} from './places-core'
import { settingsStore, updateSettings } from '@/lib/app/settings'
import { createStore, useStore } from '@/lib/app/store'

export { PRESETS, describePlace, MAX_NAME, MAX_PLACES } from './places-core'
export type { Current, Place } from './places-core'

/**
 * Sound places on this device. Saved places sync with the account (sync.ts); which one is in use is a local choice.
 * Applying one changes the live settings in a single `updateSettings`, so a call carries on without dropping.
 */
const KEY = 'callout.places.v1'

interface PlacesState {
  /** Saved places and the tombstones of removed ones. */
  list: Place[]
  /** The place or ready-made place the person chose last. */
  active: string | null
  /** The opaque id of the network you are on (signed in only). */
  here: string | null
  /** The account answered where you are (setHere ran), even if it did not know. */
  netKnown: boolean
}

function load(): { list: Place[]; active: string | null } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (raw && typeof raw === 'object') {
      const r = raw as { list?: unknown; active?: unknown }
      // Same cleaning as a server copy: a hand-edited blob cannot break the page.
      return { list: Array.isArray(r.list) ? cleanPlaces(r.list) : [], active: typeof r.active === 'string' ? r.active : null }
    }
  } catch {
    // fall through
  }
  return { list: [], active: null }
}

export const placesStore = createStore<PlacesState>({ ...load(), here: null, netKnown: false })

placesStore.subscribe(() => {
  const { list, active } = placesStore.get()
  try {
    localStorage.setItem(KEY, JSON.stringify({ list, active }))
  } catch {
    // storage may be unavailable; places then last for the session only
  }
  setPlaceHere(placeForNet(list, placesStore.get().here) !== null)
})

const newId = () => (crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10))
const sound = (): SoundSettings => takeSettings(settingsStore.get())

/** The saved places, newest first. */
export function usePlaces(): Place[] {
  const list = useStore(placesStore, (s) => s.list)
  return useMemo(() => list.filter((p) => !p.gone).sort((a, b) => b.at - a.at), [list])
}

/** The place the live settings are at, and whether they moved away from it. Null when it is none of them. */
export function useCurrentPlace(): Current | null {
  const settings = useStore(settingsStore, (s) => s)
  const { list, active } = useStore(placesStore, (s) => s)
  return useMemo(() => currentPlace(takeSettings(settings), list, active), [settings, list, active])
}

/**
 * Should the room's mic check start by itself? Until the account has answered (and, signed in, said which network you
 * are on: a place saved for it means no check) it waits, at most 10 s. A hook: call it at the top of a component.
 */
export function useMicCheckDue(account: { loaded: boolean; signedIn: boolean }): CheckDue {
  const flags = useCheckFlags()
  const here = useStore(placesStore, (s) => s.here)
  const netKnown = useStore(placesStore, (s) => s.netKnown)
  const [late, setLate] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setLate(true), 10_000)
    return () => window.clearTimeout(id)
  }, [])
  const netPending = (!account.loaded || account.signedIn) && !netKnown && !late
  return checkDue({ here, netPending, placeHere: flags.placeHere, netChecked: flags.nets, deviceDone: flags.done })
}

/** Uses a saved place or a ready-made one now. */
export function applyPlace(id: string, quiet = false): boolean {
  const { list } = placesStore.get()
  const saved = list.find((p) => p.id === id && !p.gone)
  const want = saved ?? PRESETS.find((p) => p.id === id)?.set
  if (!want) return false
  const patch = settingsPatch(want, takeSettings(settingsStore.get()))
  if (Object.keys(patch).length) updateSettings(patch)
  placesStore.patch({ active: id })
  if (!quiet && saved) pushNotice('info', `Sound set for ${saved.name}`)
  return true
}

/** Keeps the live settings under a name. The same name replaces that place. Returns it. */
export function saveCurrentPlace(name: string): Place | null {
  if (!name.trim()) return null
  const { list, here } = placesStore.get()
  const { places, saved } = savePlace(list, name, sound(), here ?? undefined, newId(), Date.now())
  placesStore.patch({ list: places, active: saved.id })
  setClubCheckDone()
  return saved
}

/**
 * The mic check's settings become the place for the network you are on (signed in only): the one it had, or a new one
 * named `name`. Returns the undo, or null when there is no network to remember.
 */
export function saveCheckedPlace(name: string): (() => void) | null {
  const { list, active, here } = placesStore.get()
  if (!here) return null
  const { places, saved } = savePlaceForNet(list, here, sound(), name, newId(), Date.now())
  placesStore.patch({ list: places, active: saved.id })
  return () => {
    placesStore.patch({ list: revertPlaces(list, placesStore.get().list, Date.now()), active })
  }
}

/** The "Update" button: the live settings replace what the place holds. */
export function updateCurrentPlace() {
  const { list, active } = placesStore.get()
  if (!active) return
  const next = updatePlace(list, active, sound(), Date.now())
  // Being on this network again makes it the place for here.
  placesStore.patch({ list: next })
}

export function renameSavedPlace(id: string, name: string) {
  placesStore.patch({ list: renamePlace(placesStore.get().list, id, name, Date.now()) })
}

export function removeSavedPlace(id: string) {
  const { list, active } = placesStore.get()
  placesStore.patch({ list: removePlace(list, id, Date.now()), active: active === id ? null : active })
}

/** Remember the network you are on, and use the place saved for it (once, with one notice). */
let appliedFor = ''
export function setHere(here: string | null) {
  if (here !== placesStore.get().here || !placesStore.get().netKnown) placesStore.patch({ here, netKnown: true })
  const place = placeForNet(placesStore.get().list, here)
  if (!place || !here) return
  const mark = `${here}:${place.id}`
  if (appliedFor === mark) return
  appliedFor = mark
  if (matches(place, takeSettings(settingsStore.get()))) placesStore.patch({ active: place.id })
  else applyPlace(place.id)
}

/** For sync: what to send, and the merged list to take over. */
export const placesSnapshot = (): Place[] => placesStore.get().list
export function replacePlaces(list: Place[]) {
  const { active } = placesStore.get()
  const stillThere = active && (active.startsWith('preset:') || list.some((p) => p.id === active && !p.gone))
  placesStore.patch({ list, active: stillThere ? active : null })
}

/** A club PC that signed out forgets its places. */
export function forgetPlaces() {
  appliedFor = ''
  placesStore.patch({ list: [], active: null, here: null, netKnown: false })
}
