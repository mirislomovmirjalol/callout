// What the web can tell about the device, written onto <html> for CSS (ui/frame.css, ui/tray.css) and kept in a store
// for components. Never a device name: only facts the page can observe.
//
//   data-standalone            runs as a Home Screen or installed app (no browser controls around the page)
//   data-rail="right|left"     an iPhone Duo control rail on that edge, ours to use. Only in a Home Screen app: in
//                              Safari or any other browser the rail holds the browser's own buttons and lies outside
//                              the page, so the attribute is never set there and nothing of ours goes near it.
//   --rail-w, --rail-r, --rail-l   the rail's width (its side's safe-area inset), 0 on the other side
//   --rail-reserve             the top of the rail kept clear: the camera and the status glyphs take about 174 pt,
//                              and a Live Activity stretches the Dynamic Island down and pushes the glyphs lower. No web
//                              API reports where they end, so a generous band is kept and our controls stay below it.
//   --screen-r                 the display's corner radius (known iPhones), for trays concentric with the screen
//   data-posture="folded"      Device Posture API: book or laptop pose
//   data-segments="h2|v2"      Viewport Segments API: two panes side by side, or stacked
//   --accent                   your own colour (the look you picked), worn by toggles, sliders and focus rings
//
// Test hooks, for screenshots without the hardware: ?standalone=1 and ?rail=right|left (kept for the tab's session).
import { useSyncExternalStore } from 'react'
import tokens from '@shared/tokens.json'
import { createStore } from './store'
import { safeInsets } from './layout'
import { getMyColor, subscribeMyColor } from './me'

export type Rail = 'right' | 'left' | null
export interface DeviceState {
  standalone: boolean
  rail: Rail
  railWidth: number
  posture: 'folded' | 'continuous'
  segments: 'h2' | 'v2' | null
}

const root = document.documentElement

function flag(name: string): string | null {
  try {
    const q = new URLSearchParams(location.search).get(name)
    if (q !== null) sessionStorage.setItem(`callout.debug.${name}`, q)
    return sessionStorage.getItem(`callout.debug.${name}`)
  } catch {
    return null
  }
}

const STANDALONE_Q = ['(display-mode: standalone)', '(display-mode: fullscreen)', '(display-mode: window-controls-overlay)']
function isStandalone(): boolean {
  if (flag('standalone') === '1') return true
  const nav = navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true || STANDALONE_Q.some((q) => matchMedia(q).matches)
}

/** Display corner radii in CSS px, by the screen's short and long side. Phones with a home button have square corners. */
const RADII: Record<string, number | ((dpr: number) => number)> = {
  '320x568': 0,
  '375x667': 0,
  '414x736': 0,
  '375x812': 39,
  '360x780': 44,
  '414x896': (dpr) => (dpr >= 3 ? 39 : 41.5),
  '390x844': 47.33,
  '428x926': 53.33,
  '393x852': 55,
  '430x932': 55,
  '402x874': 62,
  '420x912': 62,
  '440x956': 62,
  // iPhone Duo: the cover display has small corners on the hinge side and 59 on the other; the inner display 55.
  '466x678': 8,
  '669x951': 55,
}

function screenRadius(): number | null {
  const s = window.screen
  if (!s) return null
  const a = Math.min(s.width, s.height)
  const b = Math.max(s.width, s.height)
  const r = RADII[`${a}x${b}`]
  if (r === undefined) return null
  return typeof r === 'function' ? r(window.devicePixelRatio || 1) : r
}

function readRail(standalone: boolean, insets: { r: number; l: number }): Rail {
  const forced = flag('rail')
  if (forced === 'right' || forced === 'left') return forced
  if (!standalone) return null
  if (insets.r >= 60 && insets.l <= 24) return 'right'
  if (insets.l >= 60 && insets.r <= 24) return 'left'
  return null
}

type Posture = { type: 'folded' | 'continuous'; addEventListener?: (t: 'change', f: () => void) => void }
const posture = (): Posture | undefined => (navigator as Navigator & { devicePosture?: Posture }).devicePosture

function readSegments(): DeviceState['segments'] {
  try {
    if (matchMedia('(horizontal-viewport-segments: 2)').matches) return 'h2'
    if (matchMedia('(vertical-viewport-segments: 2)').matches) return 'v2'
  } catch {
    // older engines throw on unknown media features in some builds
  }
  return null
}

export const deviceStore = createStore<DeviceState>({ standalone: false, rail: null, railWidth: 0, posture: 'continuous', segments: null })

function apply() {
  const standalone = isStandalone()
  const insets = safeInsets()
  const rail = readRail(standalone, insets)
  // A forced rail in a test without faked insets still gets the Duo's width.
  const railWidth = rail ? Math.max(rail === 'right' ? insets.r : insets.l, 84) : 0
  const p = posture()?.type === 'folded' ? 'folded' : 'continuous'
  const segments = readSegments()

  root.toggleAttribute('data-standalone', standalone)
  if (rail) root.dataset.rail = rail
  else delete root.dataset.rail
  root.style.setProperty('--rail-w', `${railWidth}px`)
  root.style.setProperty('--rail-r', rail === 'right' ? `${railWidth}px` : '0px')
  root.style.setProperty('--rail-l', rail === 'left' ? `${railWidth}px` : '0px')
  // About 174 pt for the camera and status glyphs, more for a Live Activity; less on a short (sideways) screen.
  root.style.setProperty('--rail-reserve', rail ? 'clamp(176px, 252px, 44dvh)' : '0px')
  // A forced rail (tests) also needs the inset on that side, or the content would run under it.
  if (rail && (rail === 'right' ? insets.r : insets.l) < railWidth) root.style.setProperty(rail === 'right' ? '--safe-r' : '--safe-l', `${railWidth}px`)
  const r = screenRadius()
  if (r !== null) root.style.setProperty('--screen-r', `${r}px`)
  else root.style.removeProperty('--screen-r')
  if (p === 'folded') root.dataset.posture = 'folded'
  else delete root.dataset.posture
  if (segments) root.dataset.segments = segments
  else delete root.dataset.segments

  deviceStore.patch({ standalone, rail, railWidth, posture: p, segments })
}

/** Your colour as the accent. Graphite would vanish on black, so it borrows a neutral grey. */
function applyAccent() {
  const i = getMyColor()
  const hex = tokens.people[i] ?? tokens.people[0]
  const accent = hex.toUpperCase() === '#2B2B2E' ? '#8E8E93' : hex
  root.style.setProperty('--accent', accent)
}

let raf = 0
const schedule = () => {
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(apply)
}

apply()
applyAccent()
subscribeMyColor(applyAccent)
window.addEventListener('resize', schedule)
window.addEventListener('orientationchange', schedule)
for (const q of STANDALONE_Q) matchMedia(q).addEventListener?.('change', schedule)
posture()?.addEventListener?.('change', schedule)
try {
  matchMedia('(horizontal-viewport-segments: 2)').addEventListener('change', schedule)
  matchMedia('(vertical-viewport-segments: 2)').addEventListener('change', schedule)
} catch {
  // not supported
}

export const device = () => deviceStore.get()
export function useDevice<T>(select: (s: DeviceState) => T): T {
  return useSyncExternalStore(deviceStore.subscribe, () => select(deviceStore.get()))
}
/** The Duo rail this page owns, or null. */
export const useRail = (): Rail => useDevice((s) => s.rail)
