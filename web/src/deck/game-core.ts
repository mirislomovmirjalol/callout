// The pure parts of the phone's Game tab: map transform, replay, bomb clock, money. No React, no DOM.
import type { DeckGameState, GamePos, GameMe } from '../lib/game-types.ts'
import type { MapDef } from './maps/types.ts'
import { offsetFilter } from '../lib/clock-sync.ts'
import { nadeView, type NadePhase } from '../lib/nades-core.ts'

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

// ---------- clocks, round history, edge cues ----------

const offsets = new WeakMap<object, number>()
const pcOffset = offsetFilter()
/** ms to add to a PC time to get this phone's time. Measured once per state the PC sent (`now` is the PC's clock at the moment it built it); 0 for an older PC. */
export function clockOffset(game: Pick<DeckGameState, 'now'> & { rx?: number }, localNow = Date.now()): number {
  if (typeof game.now !== 'number') return 0
  let o = offsets.get(game)
  if (o === undefined) {
    // `rx`: when the phone received this state (set in client.ts). Without it, now is the best guess.
    // The fastest state of the last minute tells the true PC-to-phone offset; slower ones only add their delay.
    o = pcOffset.add((game.rx ?? localNow) - game.now, game.rx ?? localNow)
    offsets.set(game, o)
  }
  return o
}

export type RoundReason = 'elim' | 'bomb' | 'defuse' | 'time' | 'other'
export interface HistoryCell {
  side: 'CT' | 'T'
  reason: RoundReason
  /** The round was won by my team. */
  mine: boolean
}

/** The round history strip: one cell per round, oldest first, from the game's own names ("ct_win_defuse"). */
export function historyCells(history: string[] | undefined, team: GameMe['team']): HistoryCell[] {
  const out: HistoryCell[] = []
  for (const h of history ?? []) {
    const side = h.startsWith('ct_') ? 'CT' : h.startsWith('t_') ? 'T' : null
    if (!side) continue
    const reason: RoundReason = h.endsWith('elimination') ? 'elim' : h.endsWith('bomb') ? 'bomb' : h.endsWith('defuse') ? 'defuse' : h.endsWith('time') ? 'time' : 'other'
    out.push({ side, reason, mine: side === team })
  }
  return out
}

export interface NadeChip {
  id: string
  kind: 'smoke' | 'molotov' | 'flash' | 'he'
  color: number
  me: boolean
  phase: NadePhase
  left: number
}

/** The live grenades with their phase at phone time `now`, the ones ending soonest first. */
export function nadeChips(game: DeckGameState, now: number): NadeChip[] {
  const off = clockOffset(game)
  return (game.nades ?? [])
    .map((n) => ({ id: n.id, kind: n.kind, color: n.color, me: n.me, ...nadeView({ kind: n.kind, at: n.at + off }, now) }))
    .filter((c) => c.phase !== 'gone')
    .sort((a, b) => a.left - b.left)
}

export interface EdgeCue {
  kind: 'bomb' | 'molotov' | 'smoke' | 'round' | 'none'
  /** Milliseconds of one pulse; shorter as the bomb gets closer. */
  period: number
  /** The extra hard flash at the defuse cut-off (CTs), for a moment after it is crossed. */
  hard: boolean
}
const NONE: EdgeCue = { kind: 'none', period: 1000, hard: false }

/** Seconds of bomb left, with the cut-off for a CT with / without a kit. */
export const DEFUSE_CUTOFF = { kit: 5, noKit: 10 }
export const HARD_MS = 600
export const ROUND_WARN = 10

/** Which border pulse is on now (phone time). The highest priority wins: bomb, molotov, smoke, round clock. */
export function edgeCue(game: DeckGameState, now: number): EdgeCue {
  const off = clockOffset(game)
  const bomb = game.bomb
  if (bomb && bomb.state === 'planted') {
    const left = (bomb.blowsAt + off - now) / 1000
    if (left > 0 && left <= 10) {
      const period = left > 7 ? 1000 : left > 5 ? 800 : left > 3 ? 600 : left > 1.5 ? 400 : 250
      const cut = game.me.defuseKit ? DEFUSE_CUTOFF.kit : DEFUSE_CUTOFF.noKit
      const since = (cut - left) * 1000
      return { kind: 'bomb', period, hard: game.me.team === 'CT' && game.me.alive && since >= 0 && since < HARD_MS }
    }
  }
  const chips = nadeChips(game, now).filter((c) => c.phase === 'fading')
  if (chips.some((c) => c.kind === 'molotov')) return { kind: 'molotov', period: 500, hard: false }
  if (chips.some((c) => c.kind === 'smoke')) return { kind: 'smoke', period: 700, hard: false }
  const clock = game.clock
  if (clock && clock.phase === 'live' && clock.endsAt !== null && !(bomb && bomb.state === 'planted')) {
    const left = (clock.endsAt + off - now) / 1000
    if (left > 0 && left <= ROUND_WARN) return { kind: 'round', period: 900, hard: false }
  }
  return NONE
}

// ---------- what my money buys ----------

export interface BuyItem {
  /** Shop name, English (guns stay as players say them; the rest goes through t() where it is shown). */
  name: string
  p: number
}

/**
 * What `money` buys the way most players spend it: a gun, then armor, then a kit (CT), then grenades (smoke, flash,
 * fire, flash). Prices are the game's. `left` is what stays in the pocket.
 */
export function affordable(money: number, team: GameMe['team']): { items: BuyItem[]; left: number } {
  const ct = team === 'CT'
  const rifle: BuyItem = ct ? { name: 'M4A1-S', p: 2900 } : { name: 'AK-47', p: 2700 }
  const smg: BuyItem = ct ? { name: 'MP9', p: 1250 } : { name: 'MAC-10', p: 1050 }
  const helmet: BuyItem = { name: 'Kevlar+Helmet', p: 1000 }
  const vest: BuyItem = { name: 'Kevlar', p: 650 }
  let left = Math.max(0, money)
  const items: BuyItem[] = []
  const take = (it: BuyItem) => {
    items.push(it)
    left -= it.p
  }
  if (left >= rifle.p + helmet.p) [rifle, helmet].forEach(take)
  else if (left >= rifle.p + vest.p) [rifle, vest].forEach(take)
  else if (left >= smg.p + vest.p) [smg, vest].forEach(take)
  else if (left >= vest.p + 400) take(vest)
  if (ct && items[0] === rifle && left >= 400) take({ name: 'Defuse kit', p: 400 })
  const fire: BuyItem = ct ? { name: 'Incendiary', p: 500 } : { name: 'Molotov', p: 400 }
  for (const n of [{ name: 'Smoke', p: 300 }, { name: 'Flash', p: 200 }, fire, { name: 'Flash', p: 200 }]) if (left >= n.p) take(n)
  return { items, left }
}
