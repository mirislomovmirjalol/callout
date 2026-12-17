// How big the circles are and where they go, so that everybody fits with their name. Pure, no DOM.

export interface FitInput {
  /** People shown, you included. */
  n: number
  /** The box the people may use. */
  w: number
  h: number
  /** Largest circle for this layout. */
  max: number
  min?: number
}

export interface Fit {
  size: number
  /** Width of one cell: the circle, or a little more so a name has room. */
  cell: number
  gap: number
  /** People in each row, top to bottom. */
  rows: number[]
  /** Size of the whole block. */
  width: number
  height: number
  /** Top left of each person's cell, relative to the block. */
  items: Array<{ x: number; y: number }>
  /** The smallest circle still does not fit: the area scrolls. */
  scroll: boolean
}

export const MIN_CIRCLE = 56
/** The name, and a line for "Muted" under it. */
export const LABEL = 52
const MIN_CELL = 72

export const gapFor = (size: number) => Math.min(48, Math.max(16, Math.round(size / 3)))

/** Rows that stay balanced: 4 people in 2 rows are 2 and 2, 5 are 3 and 2, 10 in 3 rows are 4, 3 and 3. */
export function balanced(n: number, rows: number): number[] {
  const base = Math.floor(n / rows)
  const extra = n % rows
  return Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0))
}

function build(size: number, rows: number[], scroll: boolean): Fit {
  const gap = gapFor(size)
  const cell = Math.max(size, MIN_CELL)
  const widest = Math.max(...rows)
  const width = widest * cell + (widest - 1) * gap
  const height = rows.length * (size + LABEL) + (rows.length - 1) * gap
  const items: Fit['items'] = []
  rows.forEach((count, r) => {
    const rowW = count * cell + (count - 1) * gap
    const x0 = (width - rowW) / 2
    for (let i = 0; i < count; i++) items.push({ x: x0 + i * (cell + gap), y: r * (size + LABEL + gap) })
  })
  return { size, cell, gap, rows, width, height, items, scroll }
}

export function fitPeople({ n, w, h, max, min = MIN_CIRCLE }: FitInput): Fit {
  n = Math.max(1, n)
  for (let size = max; size >= min; size--) {
    const gap = gapFor(size)
    const cell = Math.max(size, MIN_CELL)
    for (let rows = 1; rows <= n; rows++) {
      const widest = Math.ceil(n / rows)
      const needW = widest * cell + (widest - 1) * gap
      const needH = rows * (size + LABEL) + (rows - 1) * gap
      if (needW <= w && needH <= h) return build(size, balanced(n, rows), false)
    }
  }
  // Not even the smallest circle fits: as many columns as the width allows, and the area scrolls.
  const gap = gapFor(min)
  const cell = Math.max(min, MIN_CELL)
  const cols = Math.max(1, Math.min(n, Math.floor((w + gap) / (cell + gap))))
  return build(min, balanced(n, Math.ceil(n / cols)), true)
}
