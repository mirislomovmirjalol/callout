import { saveClip } from './clips'
import { gameStore, onGame } from './game'
import { LOW_CLIP } from './live-video-core'
import { cut, cutLow, recorderStore } from './recorder'
import { autoPlan } from './recorder-core'
import { createStore } from './store'

let started = false

/** A small death clip for the phones (not saved): deck-host pushes it to every phone that has no live video link. */
export interface PhoneDeathClip {
  id: string
  blob: Blob
  at: number
  map: string
  round: number
  title: string
  ms: number
}
export const phoneDeathClip = createStore<{ clip: PhoneDeathClip | null }>({ clip: null })

/** The automatic rules, wired once at app start. They only do anything while recording is on. */
export function startAutoClips() {
  if (started) return
  started = true
  onGame((ev) => {
    if (recorderStore.get().state !== 'on') return
    if (ev.ev !== 'death' && ev.ev !== 'round') return
    const plan = autoPlan(ev)
    if (!plan) return
    const map = gameStore.get().map
    // The full-quality clip goes to Moments only; the phones get the small one at once.
    if (plan.kind === 'death') {
      void cutLow(LOW_CLIP.seconds, LOW_CLIP.after)
        .then((c) => c && phoneDeathClip.set({ clip: { id: `d${Date.now().toString(36)}`, blob: c.blob, at: Date.now(), map, round: ev.round, title: plan.title, ms: c.ms } }))
        .catch(() => undefined)
    }
    void cut(plan.seconds, plan.after)
      .then((c) => c && saveClip({ kind: plan.kind, blob: c.blob, at: Date.now(), map, round: ev.round, title: plan.title, ms: c.ms }))
      .catch(() => undefined)
  })
}
