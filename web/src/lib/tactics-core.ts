// Pure parts of the tactics board: strokes in the 1024 grid of the radar, thinning, drawing paths, eraser hits.
// No React, no DOM, so it can run in node tests.

export const GRID = 1024
/** White, yellow, red, blue, green: all readable on the radar. */
export const COLORS = ['#ffffff', '#ffd60a', '#ff3b47', '#2f9bff', '#2ee66b'] as const
export const STROKE_W = 7
/** Points closer than this to the last one are dropped. */
export const MIN_STEP = 4
export const MAX_POINTS = 400
export const PEN = 0
export const ARROW = 1

export interface Stroke {
  id: string
  /** 0 pen, 1 arrow (two points). */
  k: 0 | 1
  /** Index into COLORS. */
  c: number
  /** x,y,x,y,... integers in 0..1024. */
  p: number[]
}

export function newId(): string {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789'
  let s = ''
  for (let i = 0; i < 12; i++) s += a[Math.floor(Math.random() * a.length)]
  return s
}

const clamp = (n: number) => Math.max(0, Math.min(GRID, Math.round(n)))

/** Appends a point (rounded, kept inside the grid) unless it is within MIN_STEP of the last one or the stroke is full. */
export function addPoint(p: number[], x: number, y: number): boolean {
  if (p.length >= MAX_POINTS * 2) return false
  x = clamp(x)
  y = clamp(y)
  const n = p.length
  if (n >= 2 && Math.hypot(x - p[n - 2], y - p[n - 1]) < MIN_STEP) return false
  p.push(x, y)
  return true
}

/** The board key for a map and floor: "de_nuke", "de_nuke_lower". Letters, digits and underscores only. */
export function boardKey(mapId: string, floor: 'upper' | 'lower'): string {
  const id = mapId.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 16) || 'grid'
  return floor === 'lower' ? `${id}_lower` : id
}

/** SVG path of a pen stroke: straight for 1-2 points, otherwise quadratic curves through the midpoints (smooth). */
export function penPath(p: number[]): string {
  const n = p.length / 2
  if (n === 0) return ''
  if (n === 1) return `M${p[0]} ${p[1]}h.1`
  if (n === 2) return `M${p[0]} ${p[1]}L${p[2]} ${p[3]}`
  let d = `M${p[0]} ${p[1]}`
  for (let i = 1; i < n - 1; i++) {
    const mx = (p[i * 2] + p[i * 2 + 2]) / 2
    const my = (p[i * 2 + 1] + p[i * 2 + 3]) / 2
    d += `Q${p[i * 2]} ${p[i * 2 + 1]} ${+mx.toFixed(1)} ${+my.toFixed(1)}`
  }
  return d + `L${p[n * 2 - 2]} ${p[n * 2 - 1]}`
}

/** Arrow: the shaft ends where the head starts, and the head is a triangle `[x1,y1,x2,y2,x3,y3]`. */
export function arrowParts(p: number[]): { shaft: [number, number, number, number]; head: number[] } | null {
  if (p.length < 4) return null
  const x0 = p[0], y0 = p[1], x1 = p[p.length - 2], y1 = p[p.length - 1]
  const len = Math.hypot(x1 - x0, y1 - y0)
  if (len < 1) return null
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len
  const hl = Math.min(34, len * 0.6), hw = hl * 0.55
  const bx = x1 - ux * hl, by = y1 - uy * hl
  return { shaft: [x0, y0, bx, by], head: [x1, y1, bx - uy * hw, by + ux * hw, bx + uy * hw, by - ux * hw].map((n) => +n.toFixed(1)) }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay
  const l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Is the point within `r` grid units of the stroke? */
export function hits(s: Stroke, x: number, y: number, r: number): boolean {
  const p = s.p
  if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= r
  for (let i = 0; i + 3 < p.length; i += 2) if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= r) return true
  return false
}

/** The newest stroke under the point, or undefined. */
export function strokeAt(list: Stroke[], x: number, y: number, r: number): Stroke | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (hits(list[i], x, y, r)) return list[i]
  return undefined
}
