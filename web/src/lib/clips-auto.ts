import { saveClip } from './clips'
import { gameStore, onGame } from './game'
import { cut, recorderStore } from './recorder'
import { autoPlan } from './recorder-core'

let started = false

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
    void cut(plan.seconds, plan.after)
      .then((c) => c && saveClip({ kind: plan.kind, blob: c.blob, at: Date.now(), map, round: ev.round, title: plan.title, ms: c.ms }))
      .catch(() => undefined)
  })
}
