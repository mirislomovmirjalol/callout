// The playbook's data shapes and pure helpers (no React, no DOM): plans per map, roles per plan, nades, buys, drawings.
// The wire shape is the server's (cloud/src/core/tac.rs): short keys so a whole plan, drawings included, stays a few kB.
// Plans belong to a person (lib/playbook.ts); a room only holds the plan shown right now (lib/tactics.ts).
import { newId } from './tactics-core.ts'

/** k: 0 smoke, 1 flash, 2 molotov / incendiary, 3 HE. p: where it lands in the 1024 grid of the radar, f: 1 lower floor. */
export interface Nade {
  k: 0 | 1 | 2 | 3
  t: string
  p?: [number, number]
  f?: 1
}
/** A role's drawing on the radar: k 0 a path (an arrow along the points), 1 a spot (one point). f: 1 lower floor. */
export interface Mark {
  k: 0 | 1
  p: number[]
  f?: 1
}
export interface Buy {
  t: string
  p: number
}
export interface Who {
  id: string
  n: string
}
export interface Role {
  id: string
  n: string
  igl?: boolean
  /** Index into ROLE_COLORS. */
  c: number
  w: Who[]
  g: Nade[]
  b: Buy[]
  /** Drawing: paths and spots. */
  d?: Mark[]
}
/** s: 0 T side, 1 CT side. */
export interface Plan {
  id: string
  n: string
  s: 0 | 1
  r: Role[]
}

export const MAX_PLANS = 20
export const MAX_ROLES = 6
export const MAX_NADES = 12
export const MAX_BUYS = 10
/** Marks per role and points per path (the server's caps, cloud/src/core/tac.rs). */
export const MAX_MARKS = 10
export const MAX_MARK_POINTS = 48
/** The server refuses a shown plan bigger than 16 kB of JSON. */
export const MAX_PLAN_BYTES = 15_000
export const ROLE_COLORS = ['#ff8a3d', '#ffd60a', '#ff3b47', '#2f9bff', '#2ee66b', '#c77dff'] as const
export const NADE_NAMES = ['Smoke', 'Flash', 'Molotov', 'HE'] as const
export const DEFAULT_ROLES = ['Entry', 'Second', 'Support', 'Lurk', 'AWP'] as const

/** What the shop sells, with the prices of the game. Molotov is T side, incendiary CT side. */
export const SHOP: { name: string; p: number }[] = [
  { name: 'AK-47', p: 2700 },
  { name: 'M4A4', p: 3100 },
  { name: 'M4A1-S', p: 2900 },
  { name: 'AWP', p: 4750 },
  { name: 'Galil AR', p: 1800 },
  { name: 'FAMAS', p: 1950 },
  { name: 'MP9', p: 1250 },
  { name: 'MAC-10', p: 1050 },
  { name: 'Deagle', p: 700 },
  { name: 'Kevlar', p: 650 },
  { name: 'Kevlar+Helmet', p: 1000 },
  { name: 'Defuse kit', p: 400 },
  { name: 'Smoke', p: 300 },
  { name: 'Flash', p: 200 },
  { name: 'Molotov', p: 400 },
  { name: 'Incendiary', p: 500 },
  { name: 'HE', p: 300 },
]

export const NADE_PRICE = (k: number, side: 0 | 1): number => [300, 200, side === 1 ? 500 : 400, 300][k] ?? 0
export const NADE_BUY = (k: number, side: 0 | 1): string => ['Smoke', 'Flash', side === 1 ? 'Incendiary' : 'Molotov', 'HE'][k] ?? 'Smoke'

export const buyTotal = (r: Pick<Role, 'b'>): number => r.b.reduce((a, b) => a + b.p, 0)

/** The board key of a role's drawing: map, plan, role, floor. Matches the server (letters, digits, `_` and `:`). */
export function layerKey(map: string, planId: string, roleId: string, floor: 'upper' | 'lower'): string {
  return `${map.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 24)}:${planId}:${roleId}:${floor === 'lower' ? 'l' : 'u'}`
}

export function newRole(name: string, c: number, buyGun?: Buy): Role {
  return { id: newId().slice(0, 6), n: name, c: c % ROLE_COLORS.length, w: [], g: [], b: buyGun ? [buyGun, { t: 'Kevlar+Helmet', p: 1000 }] : [] }
}

/** A plan with the five default roles, rifles and armor in their buy lists. */
export function newPlan(name: string, side: 0 | 1): Plan {
  const rifle: Buy = side === 1 ? { t: 'M4A1-S', p: 2900 } : { t: 'AK-47', p: 2700 }
  return { id: newId(), n: name, s: side, r: DEFAULT_ROLES.map((n, i) => newRole(n, i, n === 'AWP' ? { t: 'AWP', p: 4750 } : rifle)) }
}

/** The role this person plays in the plan, if any. */
export function roleOf(plan: Plan | undefined, id: string | null): Role | undefined {
  return id ? plan?.r.find((r) => r.w.some((w) => w.id === id)) : undefined
}

/** Replaces one role in a plan. */
export function withRole(plan: Plan, roleId: string, f: (r: Role) => Role): Plan {
  return { ...plan, r: plan.r.map((r) => (r.id === roleId ? f(r) : r)) }
}

/** Every role, with `w` set to who plays it now: room picks first, then who the plan itself names, then everybody else
 * in a fixed order (by id, so every screen agrees) into the roles nobody has. `people` are the people in the room. */
export function assignRoles(plan: Plan, picks: Record<string, string>, people: Who[]): Plan {
  const here = [...new Map(people.map((p) => [p.id, p])).values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const by = new Map<string, Who[]>(plan.r.map((r) => [r.id, []]))
  const placed = new Set<string>()
  for (const p of here) {
    const r = picks[p.id]
    if (r && by.has(r)) {
      by.get(r)!.push(p)
      placed.add(p.id)
    }
  }
  for (const p of here) {
    if (placed.has(p.id)) continue
    const r = plan.r.find((x) => x.w.some((w) => w.id === p.id) && by.get(x.id)!.length === 0)
    if (r) {
      by.get(r.id)!.push(p)
      placed.add(p.id)
    }
  }
  const rest = here.filter((p) => !placed.has(p.id))
  for (const r of plan.r) {
    if (!rest.length) break
    if (by.get(r.id)!.length === 0) by.get(r.id)!.push(rest.shift()!)
  }
  return { ...plan, r: plan.r.map((r) => ({ ...r, w: by.get(r.id)!.map((p) => ({ id: p.id, n: p.n })) })) }
}

/** Fewer points along a path that looks the same (Ramer-Douglas-Peucker in the 1024 grid), at most MAX_MARK_POINTS. */
export function simplify(p: number[], tol = 6): number[] {
  const n = p.length / 2
  if (n <= 2) return p.map(Math.round)
  const keep = new Array<boolean>(n).fill(false)
  keep[0] = keep[n - 1] = true
  const stack: Array<[number, number]> = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let far = -1
    let best = tol
    const ax = p[a * 2], ay = p[a * 2 + 1], bx = p[b * 2], by = p[b * 2 + 1]
    const len = Math.hypot(bx - ax, by - ay) || 1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - p[i * 2 + 1]) - (ax - p[i * 2]) * (by - ay)) / len
      if (d > best) {
        best = d
        far = i
      }
    }
    if (far >= 0) {
      keep[far] = true
      stack.push([a, far], [far, b])
    }
  }
  let out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(Math.round(p[i * 2]), Math.round(p[i * 2 + 1]))
  if (out.length > MAX_MARK_POINTS * 2) out = simplify(out, tol * 1.6)
  return out
}

/** The plan as the server takes it: caps applied, and the oldest marks dropped until it is small enough to show. */
export function fitPlan(plan: Plan): Plan {
  const out: Plan = {
    ...plan,
    n: plan.n.slice(0, 28),
    r: plan.r.slice(0, MAX_ROLES).map((r) => ({ ...r, n: r.n.slice(0, 18), w: r.w.slice(0, 4), g: r.g.slice(0, MAX_NADES), b: r.b.slice(0, MAX_BUYS), d: (r.d ?? []).slice(-MAX_MARKS) })),
  }
  while (JSON.stringify(out).length > MAX_PLAN_BYTES) {
    const r = [...out.r].sort((a, b) => (b.d?.length ?? 0) - (a.d?.length ?? 0))[0]
    if (!r?.d?.length) break
    out.r = out.r.map((x) => (x.id === r.id ? { ...x, d: x.d!.slice(1) } : x))
  }
  return out
}

/** A plain copy with fresh ids, to keep somebody else's plan as my own. */
export function copyPlan(plan: Plan): Plan {
  return { ...plan, id: newId(), r: plan.r.map((r) => ({ ...r, w: [], id: newId().slice(0, 6) })) }
}
