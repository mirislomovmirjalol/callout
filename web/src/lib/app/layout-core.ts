// Which layout the window has. Pure, no DOM: the same function runs in node tests, in the inline script in
// index.html (vite-tokens.ts writes its source there) and in lib/app/layout.ts.

export type Layout = 'side' | 'compact' | 'regular' | 'wide'

/**
 * side     height under 480 and width 480 or more: a phone on its side, the closed Duo on its side
 * compact  under 600 wide: phones, the closed Duo upright
 * wide     900 and up: the open Duo on its side, iPads on their side, laptops
 * regular  the rest: the open Duo upright, iPads upright
 */
export function classify(width: number, height: number): Layout {
  if (height < 480 && width >= 480) return 'side'
  if (width < 600) return 'compact'
  if (width >= 900) return 'wide'
  return 'regular'
}

/**
 * Two marks on top of the layout (SPEC-room-v2, Layout per size):
 * short  under 620 high: the room card and the mic check get smaller
 * big    a wide window 1100 or more across: the chat panel keeps 360, the room stays at most 880 wide
 * Plain on purpose: index.html runs its source before first paint (vite-tokens.ts).
 */
export function marks(layout: Layout, width: number, height: number): { short: boolean; big: boolean } {
  return { short: height < 620, big: layout === 'wide' && width >= 1100 }
}

/** A keyboard only takes height away. While a text field has focus and only the height shrank, keep what we had. */
export function nextLayout(prev: Layout | null, was: { w: number; h: number } | null, width: number, height: number, typing: boolean): Layout {
  if (prev && was && typing && width === was.w && height < was.h) return prev
  return classify(width, height)
}
