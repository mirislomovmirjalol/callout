// My playbook: my plans for every map. Kept on this device (localStorage) and, with an account, synced as the `plans`
// key (lib/account/sync.ts merges item by item, newest wins, removals remembered). Rooms do not store plans any more: a room
// only holds the plan somebody shows (lib/game/tactics.ts).
//
// The phone deck has no playbook of its own: it shows its PC's plans for one map at a time (`setRemote`, deck/client.ts).
import { useMemo } from 'react'
import { createStore, useStore } from '@/lib/app/store'
import { MAX_PLANS, type Plan } from './playbook-core'

/** A plan as it is kept: its map, when it last changed (`at`), when it was made (`c`), or a removal (`gone`). */
export interface PlanItem extends Plan {
  m: string
  at: number
  c: number
  gone?: boolean
}

const KEY = 'callout.playbook.v1'
const MAP = /^[a-z0-9_]{1,24}$/

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const id = (v: unknown, max: number) => (typeof v === 'string' && /^[a-z0-9]+$/.test(v) && v.length <= max ? v : null)
const pt = (v: unknown): [number, number] | undefined =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [Math.round(Math.min(1024, Math.max(0, v[0]))), Math.round(Math.min(1024, Math.max(0, v[1])))] : undefined

/** What a stored or synced value may become: only well-formed plans, nothing else. */
export function cleanItems(raw: unknown): PlanItem[] {
  if (!Array.isArray(raw)) return []
  const out: PlanItem[] = []
  for (const x of raw) {
    if (!isRecord(x)) continue
    const pid = id(x.id, 12)
    const at = num(x.at)
    if (!pid || at === null || typeof x.m !== 'string' || !MAP.test(x.m)) continue
    if (x.gone === true) {
      out.push({ id: pid, m: x.m, at, c: num(x.c) ?? at, gone: true, n: '', s: 0, r: [] })
      continue
    }
    const roles = Array.isArray(x.r) ? x.r : []
    const r: Plan['r'] = []
    for (const y of roles.slice(0, 6)) {
      if (!isRecord(y)) continue
      const rid = id(y.id, 8)
      if (!rid || r.some((q) => q.id === rid)) continue
      r.push({
        id: rid,
        n: str(y.n, 18),
        igl: y.igl === true || undefined,
        c: Math.max(0, Math.min(5, num(y.c) ?? 0)),
        w: [],
        g: (Array.isArray(y.g) ? y.g : []).filter(isRecord).slice(0, 12).map((g) => {
          const p = pt(g.p)
          return { k: Math.max(0, Math.min(3, num(g.k) ?? 0)) as 0 | 1 | 2 | 3, t: str(g.t, 80), ...(p ? { p } : {}), ...(g.f === 1 ? { f: 1 as const } : {}) }
        }),
        b: (Array.isArray(y.b) ? y.b : []).filter(isRecord).slice(0, 10).map((b) => ({ t: str(b.t, 24), p: Math.max(0, Math.min(20_000, num(b.p) ?? 0)) })),
        d: (Array.isArray(y.d) ? y.d : [])
          .filter(isRecord)
          .slice(0, 10)
          .map((d) => ({ k: d.k === 1 ? (1 as const) : (0 as const), p: (Array.isArray(d.p) ? d.p : []).filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 96).map((n) => Math.round(Math.min(1024, Math.max(0, n)))), ...(d.f === 1 ? { f: 1 as const } : {}) }))
          .filter((d) => d.p.length >= 2 && d.p.length % 2 === 0),
      })
    }
    out.push({ id: pid, m: x.m, at, c: num(x.c) ?? at, n: str(x.n, 28) || 'Plan', s: x.s === 1 ? 1 : 0, r })
  }
  return out
}

function load(): PlanItem[] {
  try {
    return cleanItems(JSON.parse(localStorage.getItem(KEY) ?? '[]'))
  } catch {
    return []
  }
}

export const playbook = createStore<{ items: PlanItem[] }>({ items: load() })

function save(items: PlanItem[]) {
  playbook.set({ items })
  try {
    localStorage.setItem(KEY, JSON.stringify(items))
  } catch {
    // full or private: it holds until the page closes
  }
}

/** Another tab changed it (a deck tab, or a second window). */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) playbook.set({ items: load() })
  })
}

const strip = ({ m: _m, at: _a, c: _c, gone: _g, ...p }: PlanItem): Plan => p

/** My plans for a map, oldest made first. */
export function plansFor(items: PlanItem[], map: string): Plan[] {
  return items
    .filter((x) => !x.gone && x.m === map)
    .sort((a, b) => a.c - b.c)
    .map(strip)
}

export function findPlan(planId: string): { map: string; plan: Plan } | null {
  const x = playbook.get().items.find((i) => i.id === planId && !i.gone)
  return x ? { map: x.m, plan: strip(x) } : null
}

export const hasPlan = (planId: string) => playbook.get().items.some((i) => i.id === planId && !i.gone)

/** Puts a plan in (new, or changed: same id). False when the map already has the most plans it may have. */
export function savePlan(map: string, plan: Plan): boolean {
  const items = playbook.get().items
  const old = items.find((x) => x.id === plan.id)
  if (!old || old.gone) {
    if (plansFor(items, map).length >= MAX_PLANS) return false
  }
  const now = Date.now()
  const item: PlanItem = { ...plan, r: plan.r.map((r) => ({ ...r, w: [] })), m: map, at: Math.max(now, (old?.at ?? 0) + 1), c: old && !old.gone ? old.c : now }
  save([...items.filter((x) => x.id !== plan.id), item])
  return true
}

/** Removes a plan; what it was comes back, to undo with `restorePlan`. */
export function deletePlan(planId: string): PlanItem | null {
  const items = playbook.get().items
  const old = items.find((x) => x.id === planId && !x.gone)
  if (!old) return null
  save([...items.filter((x) => x.id !== planId), { id: planId, m: old.m, at: Date.now(), c: old.c, gone: true, n: '', s: 0, r: [] }])
  return old
}

export function restorePlan(item: PlanItem) {
  const items = playbook.get().items.filter((x) => x.id !== item.id)
  save([...items, { ...item, gone: undefined, at: Date.now() }])
}

/** Sync wrote the merged list (lib/account/sync.ts). */
export function replacePlaybook(items: PlanItem[]) {
  save(items)
}

/* ------------------------------------------------------------------ the phone deck: its PC's plans */

interface Remote {
  /** Plans per map, as the PC last sent them. */
  byMap: Record<string, Plan[]>
  /** Asks the PC for a map's plans. */
  ask: ((map: string) => void) | null
  /** Asks the PC to keep the shown plan in its playbook. */
  keep: (() => void) | null
}
export const remote = createStore<Remote>({ byMap: {}, ask: null, keep: null })

/** The deck page: plans come from its PC. */
export function setRemote(ask: (map: string) => void, keep: () => void) {
  remote.patch({ ask, keep })
}
export function putRemote(map: string, list: Plan[]) {
  remote.patch({ byMap: { ...remote.get().byMap, [map]: list } })
}

/** My plans for the map: from this device, or on the phone deck from its PC (undefined until they come). */
export function useMyPlans(map: string): Plan[] | undefined {
  const items = useStore(playbook, (s) => s.items)
  const deck = useStore(remote, (s) => !!s.ask)
  const fromPc = useStore(remote, (s) => s.byMap[map])
  const mine = useMemo(() => plansFor(items, map), [items, map])
  return deck ? fromPc : mine
}
