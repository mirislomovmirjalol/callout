import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { OPEN, RESIZE, Spring, clamp, lerp, reducedMotion } from '@/lib/spring'
import type { StepDef } from './step-types'
import { keyboardInset, visibleHeight } from '@/lib/keyboard'
import { registerTray, trayState, type CloseOptions, type OpenOptions, type StepName, type StepParams } from './tray-store'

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

const isDesktop = () => window.innerWidth >= 900
const tbPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tb')) || 24

/**
 * The one tray. Every action opens it, every next step swaps its content and animates its height.
 * Desktop: bottom card at the centre, or a popover beside the thing it belongs to.
 * Phone: bottom sheet, drag down to close.
 */
export function TrayHost() {
  const [cur, setCur] = useState<Entry | null>(null)
  const [old, setOld] = useState<Entry | null>(null)
  const [shown, setShown] = useState(false)
  const [pop, setPop] = useState(false)

  const el = useRef<HTMLDivElement>(null)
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
    pop: false,
    anchor: null as HTMLElement | null,
    trigger: null as HTMLElement | null,
    fresh: false,
    cur: null as Entry | null,
    y: 0,
    Y0: 600,
    /** The close animations (tray and scrim), running on the compositor. */
    closeAnims: [] as Animation[],
    /** Where an interrupted close was when the tray was opened again: the open spring starts from here. */
    resume: null as { y: number; v: number } | null,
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

  const paintY = (y: number) => {
    const st = s.current
    st.y = y
    const e = el.current
    const sc = scrim.current
    if (!e || !sc) return
    if (st.pop) {
      const p = clamp(1 - y, 0, 1)
      e.style.transform = reducedMotion() ? '' : `scale(${0.88 + 0.12 * p})`
      e.style.opacity = String(p)
      sc.style.opacity = '0'
      return
    }
    const p = clamp(1 - y / st.Y0, 0, 1)
    if (reducedMotion()) {
      e.style.transform = ''
      e.style.opacity = String(p)
    } else e.style.transform = `translateY(${y}px)`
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

  const maxH = () => Math.max(240, visibleHeight() - tbPx() - 24 - 54)
  const measure = (key: number) => {
    const pane = panes.current.get(key)
    if (!pane) return 0
    const prev = pane.style.maxHeight
    pane.style.maxHeight = 'none'
    const h = pane.scrollHeight
    pane.style.maxHeight = prev
    return Math.min(h, maxH())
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

  /* Place a popover directly beside its anchor, on the side with more room. False when neither side fits. */
  const place = (anchor: HTMLElement, h: number): boolean => {
    const e = el.current
    const shift = e?.offsetParent as HTMLElement | null
    if (!e || !shift) return false
    const sh = shift.getBoundingClientRect()
    const ar = anchor.getBoundingClientRect()
    const W = 360
    const H = h + 54
    const gap = 22
    const roomRight = sh.right - 16 - (ar.right + gap)
    const roomLeft = ar.left - gap - (sh.left + 16)
    const right = roomRight >= W
    const left = roomLeft >= W
    if (!right && !left) return false
    const useRight = right && (!left || roomRight >= roomLeft)
    const x = (useRight ? ar.right + gap : ar.left - gap - W) - sh.left
    const top = clamp(ar.top + ar.height / 2 - 150, 16, Math.max(16, window.innerHeight - H - 16))
    e.style.left = `${x}px`
    e.style.top = `${top}px`
    e.style.transformOrigin = `${ar.left + ar.width / 2 - sh.left - x}px ${ar.top + ar.height / 2 - top}px`
    return true
  }

  const focusPane = (key: number) => {
    const pane = panes.current.get(key)
    const f = pane?.querySelector<HTMLElement>('input[type=text],input:not([type])')
    ;(f ?? el.current)?.focus({ preventScroll: true })
  }

  const refit = () => {
    const c = s.current.stack[s.current.stack.length - 1]
    if (!c || !s.current.open) return
    void hs.to(measure(c.key))
  }

  /* ---- controller ---- */
  const ctl = useRef({
    open(name: StepName, params: StepParams = {}, opts: OpenOptions = {}) {
      if (!STEPS) {
        const anchor = opts.anchor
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
      st.pop = !!(opts.anchor && isDesktop())
      st.anchor = opts.anchor ?? null
      st.trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
      st.closing = false
      st.open = true
      st.fresh = true
      if (el.current) el.current.style.display = ''
      const e: Entry = { key: ++st.key, name, params }
      st.stack = [e]
      st.cur = e
      setPop(st.pop)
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
      const e = el.current
      const sc = scrim.current
      const done = () => {
        // Hide it for real before anything else: React only commits the new state a moment later, and a frame
        // painted in between would show the tray back in its open place.
        if (e) e.style.display = 'none'
        st.closeAnims.forEach((a) => a.cancel())
        st.closeAnims = []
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
        const t = st.trigger
        if (t && document.contains(t) && !o.noFocus) t.focus({ preventScroll: true })
        o.done?.()
      }
      ys.stop()
      if (!e || !sc || o.instant) return done()
      // 140 ms, accelerating (the one ease-in: it is leaving the screen). Transform and opacity only, handed to
      // the compositor, so a busy main thread cannot make it stutter. Unmounts after it ends.
      const rm = reducedMotion()
      const dur = rm ? 100 : 140
      const p0 = st.pop ? clamp(1 - st.y, 0, 1) : clamp(1 - st.y / st.Y0, 0, 1)
      const keys: Keyframe[] = st.pop
        ? [
            { transform: rm ? 'none' : `scale(${0.88 + 0.12 * p0})`, opacity: p0 },
            { transform: rm ? 'none' : 'scale(.88)', opacity: 0 },
          ]
        : rm
          ? [{ opacity: p0 }, { opacity: 0 }]
          : [{ transform: `translateY(${st.y}px)` }, { transform: `translateY(${st.Y0}px)` }]
      const main = e.animate(keys, { duration: dur, easing: 'cubic-bezier(.11,0,.5,0)', fill: 'forwards' })
      st.closeAnims = [main]
      if (!st.pop) st.closeAnims.push(sc.animate([{ opacity: p0 }, { opacity: 0 }], { duration: dur, easing: 'cubic-bezier(.5,1,.89,1)', fill: 'forwards' }))
      main.onfinish = done
    },
  })

  /** Stop a close that is under way and report where the tray is and how fast it is moving. */
  function interruptClose(): { y: number; v: number } {
    const st = s.current
    const e = el.current
    const main = st.closeAnims[0]
    const read = () => {
      if (!e) return st.pop ? 1 : st.Y0
      const cs = getComputedStyle(e)
      if (reducedMotion()) return (st.pop ? 1 : st.Y0) * (1 - Number(cs.opacity))
      const m = new DOMMatrix(cs.transform)
      return st.pop ? 1 - clamp((m.a - 0.88) / 0.12, 0, 1) : m.m42
    }
    const y = read()
    let v = 0
    if (main && typeof main.currentTime === 'number') {
      const t = main.currentTime
      main.currentTime = Math.min(140, t + 6)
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
    }
    bk.on = paintIcon
    paintIcon(0)
    return () => registerTray(null)
    // springs and controller are stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---- after each render that changed the step ---- */
  const lastKey = useRef(0)
  useLayoutEffect(() => {
    const st = s.current
    if (!cur || cur.key === lastKey.current) return
    lastKey.current = cur.key
    const e = el.current
    if (!e) return
    const step = STEPS![cur.name]
    const title = step.title(cur.params)
    const multi = st.stack.length > 1
    if (st.fresh) {
      st.fresh = false
      setTitle(title, true, step.aria?.(cur.params))
      const h = measure(cur.key)
      hs.set(h)
      bk.set(0)
      paintIcon(0)
      closeBtn.current?.setAttribute('aria-label', 'Close')
      st.Y0 = e.offsetHeight + tbPx() + 8 + keyboardInset()
      ys.eps = 0.05
      if (st.pop && st.anchor) {
        if (place(st.anchor, h)) {
          st.Y0 = 1
          ys.eps = 0.0008
        } else {
          // No spot beside it that leaves the neighbours alone: it is a tray at the bottom, like the others.
          st.pop = false
          setPop(false)
          e.classList.remove('pop')
          e.style.left = ''
          e.style.top = ''
          e.style.transformOrigin = ''
          hs.set(measure(cur.key))
          st.Y0 = e.offsetHeight + tbPx() + 8 + keyboardInset()
        }
      }
      if (scrim.current) scrim.current.style.pointerEvents = 'auto'
      const from = st.resume
      st.resume = null
      ys.set(from ? Math.min(from.y, st.Y0) : st.Y0)
      if (from) ys.v = from.v
      void ys.to(0)
    } else {
      const next = panes.current.get(cur.key)
      const prev = old ? panes.current.get(old.key) : null
      const rm = reducedMotion()
      if (prev && old) {
        prev.inert = true
        const fo = prev.animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: rm ? 'none' : 'scale(1.02)' },
          ],
          { duration: 200, easing: 'ease-out', fill: 'forwards' },
        )
        fo.onfinish = () => setOld((o) => (o && o.key === old.key ? null : o))
      }
      next?.animate(
        [
          { opacity: 0, transform: rm ? 'none' : 'scale(.96)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 200, easing: OUT },
      )
      setTitle(title, false, step.aria?.(cur.params))
      void hs.to(measure(cur.key))
      void bk.to(multi ? 1 : 0)
      closeBtn.current?.setAttribute('aria-label', multi ? 'Back' : 'Close')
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
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        s.current.stack.length > 1 ? ctl.current.back() : ctl.current.close()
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

  /* ---- phone: drag down to close with velocity, rubber-band upward ---- */
  const drag = useRef<{ id: number; y0: number; pts: Array<[number, number]>; on: boolean } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (isDesktop() || (e.target as HTMLElement).closest('[data-nodrag],input,textarea,.close')) return
    const sc = (e.target as HTMLElement).closest('.pane')
    if (sc && sc.scrollTop > 0) return
    drag.current = { id: e.pointerId, y0: e.clientY, pts: [[performance.now(), e.clientY]], on: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    const dy = e.clientY - d.y0
    if (!d.on && Math.abs(dy) < 6) return
    if (!d.on) {
      d.on = true
      el.current?.setPointerCapture(e.pointerId)
      ys.stop()
    }
    d.pts.push([performance.now(), e.clientY])
    if (d.pts.length > 6) d.pts.shift()
    paintY(dy > 0 ? dy : -Math.sqrt(-dy) * 3.2)
  }
  const endDrag = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    drag.current = null
    if (!d.on) return
    const a = d.pts[0]
    const b = d.pts[d.pts.length - 1]
    const v = (b[1] - a[1]) / Math.max(1, b[0] - a[0])
    if (v > 0.5 || s.current.y > (el.current?.offsetHeight ?? 0) * 0.33) ctl.current.close()
    else {
      ys.x = s.current.y
      ys.v = v * 1000
      void ys.to(0)
    }
  }

  const entries = [old, cur].filter((x): x is Entry => !!x)
  const style: CSSProperties = {}

  const node = (
    <>
      <div id="scrim" ref={scrim} onClick={() => s.current.open && ctl.current.close()} aria-hidden="true" />
      <div
        ref={el}
        className={`tray${shown ? ' show' : ''}${pop ? ' pop' : ''}`}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        style={style}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="t-head">
          <div className="t-title" id="t-title" ref={titleEl} />
          <button
            ref={closeBtn}
            className="close"
            aria-label="Close"
            type="button"
            onClick={() => (s.current.stack.length > 1 ? ctl.current.back() : ctl.current.close())}
          >
            <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <line ref={lineA} />
              <line ref={lineB} />
            </svg>
          </button>
        </div>
        <div className="t-stage" ref={stage}>
          {entries.map((en) => {
            const step = STEPS![en.name]
            const Body = step.Body
            return (
              <div
                key={en.key}
                ref={(n) => {
                  if (n) panes.current.set(en.key, n)
                  else panes.current.delete(en.key)
                }}
                className={`pane${step.flat ? ' flat' : ''}`}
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
  return node
}
