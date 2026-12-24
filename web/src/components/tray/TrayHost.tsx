import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { t } from '@/lib/i18n'
import { OPEN, RESIZE, Spring, clamp, lerp, reducedMotion } from '@/lib/app/spring'
import type { StepDef } from './step-types'
import { keyboardInset, visibleHeight } from '@/lib/app/keyboard'
import { inputKind, layout, safeInsets } from '@/lib/app/layout'
import { panelStore } from '@/lib/room/panel'
import { device } from '@/lib/app/device'
import { useAccount } from '@/lib/account/account'
import { Sq } from '@/ui/kit'
import { SearchField, startMicCheck, warmDoctor } from '@/components/settings/settings-parts'
import { GROUP_STEP, OLD_STEPS } from '@/lib/app/settings-index'
import type { IconName } from '@/components/Icon'
import { registerTray, settingsSearch, trayState, type CloseOptions, type OpenOptions, type StepName, type StepParams } from './tray-store'

const OUT = 'cubic-bezier(.23,1,.32,1)'
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]),input:not([disabled]),[tabindex]:not([tabindex="-1"]),a[href],textarea:not([disabled])'

interface Entry {
  key: number
  name: StepName
  params: StepParams
}

type Steps = Record<StepName, StepDef>
let STEPS: Steps | null = null
let loading: Promise<Steps> | null = null
/** The step bodies pull in the call code, so they load on first use (or when the page is idle). */
export function loadSteps(): Promise<Steps> {
  loading ??= import('./steps').then((m) => {
    // The settings pages are their own chunk: fetch them a little later, off the critical path.
    window.setTimeout(m.warmSettings, 2500)
    return (STEPS = m.STEPS)
  })
  return loading
}

/**
 * The shapes the one tray takes:
 *   sheet   touch, upright or a tablet: a bottom sheet, drag down to close
 *   side    touch, a phone on its side: a full-height sheet from the side edge, swipe toward the edge to close
 *   pop     mouse, a small step: a popover beside the control that opened it
 *   card    mouse, a small step with nothing to point at (or no room beside it): a dialog in the middle
 *   window  mouse, settings and account: a centred window like System Settings, the sections down its left side
 */
type Mode = 'sheet' | 'side' | 'pop' | 'card' | 'window'
/** Scaled shapes fade and scale in place: their y runs from 0 (open) to 1 (gone). A sheet's y is px off its edge. */
const scaled = (m: Mode) => m === 'pop' || m === 'card' || m === 'window'

const POP_W = 360
/** Popovers, cards and windows open in 220 ms (ease-out) from .96, and close in 140 ms to .98 (SPEC-room-v2, Motion). A
    sheet opens on the OPEN spring and closes in 240 ms on the drawer curve. With reduced motion all of it is a 200 ms fade. */
const POP_IN_MS = 220
const POP_OUT_MS = 140
const SHEET_OUT_MS = 240
const FADE_MS = 200
const DRAWER = 'cubic-bezier(.32,.72,0,1)'
const CLOSE_SCALE = 0.98
/** Between a popover and its control: the arrow lives in it. */
const GAP = 10

/** Steps that open as a window on a desktop unless their definition says otherwise (StepDef.size). Everything else
    is small: a popover beside its control. */
const ACCOUNT_PAGES: StepName[] = ['account', 'profile', 'password', 'devices', 'friends']
const SMALL_SETTINGS: StepName[] = ['phone']
const settingsFamily = (n: StepName) => n === 'settings' || n.startsWith('settings.') || n === 'doctor' || n === 'phone' || n === 'moments.settings' || n === 'cs2'
function sizeOf(n: StepName): 'small' | 'window' {
  const own = STEPS?.[n]?.size
  if (own) return own
  return (settingsFamily(n) && !SMALL_SETTINGS.includes(n)) || ACCOUNT_PAGES.includes(n) ? 'window' : 'small'
}

/** The window's sidebar: "Check my mic", then My voice, What I hear, Delay and Alerts, then Account (while accounts
    exist; signed out it is the way in), App and Game tools. `gap` leaves some air above the first of a block. */
interface Section {
  name: StepName
  icon: IconName
  tint: string
  gap?: boolean
}
const CHECK: Section = { name: 'doctor', icon: 'wave', tint: 'var(--green)' }
const FIRST: Section[] = [
  { name: 'settings.voice', icon: 'mic', tint: 'var(--blue)', gap: true },
  { name: 'settings.hear', icon: 'headphones', tint: 'var(--teal)' },
  { name: 'settings.delay', icon: 'monitor', tint: 'var(--orange)' },
  { name: 'settings.alerts', icon: 'bell', tint: 'var(--red)' },
]
const APP: Section = { name: 'settings.app', icon: 'sliders', tint: 'var(--indigo)' }
const TOOLS: Section = { name: 'settings.tools', icon: 'star', tint: 'var(--gold)' }
function sections(available: boolean, signedIn: boolean): Section[] {
  const who: Section[] = available ? [{ name: signedIn ? 'account' : 'signin', icon: 'user', tint: 'var(--green)', gap: true }] : []
  return [CHECK, ...FIRST, ...who, who.length ? APP : { ...APP, gap: true }, TOOLS]
}
const GROUP_STEPS = new Set<string>(Object.values(GROUP_STEP))
/** The sidebar section a step belongs to: a group's page is its own, and the old step names, Save this place, the
    phone remote, CS2 and the recording settings belong to the group they now live in. */
function sectionOf(n: StepName): StepName | null {
  if (n === 'settings' || n === 'settings.place') return 'settings.voice'
  if (n === 'doctor') return 'doctor'
  if (n === 'phone') return 'settings.app'
  if (n === 'cs2' || n === 'moments.settings') return 'settings.tools'
  if (n in OLD_STEPS) return GROUP_STEP[OLD_STEPS[n].group] as StepName
  if (GROUP_STEPS.has(n)) return n === 'account' ? 'account' : n
  if (ACCOUNT_PAGES.includes(n)) return 'account'
  if (n === 'signin' || n === 'signin.phone') return 'signin'
  return null
}
/** A page of the window, like picking it in the sidebar: going there replaces what is shown instead of stacking on it. */
const isPage = (n: StepName) => n === 'settings' || n === 'settings.search' || n === 'doctor' || n === 'signin' || n in OLD_STEPS || GROUP_STEPS.has(n)

/** In the window "Settings" is its first page, My voice. */
const stepDef = (n: StepName, win: boolean): StepDef => STEPS![n === 'settings' && win ? 'settings.voice' : n]
/** The section a stack is in: the deepest entry that is one. */
function activeSection(stack: Entry[], list: Section[]): StepName | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const sec = sectionOf(stack[i].name)
    if (sec && list.some((x) => x.name === sec)) return sec
  }
  return null
}
const stepLabel = (n: StepName, p: StepParams = {}) => {
  if (!STEPS) return ''
  const step = stepDef(n, true)
  return step.title(p) || step.aria?.(p) || ''
}

/** The control a tray was asked for from: the last thing pressed, or the focused control when a key did it. A
    shortcut key or a timer opens it with nothing to point at. */
const ANCHORABLE = 'button,a[href],[role=button],[role=tab],[role=menuitem],summary,[tabindex]:not([tabindex="-1"])'
let lastInput: { el: HTMLElement | null; t: number } = { el: null, t: 0 }
/** What the last input of any kind was, even inside the tray: a tray that a key opens or closes has no motion. */
let lastKind: { key: boolean; t: number } = { key: false, t: 0 }
const byKey = () => lastKind.key && performance.now() - lastKind.t < 1500
function trackInput() {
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
const autoAnchor = (): HTMLElement | null => (lastInput.el?.isConnected && performance.now() - lastInput.t < 1500 ? lastInput.el : null)

const mouse = () => inputKind() === 'mouse'
/** A phone on its side: too short for a sheet from the bottom. */
const landscapePhone = () => !mouse() && window.innerWidth > window.innerHeight && window.innerHeight < 520
/** A Home Screen app on a touch screen: the sheet rests 8 px from the display's bottom edge, its corners concentric with
    the display's, and the home indicator floats over its padding (ui/tray.css [data-edge]). In a browser tab the
    bottom of the page is the browser's toolbar, so the sheet keeps clear of the safe area instead. */
const onEdge = () => !mouse() && device().standalone
const ROOT = document.documentElement

/** The side a sideways sheet comes from: away from the Duo's rail, away from the camera cutout, else the right
    (where the thumb is). iOS reports the same inset on both sides in landscape, so its rotation tells the notch. */
function sideEdge(): 'left' | 'right' {
  const rail = device().rail
  if (rail) return rail === 'right' ? 'left' : 'right'
  const sa = safeInsets()
  if (Math.abs(sa.l - sa.r) > 4) return sa.l < sa.r ? 'left' : 'right'
  return (window as Window & { orientation?: number }).orientation === -90 ? 'left' : 'right'
}

/** How far the tray's bottom edge is from the bottom of the window. A card sits above the dock; a sheet on the edge. */
function bottomPx(): number {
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
const topPx = () => {
  const sa = safeInsets()
  return layout() === 'side' && inputKind() === 'touch' ? Math.max(8, sa.t) : Math.max(16, sa.t + 8)
}

/** The scroll fades: the top 16px fade once scrolled, the bottom 24px while there is more. */
function fades(pane: HTMLElement | null | undefined) {
  if (!pane) return
  const top = pane.scrollTop > 1
  const more = pane.scrollHeight - pane.scrollTop - pane.clientHeight > 1
  if (top !== pane.hasAttribute('data-top')) pane.toggleAttribute('data-top', top)
  if (more !== pane.hasAttribute('data-more')) pane.toggleAttribute('data-more', more)
}

/**
 * The one tray. Every action opens it, every next step swaps its content and animates its height.
 */
export function TrayHost() {
  const [cur, setCur] = useState<Entry | null>(null)
  const [old, setOld] = useState<Entry | null>(null)
  const [shown, setShown] = useState(false)
  const [mode, setMode] = useState<Mode>('sheet')

  const el = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const titleEl = useRef<HTMLDivElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const lineA = useRef<SVGLineElement>(null)
  const lineB = useRef<SVGLineElement>(null)
  const panes = useRef(new Map<number, HTMLDivElement>())

  const s = useRef({
    stack: [] as Entry[],
    key: 0,
    closing: false,
    open: false,
    mode: 'sheet' as Mode,
    /** The edge a sideways sheet slides in from. */
    from: 'right' as 'left' | 'right',
    anchor: null as HTMLElement | null,
    /** The room a popover has on the side it opened toward (its stage never grows past it). */
    room: 0,
    trigger: null as HTMLElement | null,
    fresh: false,
    cur: null as Entry | null,
    y: 0,
    Y0: 600,
    /** The close animations (tray and scrim), running on the compositor. */
    closeAnims: [] as Animation[],
    /** Where an interrupted close was when the tray was opened again: the open spring starts from here. */
    resume: null as { y: number; v: number } | null,
    /** The fade or pop that opens a card, a window or any tray under reduced motion (the spring opens a sheet). */
    openAnims: [] as Animation[],
    /** How long the close that is running takes. */
    closeDur: POP_OUT_MS,
    /** The step change that is coming goes back (the old content leaves toward the viewer). */
    back: false,
    /** The next change of step has no motion (Esc stepped back). */
    still: false,
  })
  const springs = useRef<{ ys: Spring; hs: Spring; bk: Spring } | null>(null)
  if (!springs.current) {
    springs.current = {
      ys: new Spring(0, { ...OPEN, eps: 0.05 }),
      hs: new Spring(0, { ...RESIZE, eps: 0.05 }),
      bk: new Spring(0, { ...RESIZE, eps: 0.001 }),
    }
  }
  const { ys, hs, bk } = springs.current

  /** The transform of a sheet that is y px away from where it rests. */
  const slide = (y: number) => {
    const st = s.current
    return st.mode === 'side' ? `translateX(${st.from === 'right' ? y : -y}px)` : `translateY(${y}px)`
  }
  /** The transform of a scaled shape at p (0 gone, 1 open). */
  const grow = (p: number) => {
    if (reducedMotion()) return 'none'
    // A popover grows out of its arrow, a window and a card out of their middle: .96 to 1, with the fade.
    return `scale(${0.96 + 0.04 * p})`
  }

  const paintY = (y: number) => {
    const st = s.current
    st.y = y
    const e = el.current
    const sc = scrim.current
    if (!e || !sc) return
    if (scaled(st.mode)) {
      const p = clamp(1 - y, 0, 1)
      e.style.transform = grow(p)
      e.style.opacity = String(p)
      sc.style.opacity = st.mode === 'pop' ? '0' : String(p)
      return
    }
    const p = clamp(1 - y / st.Y0, 0, 1)
    if (reducedMotion()) {
      e.style.transform = ''
      e.style.opacity = String(p)
    } else e.style.transform = slide(y)
    sc.style.opacity = String(p)
  }

  const paintIcon = (t: number) => {
    const a = lineA.current
    const b = lineB.current
    if (!a || !b) return
    a.setAttribute('x1', String(lerp(10.5, 11, t)))
    a.setAttribute('y1', String(lerp(10.5, 15, t)))
    a.setAttribute('x2', String(lerp(19.5, 17, t)))
    a.setAttribute('y2', String(lerp(19.5, 21, t)))
    b.setAttribute('x1', String(lerp(19.5, 17, t)))
    b.setAttribute('y1', String(lerp(10.5, 9, t)))
    b.setAttribute('x2', String(lerp(10.5, 11, t)))
    b.setAttribute('y2', String(lerp(19.5, 15, t)))
  }

  /** The fixed header: title and close button. Nothing that scrolls ever goes under it. */
  const headH = () => head.current?.offsetHeight || 64
  const maxH = () => {
    const m = s.current.mode
    if (m === 'pop') return Math.max(100, s.current.room - headH())
    if (m === 'card') return Math.max(100, visibleHeight() - 48 - headH())
    return Math.max(100, visibleHeight() - topPx() - bottomPx() - headH())
  }
  /** The content's own height, before any limit. */
  const natural = (key: number) => {
    const pane = panes.current.get(key)
    if (!pane) return 0
    const prev = pane.style.maxHeight
    pane.style.maxHeight = 'none'
    const h = pane.scrollHeight
    pane.style.maxHeight = prev
    return h
  }
  const measure = (key: number) => Math.min(natural(key), maxH())

  /** How far off-screen the tray is when closed (a sheet), or 1 (a shape that scales). */
  const restY0 = () => {
    const st = s.current
    const e = el.current
    if (!e || scaled(st.mode)) return 1
    if (st.mode === 'side') {
      const sa = safeInsets()
      return e.offsetWidth + Math.max(8, st.from === 'right' ? sa.r : sa.l) + 8
    }
    return e.offsetHeight + bottomPx() + 8 + keyboardInset()
  }

  const setTitle = (text: string, instant: boolean, aria?: string) => {
    const host = titleEl.current
    if (!host) return
    const prev = [...host.children] as HTMLElement[]
    const n = document.createElement('span')
    n.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap'
    n.textContent = text
    host.appendChild(n)
    el.current?.setAttribute('aria-label', aria || text || 'Details')
    if (instant || reducedMotion()) {
      prev.forEach((o) => o.remove())
      return
    }
    n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
    prev.forEach((o) => {
      o.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).onfinish = () => o.remove()
    })
  }

  /** Switch the tray's shape. The attributes go on at once (they are measured straight after); React follows. */
  const applyMode = (m: Mode) => {
    const st = s.current
    st.mode = m
    setMode(m)
    const e = el.current
    if (!e) return
    e.dataset.mode = m
    if (m === 'side') e.dataset.from = st.from = sideEdge()
    else delete e.dataset.from
    e.toggleAttribute('data-edge', m === 'sheet' && onEdge())
    if (m !== 'pop') delete e.dataset.side
    for (const k of ['left', 'right', 'top', 'bottom', 'width', 'marginInline', 'transformOrigin', 'opacity'] as const) e.style[k] = ''
  }

  /* Place a popover against its anchor with its arrow pointing at it: below a button (above one near the bottom), beside
     something big like a person's circle. False when no side has room: it becomes a card in the middle. */
  const place = (anchor: HTMLElement, h: number): boolean => {
    const e = el.current
    const shift = e?.offsetParent as HTMLElement | null
    if (!e || !shift || !anchor.isConnected) return false
    const ar = anchor.getBoundingClientRect()
    if (!ar.width && !ar.height) return false
    const sh = shift.getBoundingClientRect()
    const sa = safeInsets()
    const m = { t: Math.max(12, sa.t), r: Math.max(12, sa.r), b: Math.max(12, sa.b), l: Math.max(12, sa.l) }
    const vw = window.innerWidth
    const vh = visibleHeight()
    const W = POP_W
    const H = h + headH()
    type Side = 'top' | 'bottom' | 'left' | 'right'
    const room: Record<Side, number> = {
      bottom: vh - m.b - ar.bottom - GAP,
      top: ar.top - GAP - m.t,
      right: vw - m.r - ar.right - GAP,
      left: ar.left - GAP - m.l,
    }
    const vertical = (sd: Side) => sd === 'top' || sd === 'bottom'
    // Beside: something big (a person's circle) or a control in a sidebar against the window's edge, toward the
    // wider side. Below (or above) for everything else.
    const beside = ar.height > 96 || ar.left < 120 || vw - ar.right < 120
    const across: Side[] = ar.left + ar.width / 2 < vw / 2 ? ['right', 'left'] : ['left', 'right']
    const order: Side[] = beside ? [...across, 'bottom', 'top'] : ['bottom', 'top', ...across]
    let side = order.find((sd) => (vertical(sd) ? room[sd] >= H && vw - m.l - m.r >= W : room[sd] >= W))
    // Nowhere it fits whole: below or above, whichever has more, if that is enough to scroll in.
    if (!side) {
      const v: Side = room.bottom >= room.top ? 'bottom' : 'top'
      if (room[v] >= 200 && vw - m.l - m.r >= W) side = v
    }
    if (!side) return false
    const cx = ar.left + ar.width / 2
    const cy = ar.top + ar.height / 2
    let x: number
    let arrow: number
    e.style.top = 'auto'
    e.style.bottom = 'auto'
    if (vertical(side)) {
      x = clamp(cx - W / 2, m.l, vw - m.r - W)
      arrow = clamp(cx - x, 30, W - 30)
      s.current.room = room[side]
      // Above: pinned by its bottom edge, so a taller next step grows away from the control.
      if (side === 'bottom') e.style.top = `${ar.bottom + GAP - sh.top}px`
      else e.style.bottom = `${sh.bottom - (ar.top - GAP)}px`
      e.style.transformOrigin = `${arrow}px ${side === 'bottom' ? -GAP : Math.min(H, room[side]) + GAP}px`
    } else {
      x = side === 'right' ? ar.right + GAP : ar.left - GAP - W
      s.current.room = vh - m.t - m.b
      const hc = Math.min(H, s.current.room)
      const y = clamp(cy - hc / 2, m.t, vh - m.b - hc)
      arrow = clamp(cy - y, 30, hc - 30)
      e.style.top = `${y - sh.top}px`
      e.style.transformOrigin = `${side === 'right' ? -GAP : W + GAP}px ${arrow}px`
    }
    e.style.left = `${x - sh.left}px`
    e.dataset.side = side
    e.style.setProperty('--arrow', `${arrow}px`)
    return true
  }

  /* A card or sheet: its bottom edge, and which pane of the window it is centred in. */
  const settle = () => {
    const e = el.current
    const m = s.current.mode
    if (!e || (m !== 'sheet' && m !== 'card')) return
    // A card is centred by its stylesheet; a sheet rests on the bottom.
    if (m === 'sheet') e.style.bottom = `${bottomPx()}px`
    const main = document.querySelector<HTMLElement>('.room[data-panel=open] .room-main')
    if (main && mouse() && layout() === 'wide' && panelStore.get().open) {
      // The room's pane has the panel beside it: the card is centred over the pane, not the window.
      const r = main.getBoundingClientRect()
      const w = Math.min(440, r.width - 32)
      e.style.left = `${r.left + (r.width - w) / 2}px`
      e.style.right = 'auto'
      e.style.marginInline = '0'
      e.style.width = `${w}px`
    } else {
      e.style.left = ''
      e.style.right = ''
      e.style.marginInline = ''
      e.style.width = ''
    }
  }

  const focusPane = (key: number) => {
    const pane = panes.current.get(key)
    const f = pane?.querySelector<HTMLElement>('input[type=text],input:not([type])')
    ;(f ?? el.current)?.focus({ preventScroll: true })
  }

  const cancelOpenAnims = () => {
    s.current.openAnims.forEach((a) => a.cancel())
    s.current.openAnims = []
  }

  /** How far the tray looks open right now (0 gone, 1 open), whatever is moving it. */
  const progress = () => {
    const st = s.current
    const e = el.current
    if (e && st.openAnims.length) return clamp(Number(getComputedStyle(e).opacity), 0, 1)
    return scaled(st.mode) ? clamp(1 - st.y, 0, 1) : clamp(1 - st.y / st.Y0, 0, 1)
  }

  /** A card or window pops in (220 ms ease-out from .96); under reduced motion everything is a 200 ms fade. Transform and
      opacity only, on the compositor. The tray already rests in its open state: this runs over it. */
  const settleIn = (p0: number) => {
    const e = el.current
    const sc = scrim.current
    const st = s.current
    if (!e || !sc) return
    const calm = reducedMotion()
    const dur = calm ? FADE_MS : POP_IN_MS
    const keys: Keyframe[] = calm ? [{ opacity: p0 }, { opacity: 1 }] : [{ opacity: p0, transform: grow(p0) }, { opacity: 1, transform: 'none' }]
    st.openAnims = [e.animate(keys, { duration: dur, easing: calm ? 'ease-out' : OUT })]
    if (st.mode !== 'pop') st.openAnims.push(sc.animate([{ opacity: p0 }, { opacity: 1 }], { duration: dur, easing: 'ease-out' }))
    st.openAnims[0].onfinish = () => (st.openAnims = [])
  }

  /** Change shape while open (the phone turned, a popover lost its room): straight to the new resting place. */
  const reshape = (m: Mode) => {
    const st = s.current
    ys.stop()
    cancelOpenAnims()
    applyMode(m)
    ROOT.toggleAttribute('data-dim', m !== 'pop')
    settle()
    const c = st.stack[st.stack.length - 1]
    if (c) hs.set(measure(c.key))
    st.Y0 = restY0()
    ys.eps = scaled(m) ? 0.0008 : 0.05
    paintY(0)
  }

  const refit = () => {
    const st = s.current
    const c = st.stack[st.stack.length - 1]
    if (!c || !st.open || st.closing) return
    if (!mouse() && (st.mode === 'sheet' || st.mode === 'side')) {
      const want: Mode = landscapePhone() ? 'side' : 'sheet'
      if (want !== st.mode || (want === 'side' && sideEdge() !== st.from)) reshape(want)
    }
    if (st.mode === 'pop') {
      // Re-fit a popover to the window: it moves with its circle, and becomes a card when it no longer fits.
      if (!st.anchor || !mouse() || !place(st.anchor, natural(c.key))) reshape('card')
    }
    settle()
    void hs.to(measure(c.key))
    fades(panes.current.get(c.key))
  }

  /* ---- controller ---- */
  const ctl = useRef({
    open(name: StepName, params: StepParams = {}, opts: OpenOptions = {}) {
      // What it was asked for from is read now, in the gesture: the steps may still have to load.
      const anchor = opts.anchor !== undefined ? opts.anchor : autoAnchor()
      if (!STEPS) {
        void loadSteps().then(() => ctl.current.open(name, params, { anchor }))
        return
      }
      const st = s.current
      if (st.open && !st.closing) {
        ctl.current.go(name, params, true)
        return
      }
      // Opened again while it was closing: carry on from where it is, with its speed, instead of starting over.
      if (st.closing) st.resume = interruptClose()
      st.anchor = anchor
      st.trigger = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : anchor
      st.closing = false
      st.open = true
      st.fresh = true
      settingsSearch.patch({ q: '' })
      if (mouse() && settingsFamily(name)) warmDoctor()
      applyMode(mouse() ? (sizeOf(name) === 'window' ? 'window' : anchor ? 'pop' : 'card') : landscapePhone() ? 'side' : 'sheet')
      if (el.current) el.current.style.display = ''
      // Straight away, not only in the effect: a popover that became a window closes and opens in one go.
      document.querySelectorAll<HTMLElement>('[data-tray-inert]').forEach((n) => (n.inert = true))
      const e: Entry = { key: ++st.key, name, params }
      st.stack = [e]
      st.cur = e
      setOld(null)
      setCur(e)
      setShown(true)
      trayState.set({ open: true, name, depth: 1 })
    },
    go(name: StepName | null, params: StepParams = {}, reset = false, back = false) {
      const st = s.current
      if (!STEPS) return
      if (!st.open) {
        if (name) ctl.current.open(name, params)
        return
      }
      if (!back && name && mouse() && st.mode !== 'window' && sizeOf(name) === 'window') {
        // A popover's row leads into settings: the settings window takes over, and focus still goes home after.
        const trigger = st.trigger
        ctl.current.close({ instant: true, noFocus: true })
        ctl.current.open(name, params, { anchor: null })
        st.trigger = trigger
        return
      }
      // In the window a section is a place of its own, like picking it in the sidebar: no way back to the last one.
      if (!back && name && st.mode === 'window' && isPage(name)) reset = true
      st.back = back
      let e: Entry
      if (back) {
        st.stack.pop()
        const prev = st.stack[st.stack.length - 1]
        e = { key: ++st.key, name: prev.name, params: prev.params }
        st.stack[st.stack.length - 1] = e
      } else {
        e = { key: ++st.key, name: name as StepName, params }
        if (reset) st.stack = [e]
        else st.stack.push(e)
      }
      setOld(st.cur)
      st.cur = e
      setCur(e)
      trayState.set({ open: true, name: e.name, depth: st.stack.length })
    },
    back() {
      if (s.current.stack.length > 1) ctl.current.go(null, {}, false, true)
    },
    close(o: CloseOptions = {}) {
      const st = s.current
      if (!st.open || st.closing) return
      st.closing = true
      ROOT.removeAttribute('data-dim')
      const e = el.current
      const sc = scrim.current
      const done = () => {
        // Hide it for real before anything else: React only commits the new state a moment later, and a frame
        // painted in between would show the tray back in its open place.
        if (e) e.style.display = 'none'
        st.closeAnims.forEach((a) => a.cancel())
        st.closeAnims = []
        cancelOpenAnims()
        st.open = false
        st.closing = false
        if (e) {
          e.style.transform = ''
          e.style.opacity = ''
          e.style.left = ''
          e.style.top = ''
          e.style.transformOrigin = ''
        }
        if (sc) {
          sc.style.opacity = '0'
          sc.style.pointerEvents = 'none'
        }
        ys.stop()
        setShown(false)
        setCur(null)
        setOld(null)
        st.cur = null
        st.stack = []
        trayState.set({ open: false, name: null, depth: 0 })
        // The page is live again before the focus goes back to what opened the tray.
        document.querySelectorAll<HTMLElement>('[data-tray-inert]').forEach((n) => (n.inert = false))
        const t = st.trigger
        if (t && document.contains(t) && !o.noFocus) t.focus({ preventScroll: true })
        o.done?.()
      }
      ys.stop()
      // An open that is still running: leave from where it has got to.
      const p0 = progress()
      cancelOpenAnims()
      if (!e || !sc || o.instant) return done()
      // Transform and opacity only, handed to the compositor, so a busy main thread cannot make it stutter. Unmounts
      // after it ends. A sheet slides down on the drawer curve; a card or window fades to .98; reduced motion fades.
      const rm = reducedMotion()
      const sheet = !scaled(st.mode)
      const dur = rm ? FADE_MS : sheet ? SHEET_OUT_MS : POP_OUT_MS
      st.closeDur = dur
      const keys: Keyframe[] = rm
        ? [{ opacity: p0 }, { opacity: 0 }]
        : sheet
          ? [{ transform: slide(st.y) }, { transform: slide(st.Y0) }]
          : [
              { transform: grow(p0), opacity: p0 },
              { transform: `scale(${CLOSE_SCALE})`, opacity: 0 },
            ]
      const main = e.animate(keys, { duration: dur, easing: rm ? 'ease-out' : sheet ? DRAWER : OUT, fill: 'forwards' })
      st.closeAnims = [main]
      if (st.mode !== 'pop') st.closeAnims.push(sc.animate([{ opacity: p0 }, { opacity: 0 }], { duration: dur, easing: 'cubic-bezier(.5,1,.89,1)', fill: 'forwards' }))
      main.onfinish = done
    },
  })

  /** Stop a close that is under way and report where the tray is and how fast it is moving. */
  function interruptClose(): { y: number; v: number } {
    const st = s.current
    const e = el.current
    const main = st.closeAnims[0]
    const read = () => {
      if (!e) return scaled(st.mode) ? 1 : st.Y0
      const cs = getComputedStyle(e)
      // A scaled shape's opacity is its progress.
      if (scaled(st.mode)) return 1 - Number(cs.opacity)
      if (reducedMotion()) return st.Y0 * (1 - Number(cs.opacity))
      const m = new DOMMatrix(cs.transform)
      return st.mode === 'side' ? Math.abs(m.m41) : m.m42
    }
    const y = read()
    let v = 0
    if (main && typeof main.currentTime === 'number') {
      const t = main.currentTime
      main.currentTime = Math.min(st.closeDur, t + 6)
      v = (read() - y) / 0.006
      main.currentTime = t
    }
    st.closeAnims.forEach((a) => a.cancel())
    st.closeAnims = []
    st.closing = false
    return { y, v }
  }

  useEffect(() => {
    const c = ctl.current
    registerTray({
      open: c.open,
      go: (n, p) => c.go(n, p, false),
      back: c.back,
      close: c.close,
    })
    ys.on = paintY
    hs.on = (h) => {
      if (stage.current) stage.current.style.height = `${h}px`
      const c = s.current.cur
      if (c) fades(panes.current.get(c.key))
    }
    bk.on = paintIcon
    paintIcon(0)
    return () => registerTray(null)
    // springs and controller are stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(trackInput, [])

  /* ---- after each render that changed the step ---- */
  const lastKey = useRef(0)
  useLayoutEffect(() => {
    const st = s.current
    if (!cur || cur.key === lastKey.current) return
    lastKey.current = cur.key
    const e = el.current
    if (!e) return
    const win = st.mode === 'window'
    const step = stepDef(cur.name, win)
    const title = win ? stepLabel(cur.name, cur.params) : step.title(cur.params)
    const multi = st.stack.length > 1
    e.toggleAttribute('data-deep', multi)
    if (st.fresh) {
      st.fresh = false
      setTitle(title, true, step.aria?.(cur.params))
      e.style.bottom = ''
      hs.set(measure(cur.key))
      bk.set(0)
      paintIcon(0)
      closeBtn.current?.setAttribute('aria-label', t('Close'))
      if (st.mode === 'pop' && !(st.anchor && place(st.anchor, natural(cur.key)))) {
        // No spot beside it that leaves the neighbours alone: a card in the middle, like the others.
        applyMode('card')
      }
      // Measured again now its shape is known: a popover gets the room on its side, a card the window's height.
      hs.set(measure(cur.key))
      settle()
      st.Y0 = restY0()
      ys.eps = scaled(st.mode) ? 0.0008 : 0.05
      Object.assign(ys, OPEN)
      // Safari's bars (top strip, the Duo's rail) dim with the scrim: ui/base.css .ui-tint.
      ROOT.toggleAttribute('data-dim', st.mode !== 'pop')
      if (scrim.current) scrim.current.style.pointerEvents = 'auto'
      const from = st.resume
      st.resume = null
      if (byKey()) {
        // Opened by a key (a shortcut, Enter on a button): it is there at once, with no motion.
        cancelOpenAnims()
        ys.set(0)
      } else if (scaled(st.mode) || reducedMotion()) {
        // A card, a window, or anything under reduced motion: it rests open and a 220 ms pop (or 200 ms fade) runs over it.
        const p0 = from ? clamp(1 - from.y / (scaled(st.mode) ? 1 : st.Y0), 0, 1) : 0
        ys.set(0)
        settleIn(p0)
      } else {
        ys.set(from ? Math.min(from.y, st.Y0) : st.Y0)
        if (from) ys.v = from.v
        void ys.to(0)
      }
    } else {
      const next = panes.current.get(cur.key)
      const prev = old ? panes.current.get(old.key) : null
      const rm = reducedMotion()
      const back = st.back
      const still = st.still
      st.still = false
      if (still) {
        // Esc stepped back: no motion.
        if (old) setOld(null)
      } else {
        // The old content fades out to .98 (1.02 going back) in 160 ms, then the new one fades in over 220 ms after 40 ms.
        // Reduced motion: a plain 200 ms crossfade.
        if (prev && old) {
          prev.inert = true
          const fo = prev.animate(
            [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: rm ? 'none' : `scale(${back ? 1.02 : 0.98})` },
            ],
            { duration: rm ? FADE_MS : 160, easing: rm ? 'ease-out' : OUT, fill: 'forwards' },
          )
          fo.onfinish = () => setOld((o) => (o && o.key === old.key ? null : o))
        }
        next?.animate(
          [
            { opacity: 0, transform: rm ? 'none' : `scale(${back ? 1.02 : 0.96})` },
            { opacity: 1, transform: 'none' },
          ],
          { duration: rm ? FADE_MS : 220, delay: rm ? 0 : 40, easing: rm ? 'ease-out' : OUT, fill: 'backwards' },
        )
      }
      setTitle(title, still, step.aria?.(cur.params))
      if (still) hs.set(measure(cur.key))
      else void hs.to(measure(cur.key))
      // The window has its own back button; its close button always closes.
      void bk.to(multi && !win ? 1 : 0)
      closeBtn.current?.setAttribute('aria-label', multi && !win ? t('Back') : t('Close'))
    }
    focusPane(cur.key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur])

  /* ---- refit when the current pane's content changes size ---- */
  useEffect(() => {
    if (!cur) return
    const pane = panes.current.get(cur.key)
    const inner = pane?.firstElementChild
    if (!inner) return
    const ro = new ResizeObserver(() => {
      if (s.current.open && !s.current.closing) refit()
    })
    ro.observe(inner)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur])

  useEffect(() => {
    const onResize = () => s.current.open && refit()
    window.addEventListener('resize', onResize)
    // The keyboard changes the visible height without resizing the window.
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---- the rest of the page is inert behind the tray ---- */
  useEffect(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>('[data-tray-inert]')]
    nodes.forEach((n) => (n.inert = shown))
    return () => nodes.forEach((n) => (n.inert = false))
  }, [shown])

  /* ---- keyboard: Escape closes, Tab stays inside ---- */
  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const st = s.current
      if (e.key === 'Escape') {
        e.preventDefault()
        // The search goes first (the window closes only on the next Esc).
        if (settingsSearch.get().q) return clearSearch()
        // A key: no motion. A window closes, like any window; a sheet or popover steps back first.
        if (st.stack.length > 1 && st.mode !== 'window') {
          st.still = true
          ctl.current.back()
        } else ctl.current.close({ instant: true })
      } else if (e.key === '[' && (e.metaKey || e.ctrlKey) && !e.altKey && st.stack.length > 1) {
        e.preventDefault()
        ctl.current.back()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [shown])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !el.current) return
    const f = [...el.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null && !x.closest('[inert]'))
    if (!f.length) return
    const first = f[0]
    const last = f[f.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  /* ---- touch: drag to close, with velocity, rubber-band the other way ----
     A sheet goes down; a sideways sheet goes toward its edge. A list inside the tray must scroll with native momentum,
     so the browser keeps every touch that starts in content. Only a pull down at scrollTop 0 (or any drag on the
     header) is ours, or for a sideways sheet a mostly-horizontal swipe toward the edge: native touch listeners that
     are not passive, because React's are, and a passive listener cannot cancel the scroll that is about to start. */
  useEffect(() => {
    const e = el.current
    if (!e) return
    interface Drag { x0: number; y0: number; pts: Array<[number, number]>; on: boolean; head: boolean; atTop: boolean; side: boolean }
    let d: Drag | null = null
    const onStart = (ev: TouchEvent) => {
      const t = ev.target as HTMLElement
      const m = s.current.mode
      if (inputKind() !== 'touch' || (m !== 'sheet' && m !== 'side') || ev.touches.length !== 1 || s.current.closing || t.closest('[data-nodrag],input,textarea,select,.close')) {
        d = null
        return
      }
      const pane = t.closest<HTMLElement>('.pane')
      const { clientX: x, clientY: y } = ev.touches[0]
      d = { x0: x, y0: y, pts: [[performance.now(), 0]], on: false, head: !!t.closest('.t-head'), atTop: !pane || pane.scrollTop <= 0, side: m === 'side' }
    }
    const onMove = (ev: TouchEvent) => {
      if (!d) return
      const { clientX: x, clientY: y } = ev.touches[0]
      const dy = y - d.y0
      // Toward the edge is positive for a sideways sheet.
      const dx = (x - d.x0) * (s.current.from === 'right' ? 1 : -1)
      const along = d.side ? dx : dy
      if (!d.on) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
        if (d.side) {
          // Mostly vertical: a scroll. Mostly horizontal: ours either way (away from the edge rubber-bands).
          if (Math.abs(dy) > Math.abs(dx)) {
            d = null
            return
          }
        } else if (!d.head && !(d.atTop && dy > 0)) {
          // Content: ours only when pulled down from the very top. Everything else is the browser's.
          d = null
          return
        }
        d.on = true
        ys.stop()
      }
      if (ev.cancelable) ev.preventDefault()
      d.pts.push([performance.now(), along])
      if (d.pts.length > 6) d.pts.shift()
      paintY(along > 0 ? along : -Math.sqrt(-along) * 3.2)
    }
    const onEnd = () => {
      const g = d
      d = null
      if (!g || !g.on) return
      const a = g.pts[0]
      const b = g.pts[g.pts.length - 1]
      const v = (b[1] - a[1]) / Math.max(1, b[0] - a[0])
      const size = g.side ? e.offsetWidth : e.offsetHeight
      if (v > 0.5 || s.current.y > size * 0.33) ctl.current.close()
      else {
        ys.x = s.current.y
        ys.v = v * 1000
        void ys.to(0)
      }
    }
    e.addEventListener('touchstart', onStart, { passive: true })
    e.addEventListener('touchmove', onMove, { passive: false })
    e.addEventListener('touchend', onEnd)
    e.addEventListener('touchcancel', onEnd)
    return () => {
      e.removeEventListener('touchstart', onStart)
      e.removeEventListener('touchmove', onMove)
      e.removeEventListener('touchend', onEnd)
      e.removeEventListener('touchcancel', onEnd)
    }
    // the tray element and the springs never change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Empty the search. In the window its results page gives way to the first page again. */
  function clearSearch() {
    settingsSearch.patch({ q: '' })
    if (s.current.cur?.name === 'settings.search') ctl.current.go('settings.voice', {}, true)
  }
  /** The window's results are a page of their own: the first key typed goes there, the later ones only change the query. */
  const onQuery = (q: string) => {
    const name = s.current.cur?.name
    if (q.trim() && name !== 'settings.search') ctl.current.go('settings.search', {}, true)
    else if (!q.trim() && name === 'settings.search') ctl.current.go('settings.voice', {}, true)
  }

  const entries = [old, cur].filter((x): x is Entry => !!x)
  const style: CSSProperties = {}
  const available = useAccount((a) => a.available)
  const signedIn = useAccount((a) => !!a.user)
  const list = mode === 'window' && cur ? sections(available, signedIn) : []
  const active = list.length ? activeSection(s.current.stack, list) : null
  /** Up and down move through the sidebar, like a list in any desktop app. */
  const onSideKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || (e.target as HTMLElement).closest('.st-search')) return
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.ui-tray-sec')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    e.preventDefault()
    items[clamp(i + (e.key === 'ArrowDown' ? 1 : -1), 0, items.length - 1)]?.focus()
  }

  return (
    <>
      <div id="scrim" className="ui-scrim" ref={scrim} onClick={() => s.current.open && ctl.current.close()} aria-hidden="true" />
      <div
        ref={el}
        className={`ui-tray tray${shown ? ' show' : ''}`}
        data-mode={mode}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        style={style}
        onKeyDown={onKeyDown}
      >
        {mode === 'pop' && (
          <svg className="ui-tray-arrow" width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">
            <path d="M0 10C5 10 7.5 1 10 1s5 9 10 9z" fill="currentColor" />
          </svg>
        )}
        {list.length > 0 && (
          <nav className="ui-tray-side" aria-label={t('Settings')} onKeyDown={onSideKey}>
            <SearchField small onQuery={onQuery} />
            {list.map((x) => (
              <Fragment key={x.name}>
                {x.gap && <div className="ui-tray-gap" aria-hidden="true" />}
                <button
                  type="button"
                  className="ui-tray-sec"
                  aria-current={active === x.name ? 'page' : undefined}
                  onClick={() => {
                    const st = s.current
                    settingsSearch.patch({ q: '' })
                    if (x.name === 'doctor') return startMicCheck()
                    if (!(active === x.name && st.stack.length === 1)) ctl.current.go(x.name, {}, true)
                  }}
                >
                  <Sq icon={x.icon} color={x.tint} />
                  <span>{stepLabel(x.name)}</span>
                </button>
              </Fragment>
            ))}
          </nav>
        )}
        <div className="ui-tray-head t-head" ref={head}>
          <button className="ui-tray-back" type="button" aria-label={t('Back')} tabIndex={mode === 'window' ? undefined : -1} onClick={() => ctl.current.back()}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12.5 4.5 7 10l5.5 5.5" />
            </svg>
          </button>
          <div className="ui-tray-title t-title" id="t-title" ref={titleEl} />
          <button
            ref={closeBtn}
            className="ui-tray-close close"
            aria-label={t('Close')}
            type="button"
            onClick={() => (s.current.stack.length > 1 && s.current.mode !== 'window' ? ctl.current.back() : ctl.current.close())}
          >
            <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <line ref={lineA} />
              <line ref={lineB} />
            </svg>
          </button>
        </div>
        <div className="ui-tray-stage t-stage" ref={stage}>
          {entries.map((en) => {
            const step = stepDef(en.name, mode === 'window')
            const Body = step.Body
            return (
              <div
                key={en.key}
                ref={(n) => {
                  if (n) panes.current.set(en.key, n)
                  else panes.current.delete(en.key)
                }}
                className={`ui-tray-pane pane${step.flat ? ' flat' : ''}`}
                onScroll={(ev) => fades(ev.currentTarget)}
              >
                <div>
                  <Body {...en.params} />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
