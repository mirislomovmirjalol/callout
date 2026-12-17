// The pure parts of the phone's Game tab: map transform, replay, bomb clock, money. No React, no DOM.
import type { DeckGameState, GamePos, GameMe } from '../lib/game-types.ts'
import type { MapDef } from './maps/types.ts'

/** The one place the phone reads the game from DeckState. The PC sends `DeckGameState`; an older PC sends the old strip, which is ignored. */
export function gameOf(st: { game?: unknown } | null | undefined): DeckGameState | null {
  const g = st?.game as unknown as DeckGameState | null | undefined
  return g && typeof g === 'object' && 'me' in g && g.me ? g : null
}

/** Game coordinates to the 1024 grid of a map. */
export function toPx(m: Pick<MapDef, 'posX' | 'posY' | 'scale'>, x: number, y: number): [number, number] {
  return [(x - m.posX) / m.scale, (m.posY - y) / m.scale]
}

/** A map without an overview: scale and shift so every point sits inside the grid with a margin. */
export function fitTransform(points: { x: number; y: number }[]): Pick<MapDef, 'posX' | 'posY' | 'scale'> {
  if (points.length === 0) return { posX: -1000, posY: 1000, scale: 2 }
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const span = Math.max(maxX - minX, maxY - minY, 800)
  const scale = span / 800
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  return { posX: cx - 512 * scale, posY: cy + 512 * scale, scale }
}

/** Keep an angle continuous (degrees): the next value on the same turn as the previous one, so a CSS rotation takes the short way. */
export function unwrapAngle(prev: number, next: number): number {
  let d = (next - prev) % 360
  if (d > 180) d -= 360
  if (d < -180) d += 360
  return prev + d
}

/** Where a trail was at time `at` (ms): between the two samples around it, held at the ends. */
export function posAt(trail: GamePos[], at: number): GamePos | null {
  if (trail.length === 0) return null
  if (at <= trail[0].at) return trail[0]
  const last = trail[trail.length - 1]
  if (at >= last.at) return last
  for (let i = 1; i < trail.length; i++) {
    const b = trail[i]
    if (b.at < at) continue
    const a = trail[i - 1]
    const k = b.at === a.at ? 1 : (at - a.at) / (b.at - a.at)
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + (unwrapAngle(a.yaw, b.yaw) - a.yaw) * k, at }
  }
  return last
}

/** The samples up to `at`, then the interpolated point itself: the trail as far as the replay has come. */
export function trailUntil(trail: GamePos[], at: number): GamePos[] {
  const head = trail.filter((p) => p.at <= at)
  const cur = posAt(trail, at)
  return cur && (head.length === 0 || head[head.length - 1].at < at) ? [...head, cur] : head
}

export const REPLAY_MS = 10_000

/** The window a replay covers: the last 10 s of whatever trails there are. */
export function replayWindow(trails: GamePos[][]): { from: number; to: number } | null {
  const ends = trails.filter((t) => t.length > 0).map((t) => t[t.length - 1].at)
  if (ends.length === 0) return null
  const to = Math.max(...ends)
  return { from: to - REPLAY_MS, to }
}

// ---------- bomb ----------
export const BOMB_MS = 40_000

export interface BombView {
  state: 'planted' | 'defused' | 'exploded'
  /** Seconds left, 0 when it is over. */
  left: number
  /** 1 at the plant, 0 at the blast. */
  frac: number
  /** Where the 10 s and 5 s marks sit on the bar (fraction of the bar left). */
  marks: [number, number]
  hint: string
}

/** What the timer shows at `now` (local ms). `bomb` is the phone's own clock: plantedAt and blowsAt in local ms. */
export function bombView(bomb: { plantedAt: number; blowsAt: number; state: 'planted' | 'defused' | 'exploded' }, now: number): BombView {
  const total = Math.max(1, bomb.blowsAt - bomb.plantedAt)
  const left = Math.max(0, (bomb.blowsAt - now) / 1000)
  const state = bomb.state === 'planted' && left <= 0 ? 'exploded' : bomb.state
  const hint = state !== 'planted' ? '' : left <= 5 ? 'Kit: start now' : left <= 10 ? 'No kit: start now' : ''
  return { state, left, frac: Math.min(1, (left * 1000) / total), marks: [10_000 / total, 5_000 / total], hint }
}

// ---------- money ----------
export const WIN_REWARD = 3250
export const LOSS_BASE = 1400
export const LOSS_STEP = 500
export const LOSS_MAX = 3400
export const MONEY_CAP = 16000

/** Rounds my team lost in a row, newest first, from the last winners ("CT" | "T", oldest first). */
export function lossStreak(wins: GameMe['wins'], team: GameMe['team']): number {
  if (!team) return 0
  let n = 0
  for (let i = wins.length - 1; i >= 0 && wins[i] !== team; i--) n++
  return n
}

/** What losing the round I am in pays: 1400 after a win, then +500 for each loss before it, up to 3400. */
export function lossBonus(streak: number): number {
  return Math.min(LOSS_MAX, LOSS_BASE + LOSS_STEP * Math.max(0, streak))
}

/** The least money I will have next round, kill rewards ignored. */
export function nextRound(me: Pick<GameMe, 'money' | 'wins' | 'team'>): { win: number; lose: number } {
  return {
    win: Math.min(MONEY_CAP, me.money + WIN_REWARD),
    lose: Math.min(MONEY_CAP, me.money + lossBonus(lossStreak(me.wins, me.team))),
  }
}

export type BuyCall = 'Full buy' | 'Force' | 'Eco'

/** The squad's call from the average money now: full buy from 4000; force from 2500 when losing again would still pay little (under 2400); else save. */
export function buyCall(moneys: number[], bonusIfLose: number): BuyCall {
  if (moneys.length === 0) return 'Eco'
  const avg = moneys.reduce((a, b) => a + b, 0) / moneys.length
  if (avg >= 4000) return 'Full buy'
  if (avg >= 2500 && bonusIfLose < 2400) return 'Force'
  return 'Eco'
}

/** "ak47" to "AK-47" style names for the few the phone knows; the rest are shown as they come. */
const GUNS: Record<string, string> = {
  ak47: 'AK-47', m4a1: 'M4A1', m4a1_silencer: 'M4A1-S', awp: 'AWP', famas: 'FAMAS', galilar: 'Galil', aug: 'AUG', sg556: 'SG 553',
  ssg08: 'Scout', mac10: 'MAC-10', mp9: 'MP9', mp7: 'MP7', mp5sd: 'MP5', ump45: 'UMP', p90: 'P90', bizon: 'Bizon', nova: 'Nova',
  xm1014: 'XM1014', mag7: 'MAG-7', sawedoff: 'Sawed-Off', m249: 'M249', negev: 'Negev', usp_silencer: 'USP-S', hkp2000: 'P2000',
  glock: 'Glock', p250: 'P250', fiveseven: 'Five-SeveN', tec9: 'Tec-9', cz75a: 'CZ75', deagle: 'Deagle', elite: 'Dualies',
  revolver: 'R8', g3sg1: 'G3SG1', scar20: 'SCAR-20', knife: 'Knife', taser: 'Zeus', c4: 'C4',
  hegrenade: 'HE', flashbang: 'Flash', smokegrenade: 'Smoke', molotov: 'Molotov', incgrenade: 'Incendiary', decoy: 'Decoy',
}
export const gunName = (s: string): string => (s ? GUNS[s.replace(/^weapon_/, '')] ?? s.replace(/^weapon_/, '') : '')

/** Grenade names with counts: ["flashbang","flashbang","smokegrenade"] to "Flash x2, Smoke". */
export function grenadeList(g: string[]): { name: string; n: number }[] {
  const counts = new Map<string, number>()
  for (const k of g) counts.set(k, (counts.get(k) ?? 0) + 1)
  return [...counts].map(([k, n]) => ({ name: gunName(k), n }))
}
