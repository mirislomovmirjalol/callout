// What every view of the plans shares: which map they are for, my plans for it, showing one to the team, and the plan
// on everyone's screen with who plays what. Used by PlanView, the builder, the phone's Game tab (deck/PlanStrip.tsx) and
// the overlay. No session or deck imports here: each host passes the people in the room.
import { useEffect, useMemo, useState } from 'react'
import { MAPS } from '@/deck/maps'
import { assignRoles, type Plan, type Who } from '@/lib/playbook-core'
import { findPlan, remote, useMyPlans } from '@/lib/playbook'
import { createStore, useStore } from '@/lib/store'
import { plans, sendShow } from '@/lib/tactics'

const KEY = 'callout.plan.map'
const last = createStore({ map: read() })

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/** The map to open next time, when no game says which. */
export function rememberMap(map: string) {
  if (last.get().map === map) return
  last.patch({ map })
  try {
    localStorage.setItem(KEY, map)
  } catch {
    // private mode: it holds until the page closes
  }
}

export const knownMap = (id: string) => MAPS.some((m) => m.id === id)
export const lastMap = () => last.get().map

/** The map the game is on ("de_mirage"), else the last one somebody looked at here. */
export function usePlanMap(gameMap: string): string {
  const prev = useStore(last, (s) => s.map)
  const g = gameMap.trim().toLowerCase()
  return knownMap(g) ? g : knownMap(prev) ? prev : MAPS[0].id
}

/** My plans for the map (on the phone deck: its PC's, asked for when the map changes). Undefined until they are here. */
export function useMapPlans(map: string, on = true): Plan[] | undefined {
  const ask = useStore(remote, (s) => s.ask)
  useEffect(() => {
    if (on && ask) ask(map)
  }, [map, on, ask])
  return useMyPlans(map)
}

/** Puts the whole plan on everyone's screen. `plan` may be the plan itself or its id in my plans. */
export function showPlan(map: string, plan: string | Plan, me = ''): boolean {
  const p = typeof plan === 'string' ? (findPlan(plan)?.plan ?? remote.get().byMap[map]?.find((x) => x.id === plan)) : plan
  if (!p) return false
  rememberMap(map)
  return sendShow(map, p, me)
}

export interface ShownPlan {
  map: string
  /** With `w` of every role set to who plays it now, when the people in the room were given. */
  plan: Plan
  at: number
  by: string
  picks: Record<string, string>
}

/**
 * The plan on everyone's screen, shown less than `ms` ago (Infinity: whenever that was). The timer runs in `win` (the
 * overlay's own window). With `people` (the room), every role says who plays it: picks, then the plan's own names,
 * then everybody else in order.
 */
export function useShownPlan(ms: number, win: Window = window, people?: Who[]): ShownPlan | null {
  const shown = useStore(plans, (s) => s.shown)
  const [over, setOver] = useState(0)
  const at = shown?.at ?? 0
  useEffect(() => {
    if (!at || ms === Infinity) return
    const timer = win.setTimeout(() => setOver(at), Math.max(0, at + ms - Date.now()))
    return () => win.clearTimeout(timer)
  }, [at, ms, win])
  const sig = people?.map((p) => p.id + ':' + p.n).join(',')
  const plan = useMemo(
    () => (shown ? (people ? assignRoles(shown.plan, shown.picks, people) : shown.plan) : null),
    // people by content: callers build a fresh array every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, sig],
  )
  if (!shown || !plan || over === at || Date.now() - at >= ms) return null
  return { map: shown.m, plan, at, by: shown.by, picks: shown.picks }
}
