// The playbook's data shapes and pure helpers (no React, no DOM): plans per map, roles per plan, nades, buys.
// The wire shape is the server's (cloud/src/core/tac.rs): short keys so a whole plan stays small.
import { newId } from './tactics-core.ts'

/** k: 0 smoke, 1 flash, 2 molotov / incendiary, 3 HE. */
export interface Nade {
  k: 0 | 1 | 2 | 3
  t: string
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
