// The one place that knows the window's layout. It sets data-layout and data-input on <html> (the inline script in
// index.html does it before first paint), and everything else, CSS and components, reads those.
import { useSyncExternalStore } from 'react'
import { createStore } from './store'
import { nextLayout, type Layout } from './layout-core'

export type { Layout } from './layout-core'
export type InputKind = 'mouse' | 'touch'

const root = document.documentElement
const MOUSE = '(hover: hover) and (pointer: fine)'

const read = (): Layout => (root.dataset.layout as Layout | undefined) ?? 'compact'
const readInput = (): InputKind => (root.dataset.input === 'mouse' ? 'mouse' : 'touch')

export const layoutStore = createStore<{ layout: Layout; input: InputKind; width: number; height: number }>({
  layout: read(),
  input: readInput(),
  width: window.innerWidth,
  height: window.innerHeight,
})

let was = { w: window.innerWidth, h: window.innerHeight }
const typing = () => {
  const a = document.activeElement
  return a instanceof HTMLElement && (a.isContentEditable || (a instanceof HTMLInputElement && !/^(button|checkbox|radio|range|submit|reset|file|color)$/.test(a.type)) || a instanceof HTMLTextAreaElement)
}

function apply() {
  const w = window.innerWidth
  const h = window.innerHeight
  const layout = nextLayout(layoutStore.get().layout, was, w, h, typing())
  was = { w, h }
  const input: InputKind = matchMedia(MOUSE).matches ? 'mouse' : 'touch'
  root.dataset.layout = layout
  root.dataset.input = input
  layoutStore.patch({ layout, input, width: w, height: h })
}

apply()
window.addEventListener('resize', apply)
window.addEventListener('orientationchange', apply)
matchMedia(MOUSE).addEventListener('change', apply)

export const layout = (): Layout => layoutStore.get().layout
export const inputKind = (): InputKind => layoutStore.get().input
export const useLayout = (): Layout => useSyncExternalStore(layoutStore.subscribe, () => layoutStore.get().layout)
export const useInput = (): InputKind => useSyncExternalStore(layoutStore.subscribe, () => layoutStore.get().input)

/** The safe areas in px, from the CSS variables (so tests can fake them). */
export function safeInsets(): { t: number; r: number; b: number; l: number } {
  const p = document.createElement('div')
  p.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--safe-t) var(--safe-r) var(--safe-b) var(--safe-l)'
  root.appendChild(p)
  const s = getComputedStyle(p)
  const out = { t: parseFloat(s.paddingTop) || 0, r: parseFloat(s.paddingRight) || 0, b: parseFloat(s.paddingBottom) || 0, l: parseFloat(s.paddingLeft) || 0 }
  p.remove()
  return out
}
