// Where the tray goes: the control it opens from, the kind of input, the window's edges and the scroll fades.
import { device } from '@/lib/app/device'
import { keyboardInset } from '@/lib/app/keyboard'
import { inputKind, layout, safeInsets } from '@/lib/app/layout'

/** The control a tray was asked for from: the last thing pressed, or the focused control when a key did it. A
    shortcut key or a timer opens it with nothing to point at. */
const ANCHORABLE = 'button,a[href],[role=button],[role=tab],[role=menuitem],summary,[tabindex]:not([tabindex="-1"])'
let lastInput: { el: HTMLElement | null; t: number } = { el: null, t: 0 }
/** What the last input of any kind was, even inside the tray: a tray that a key opens or closes has no motion. */
let lastKind: { key: boolean; t: number } = { key: false, t: 0 }
export const byKey = () => lastKind.key && performance.now() - lastKind.t < 1500
export function trackInput() {
  const own = (n: Element) => !!n.closest('.ui-tray,.ui-scrim')
  const down = (ev: PointerEvent) => {
    lastKind = { key: false, t: performance.now() }
    const tg = ev.target
    if (!(tg instanceof Element) || own(tg)) return
    lastInput = { el: tg.closest<HTMLElement>(ANCHORABLE), t: performance.now() }
  }
  const key = (ev: KeyboardEvent) => {
    lastKind = { key: true, t: performance.now() }
    const a = document.activeElement
    if (a instanceof Element && own(a)) return
    const press = ev.key === 'Enter' || ev.key === ' '
    lastInput = { el: press && a instanceof HTMLElement && a.matches(ANCHORABLE) ? a : null, t: performance.now() }
  }
  document.addEventListener('pointerdown', down, true)
  document.addEventListener('keydown', key, true)
  return () => {
    document.removeEventListener('pointerdown', down, true)
    document.removeEventListener('keydown', key, true)
  }
}
export const autoAnchor = (): HTMLElement | null => (lastInput.el?.isConnected && performance.now() - lastInput.t < 1500 ? lastInput.el : null)

export const mouse = () => inputKind() === 'mouse'
/** A phone on its side: too short for a sheet from the bottom. */
export const landscapePhone = () => !mouse() && window.innerWidth > window.innerHeight && window.innerHeight < 520
/** A Home Screen app on a touch screen: the sheet rests 8 px from the display's bottom edge, its corners concentric with
    the display's, and the home indicator floats over its padding (ui/tray.css [data-edge]). In a browser tab the
    bottom of the page is the browser's toolbar, so the sheet keeps clear of the safe area instead. */
export const onEdge = () => !mouse() && device().standalone
export const ROOT = document.documentElement

/** The side a sideways sheet comes from: away from the Duo's rail, away from the camera cutout, else the right
    (where the thumb is). iOS reports the same inset on both sides in landscape, so its rotation tells the notch. */
export function sideEdge(): 'left' | 'right' {
  const rail = device().rail
  if (rail) return rail === 'right' ? 'left' : 'right'
  const sa = safeInsets()
  if (Math.abs(sa.l - sa.r) > 4) return sa.l < sa.r ? 'left' : 'right'
  return (window as Window & { orientation?: number }).orientation === -90 ? 'left' : 'right'
}

/** How far the tray's bottom edge is from the bottom of the window. A card sits above the dock; a sheet on the edge. */
export function bottomPx(): number {
  const sa = safeInsets()
  if (!mouse()) return keyboardInset() > 0 || onEdge() ? 8 : Math.max(8, sa.b)
  let b = Math.max(16, sa.b)
  const dock = document.querySelector('.dockwrap .dock')
  if (dock && layout() !== 'side') {
    const r = dock.getBoundingClientRect()
    if (r.height > 0 && r.top > 0) b = Math.max(b, window.innerHeight - r.top + 12)
  }
  return b
}
export const topPx = () => {
  const sa = safeInsets()
  return layout() === 'side' && inputKind() === 'touch' ? Math.max(8, sa.t) : Math.max(16, sa.t + 8)
}

/** The scroll fades: the top 16px fade once scrolled, the bottom 24px while there is more. */
export function fades(pane: HTMLElement | null | undefined) {
  if (!pane) return
  const top = pane.scrollTop > 1
  const more = pane.scrollHeight - pane.scrollTop - pane.clientHeight > 1
  if (top !== pane.hasAttribute('data-top')) pane.toggleAttribute('data-top', top)
  if (more !== pane.hasAttribute('data-more')) pane.toggleAttribute('data-more', more)
}
