// Starter plans: the builder's first step. Pick a side and a kind (A execute, B execute, mid, rush, default, retake,
// save) and you get roles, buys and nades in one tap; drawings come after. The nine Active Duty maps have real callouts
// for nades; other maps get the roles and buys. One compact line per nade:
// "<role index><s|f|m|h> <text>": s smoke, f flash, m molotov (incendiary for CT), h HE.
import { newId } from './tactics-core.ts'
import { NADE_BUY, NADE_PRICE, newRole, type Plan, type Role } from './playbook-core.ts'

type Line = string
interface Spec {
  /** Plan name and its nade lines. */
  n: string
  g: Line[]
}
interface MapSpec {
  /** T plans, then the CT plan (last). */
  t: Spec[]
  ct: Spec
}

const T_ROLES = ['Entry', 'Second', 'Support', 'Lurk', 'AWP']
const CT_ROLES = ['Anchor A', 'Anchor B', 'Mid', 'Rotate', 'AWP']

function build(side: 0 | 1, spec: Spec, opts: { buy?: boolean; keep?: string } = {}): Plan {
  const names = side === 0 ? T_ROLES : CT_ROLES
  const roles: Role[] = names.map((n, i) => {
    const gun = n === 'AWP' ? { t: 'AWP', p: 4750 } : side === 0 ? { t: 'AK-47', p: 2700 } : i % 2 === 0 ? { t: 'M4A1-S', p: 2900 } : { t: 'M4A4', p: 3100 }
    const r = newRole(n, i, opts.buy === false ? undefined : gun)
    for (const line of spec.g) {
      if (+line[0] !== i || (opts.keep && !opts.keep.includes(line[1]))) continue
      const k = 'sfmh'.indexOf(line[1]) as 0 | 1 | 2 | 3
      r.g.push({ k, t: line.slice(3) })
      r.b.push({ t: NADE_BUY(k, side), p: NADE_PRICE(k, side) })
    }
    if (side === 1 && n !== 'AWP' && opts.buy !== false) r.b.push({ t: 'Defuse kit', p: 400 })
    return r
  })
  return { id: newId(), n: spec.n, s: side, r: roles }
}

const MAPS: Record<string, MapSpec> = {
  de_mirage: {
    t: [
      { n: 'T Default', g: ['0f Flash for Palace', '1s Smoke Jungle', '2s Smoke CT', '2m Molotov Connector', '3s Smoke Top Mid', '3f Flash Short'] },
      { n: 'A Execute', g: ['0f Pop flash over Palace', '1f Flash Ramp', '2s Smoke Jungle from T ramp', '2s Smoke Stairs', '3s Smoke CT', '2m Molotov Sandwich', '1m Molotov Ticket booth', '0h HE Triple box'] },
      { n: 'B Execute', g: ['0f Flash over B apps', '1f Flash Bench', '2s Smoke Market window', '2s Smoke Kitchen door', '3s Smoke Van', '1m Molotov Default plant', '0m Molotov Bench'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Top Mid', '0m Molotov Ramp', '1m Molotov Apps', '1f Flash B apps', '2s Smoke Short', '2f Flash Window', '3f Flash Jungle'] },
  },
  de_inferno: {
    t: [
      { n: 'T Default', g: ['0f Flash Banana', '1s Smoke Top Banana', '2s Smoke CT', '2m Molotov Car', '3s Smoke Mid', '3f Flash Pit'] },
      { n: 'A Execute', g: ['0f Flash over Pit', '1f Flash Site', '2s Smoke Graveyard', '2s Smoke Pit', '3s Smoke Arch', '2m Molotov Default', '1m Molotov Quad', '0h HE Truck'] },
      { n: 'B Execute', g: ['0f Flash over Banana car', '1f Flash Coffins', '2s Smoke CT', '2s Smoke Oranges', '3s Smoke Top Banana', '1m Molotov Dark', '0m Molotov Coffins'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Banana', '0m Molotov Top Banana', '1f Flash Apps', '1m Molotov Apps', '2s Smoke Long A', '2f Flash Arch', '3f Flash Mid'] },
  },
  de_dust2: {
    t: [
      { n: 'T Default', g: ['0f Flash Long doors', '1s Smoke Xbox', '2s Smoke CT', '2m Molotov Car', '3s Smoke Mid doors', '3f Flash Short'] },
      { n: 'A Execute', g: ['0f Flash over Pit', '1f Flash Long corner', '2s Smoke Cross', '2s Smoke Goose', '3s Smoke Short stairs', '2m Molotov Default', '1m Molotov Car', '0h HE Pit'] },
      { n: 'B Execute', g: ['0f Flash over Tunnels exit', '1f Flash Window', '2s Smoke Platform', '2s Smoke CT door', '3s Smoke Window', '1m Molotov Back plat', '0m Molotov Default'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Long doors', '0m Molotov Pit', '1f Flash B tunnels', '1m Molotov Tunnels', '2s Smoke Xbox', '2f Flash Short', '3f Flash Long'] },
  },
  de_nuke: {
    t: [
      { n: 'T Default', g: ['0f Flash Outside', '1s Smoke Garage', '2s Smoke Main', '2m Molotov Silo', '3s Smoke Yard', '3f Flash Hut'] },
      { n: 'A Execute', g: ['0f Flash over Hut', '1f Flash Heaven', '2s Smoke Heaven', '2s Smoke Main', '3s Smoke Vent', '2m Molotov Default', '1m Molotov Hut', '0h HE Rafters'] },
      { n: 'B Execute', g: ['0f Flash Ramp', '1f Flash Double doors', '2s Smoke Vent', '2s Smoke Heaven door', '3s Smoke Control', '1m Molotov Default', '0m Molotov Dark'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Outside', '0m Molotov Main', '1f Flash Ramp', '1m Molotov Ramp', '2s Smoke Squeaky', '2f Flash Hut', '3f Flash Secret'] },
  },
  de_ancient: {
    t: [
      { n: 'T Default', g: ['0f Flash Mid', '1s Smoke Donut', '2s Smoke CT', '2m Molotov Elbow', '3s Smoke Cave', '3f Flash Ramp'] },
      { n: 'A Execute', g: ['0f Flash Temple', '1f Flash Main', '2s Smoke Donut', '2s Smoke Mid', '3s Smoke CT', '2m Molotov Default', '1m Molotov Ninja', '0h HE Right'] },
      { n: 'B Execute', g: ['0f Flash Ramp', '1f Flash Pillar', '2s Smoke Short', '2s Smoke Ramp', '3s Smoke Long', '1m Molotov Default', '0m Molotov Back site'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Donut', '0m Molotov Main', '1f Flash B ramp', '1m Molotov Ramp', '2s Smoke Mid', '2f Flash Temple', '3f Flash Cave'] },
  },
  de_anubis: {
    t: [
      { n: 'T Default', g: ['0f Flash Canal', '1s Smoke Mid', '2s Smoke Connector', '2m Molotov Palace', '3s Smoke Bridge', '3f Flash Water'] },
      { n: 'A Execute', g: ['0f Flash Main', '1f Flash Site', '2s Smoke Connector', '2s Smoke Heaven', '3s Smoke CT', '2m Molotov Default', '1m Molotov Pillar', '0h HE Boxes'] },
      { n: 'B Execute', g: ['0f Flash Bridge', '1f Flash Site', '2s Smoke Window', '2s Smoke Mid', '3s Smoke Palace', '1m Molotov Default', '0m Molotov Back'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Canal', '0m Molotov Main', '1f Flash B', '1m Molotov Connector', '2s Smoke Mid', '2f Flash Bridge', '3f Flash Water'] },
  },
  de_train: {
    t: [
      { n: 'T Default', g: ['0f Flash Pop', '1s Smoke Connector', '2s Smoke Ivy', '2m Molotov Z', '3s Smoke Main', '3f Flash Pop dog'] },
      { n: 'A Execute', g: ['0f Flash Over', '1f Flash Site', '2s Smoke Ivy', '2s Smoke Connector', '3s Smoke Main', '2m Molotov Default', '1m Molotov Pop dog', '0h HE Elevator'] },
      { n: 'B Execute', g: ['0f Flash Pop', '1f Flash Site', '2s Smoke Z', '2s Smoke Upper', '3s Smoke CT', '1m Molotov Default', '0m Molotov Back site'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Ivy', '0m Molotov Ladder', '1f Flash B', '1m Molotov Pop dog', '2s Smoke Connector', '2f Flash Main', '3f Flash Pop'] },
  },
  de_overpass: {
    t: [
      { n: 'T Default', g: ['0f Flash Bathrooms', '1s Smoke Monster', '2s Smoke Connector', '2m Molotov Short', '3s Smoke Long', '3f Flash Heaven'] },
      { n: 'A Execute', g: ['0f Flash Heaven', '1f Flash Long', '2s Smoke Monster', '2s Smoke Truck', '3s Smoke CT', '2m Molotov Default', '1m Molotov Trinity', '0h HE Pit'] },
      { n: 'B Execute', g: ['0f Flash Barrels', '1f Flash Pillar', '2s Smoke Heaven', '2s Smoke Monster', '3s Smoke Bank', '1m Molotov Default', '0m Molotov Pillar'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Long', '0m Molotov Toilets', '1f Flash B', '1m Molotov Pillar', '2s Smoke Monster', '2f Flash Short', '3f Flash Heaven'] },
  },
  de_vertigo: {
    t: [
      { n: 'T Default', g: ['0f Flash Ramp', '1s Smoke Mid', '2s Smoke CT', '2m Molotov Scaffold', '3s Smoke Ladder', '3f Flash Top mid'] },
      { n: 'A Execute', g: ['0f Flash Ramp', '1f Flash Site', '2s Smoke CT', '2s Smoke Heaven', '3s Smoke Ladder', '2m Molotov Default', '1m Molotov Pillar', '0h HE Boxes'] },
      { n: 'B Execute', g: ['0f Flash Stairs', '1f Flash Site', '2s Smoke Heaven', '2s Smoke Bench', '3s Smoke Arch', '1m Molotov Default', '0m Molotov Scaffold'] },
    ],
    ct: { n: 'CT Default', g: ['0s Smoke Ramp', '0m Molotov Stairs', '1f Flash B', '1m Molotov Default', '2s Smoke Mid', '2f Flash Ladder', '3f Flash Top mid'] },
  },
}

/** Fresh plans (new ids) for a map, or none when the map has no starters. */
export function starterPlans(map: string): Plan[] {
  const m = MAPS[map]
  return m ? [...m.t.map((s) => build(0, s)), build(1, m.ct)] : []
}
export const hasStarters = (map: string): boolean => map in MAPS

export type StarterKind = 'a' | 'b' | 'mid' | 'rusha' | 'rushb' | 'default' | 'retakea' | 'retakeb' | 'save' | 'blank'

/** What each side can start from, in the order the builder lists them. Names are English: callers translate. */
export const STARTERS: Record<0 | 1, Array<{ kind: StarterKind; name: string }>> = {
  0: [
    { kind: 'a', name: 'A execute' },
    { kind: 'b', name: 'B execute' },
    { kind: 'mid', name: 'Mid control' },
    { kind: 'rusha', name: 'Rush A' },
    { kind: 'rushb', name: 'Rush B' },
    { kind: 'default', name: 'Default' },
    { kind: 'save', name: 'Save' },
    { kind: 'blank', name: 'Blank' },
  ],
  1: [
    { kind: 'default', name: 'Default' },
    { kind: 'retakea', name: 'Retake A' },
    { kind: 'retakeb', name: 'Retake B' },
    { kind: 'save', name: 'Save' },
    { kind: 'blank', name: 'Blank' },
  ],
}

const RETAKE = (site: string): string[] => [`0f Flash ${site} site`, `1f Flash ${site} site`, `1s Smoke cross to ${site}`, `2m Molotov ${site} default plant`, `3f Flash for the entry`, `4f Flash for the AWP`]

/** A fresh plan of that kind for the map and side, named `name` (already translated). */
export function starterPlan(map: string, side: 0 | 1, kind: StarterKind, name: string): Plan {
  const m = MAPS[map]
  const spec = (g: string[]): Spec => ({ n: name, g })
  const t = (i: number) => m?.t[i]?.g ?? []
  let plan: Plan
  switch (kind) {
    case 'a':
      plan = build(0, spec(t(1)))
      break
    case 'b':
      plan = build(0, spec(t(2)))
      break
    case 'mid':
      // The default's utility, thrown by the middle three; entry and AWP hold.
      plan = build(0, spec(t(0).filter((l) => '123'.includes(l[0]))))
      break
    case 'rusha':
      plan = build(0, spec(t(1)), { keep: 'fm' })
      break
    case 'rushb':
      plan = build(0, spec(t(2)), { keep: 'fm' })
      break
    case 'retakea':
      plan = build(1, spec(RETAKE('A')))
      break
    case 'retakeb':
      plan = build(1, spec(RETAKE('B')))
      break
    case 'save':
      plan = build(side, spec([]), { buy: false })
      break
    case 'blank':
      plan = build(side, spec([]))
      break
    default:
      plan = build(side, spec(side === 1 ? (m?.ct.g ?? []) : t(0)))
  }
  return { ...plan, s: kind === 'retakea' || kind === 'retakeb' ? 1 : kind === 'a' || kind === 'b' || kind === 'mid' || kind === 'rusha' || kind === 'rushb' ? 0 : side }
}
