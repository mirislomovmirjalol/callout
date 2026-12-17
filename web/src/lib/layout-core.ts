// Which layout the window has. Pure, no DOM: the same function runs in node tests, in the inline script in
// index.html (vite-tokens.ts writes its source there) and in lib/layout.ts.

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

/** A keyboard only takes height away. While a text field has focus and only the height shrank, keep what we had. */
export function nextLayout(prev: Layout | null, was: { w: number; h: number } | null, width: number, height: number, typing: boolean): Layout {
  if (prev && was && typing && width === was.w && height < was.h) return prev
  return classify(width, height)
}
