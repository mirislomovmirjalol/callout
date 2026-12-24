// Lineups: my own throws, saved as clips, shown on the phone in freeze time for the map, my side and the grenades I hold.
// The throw is seen from the game data: a grenade leaves my inventory while I am alive in a live round. Saving one
// (phone button, or the PC's Live tab) cuts the last seconds around that throw and keeps it.
import { saveClip } from './clips'
import type { LineupNade } from '@/lib/phone/deck-protocol'
import { gameStore } from '@/lib/game/game'
import { t } from '@/lib/i18n'
import { mapName } from './moments-core'
import { pushNotice } from '@/lib/app/notices'
import { cut, recorderStore } from './recorder'

/** CS2 short names to the lineup kind (both fire grenades are one kind: they land the same). */
const NADE_OF: Record<string, LineupNade> = { smokegrenade: 'smoke', flashbang: 'flash', molotov: 'molotov', incgrenade: 'molotov', hegrenade: 'he', decoy: 'decoy' }
const NADE_NAME: Record<LineupNade, string> = { smoke: 'Smoke', flash: 'Flash', molotov: 'Molotov', he: 'HE', decoy: 'Decoy' }

interface Throw {
  nade: LineupNade
  at: number
  map: string
  side: 'CT' | 'T'
  round: number
}

let last: Throw | null = null
let prev: { round: number; grenades: string[]; alive: boolean } | null = null

gameStore.subscribe(() => {
  const me = gameStore.get().live
  if (!me) return
  const was = prev
  prev = { round: me.round, grenades: me.grenades, alive: me.alive }
  if (!was || was.round !== me.round || !was.alive || !me.alive || me.roundPhase !== 'live' || (me.team !== 'CT' && me.team !== 'T')) return
  // One grenade fewer of a kind: that one was thrown.
  const left = [...me.grenades]
  for (const g of was.grenades) {
    const i = left.indexOf(g)
    if (i >= 0) left.splice(i, 1)
    else if (NADE_OF[g]) last = { nade: NADE_OF[g], at: Date.now(), map: me.map, side: me.team, round: me.round }
  }
})

/** How long after a throw "Save lineup" still means that throw. */
const FRESH_MS = 20_000

/** Saves the last throw as a lineup: the run-up and the flight, kept. False (with a notice) when there is none. */
export async function saveLineup(): Promise<boolean> {
  if (recorderStore.get().state !== 'on') {
    pushNotice('info', t('Turn on Record first'))
    return false
  }
  const th = last && Date.now() - last.at < FRESH_MS ? last : null
  if (!th) {
    pushNotice('info', t('Throw a grenade first, then save it'))
    return false
  }
  last = null
  // From 6 s before the throw to 4 s after it (or now, when that is later).
  const since = (Date.now() - th.at) / 1000
  const after = Math.max(0, 4 - since)
  const c = await cut(Math.min(20, 6 + since + after), after).catch(() => null)
  if (!c) {
    pushNotice('info', t('Could not save the lineup'))
    return false
  }
  await saveClip({ kind: 'lineup', blob: c.blob, at: Date.now(), map: th.map, round: th.round, title: `${t(NADE_NAME[th.nade])} · ${mapName(th.map)} · ${th.side}`, ms: c.ms, saved: true, nade: th.nade, side: th.side, match: '' })
  pushNotice('info', t('Lineup saved'))
  return true
}
