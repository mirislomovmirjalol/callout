// A thing that stays on screen is never drawn twice: the room card you tap on Home becomes the room's header.
// The card is cloned at the click, and flies to where the header will be (ported from design/prototype/js/app.js).
import { RESIZE, Spring, clamp, lerp, reducedMotion } from './spring'

const OUT = 'cubic-bezier(.23,1,.32,1)'

/** Where the card comes from: a Home card, or a header-shaped card (lobby, new-room tray). `flip` spins it once. */
export interface Travel {
  space: string
  kind: 'home' | 'invite' | 'header' | 'flip' | 'out'
  rect: DOMRect
  node: HTMLElement
  /** Snapshot of the page that is going away, faded out underneath. */
  page: HTMLElement | null
  at: number
}

let pending: Travel | null = null

export const peekTravel = (): Travel | null => (pending && Date.now() - pending.at < 20_000 ? pending : null)
export function takeTravel(space: string, kinds: Travel['kind'][]): Travel | null {
  const t = peekTravel()
  if (!t || t.space !== space || !kinds.includes(t.kind)) return null
  pending = null
  return t
}
export function clearTravel() {
  pending = null
}

const shiftEl = () => document.getElementById('shift')

function clean(node: HTMLElement) {
  node.querySelectorAll('canvas').forEach((c) => c.remove())
  node.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
  node.removeAttribute('id')
  node.setAttribute('aria-hidden', 'true')
  node.setAttribute('inert', '')
  node.removeAttribute('aria-label')
  node.tabIndex = -1
  node.querySelectorAll('[tabindex]').forEach((n) => n.setAttribute('tabindex', '-1'))
}

/** Remember a card at the moment it is tapped. */
export function captureCard(el: HTMLElement, space: string, kind: 'home' | 'invite' | 'header' | 'flip', snapshotPage = false) {
  const rect = el.getBoundingClientRect()
  const node = el.cloneNode(true) as HTMLElement
  clean(node)
  let page: HTMLElement | null = null
  if (snapshotPage) {
    const view = el.closest<HTMLElement>('.view') ?? document.querySelector<HTMLElement>('#shift .view')
    if (view) {
      page = view.cloneNode(true) as HTMLElement
      clean(page)
      page.querySelectorAll<HTMLElement>('[data-space]').forEach((c) => {
        if (c.dataset.space === space) c.style.visibility = 'hidden'
      })
      // Keep Home where it was: the stage narrows for the chat column, the snapshot must not follow.
      const was = view.getBoundingClientRect()
      page.style.cssText += `;right:auto;left:${was.left - (shiftEl()?.getBoundingClientRect().left ?? 0)}px;width:${was.width}px`
      page.style.zIndex = '1'
      page.style.pointerEvents = 'none'
      page.scrollTop = view.scrollTop
    }
  }
  pending = { space, kind, rect, node, page, at: Date.now() }
}

/** Leaving a room: the header and the rest of the room fade, and Home's card is waiting to catch the header. */
export function captureLeave(space: string) {
  const hdr = document.querySelector<HTMLElement>('.pg-room .rcard.hdr')
  const shift = shiftEl()
  if (!hdr || !shift) return
  const rect = hdr.getBoundingClientRect()
  const node = hdr.cloneNode(true) as HTMLElement
  clean(node)
  if (!reducedMotion()) {
    const snap = (sel: string) => {
      const src = document.querySelector<HTMLElement>(sel)
      if (!src) return
      const c = src.cloneNode(true) as HTMLElement
      clean(c)
      c.querySelectorAll<HTMLElement>('.rcard.hdr').forEach((h) => (h.style.visibility = 'hidden'))
      c.style.pointerEvents = 'none'
      shift.appendChild(c)
      c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).onfinish = () => c.remove()
    }
    snap('.pg-room')
    snap('.dockwrap')
  }
  pending = { space, kind: 'out', rect, node, page: null, at: Date.now() }
}

function fadeOutPage(page: HTMLElement | null, shift: HTMLElement) {
  if (!page) return
  shift.appendChild(page)
  page.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = () => page.remove()
}

interface InCtx {
  hdr: HTMLElement
  people: HTMLElement[]
  dock: HTMLElement | null
}

/** Home or lobby to Room: the card grows and travels to the header, people fly out of it, the dock rises. */
export function flyIn(t: Travel, { hdr, people, dock }: InCtx): Promise<void> {
  const shift = shiftEl()
  if (!shift) return Promise.resolve()
  if (reducedMotion()) {
    fadeOutPage(t.page, shift)
    // The room hid these while it waited for the trip: nothing travels now, so give them back.
    hdr.style.visibility = ''
    if (dock) dock.style.opacity = ''
    hdr.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
    people.forEach((p) => p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }))
    return Promise.resolve()
  }
  const slot = hdr.getBoundingClientRect()
  const from = t.rect
  const fly = t.node
  const roomLayer = t.kind === 'header' || t.kind === 'flip'
  const flip = t.kind === 'flip'
  fly.classList.remove('btn-like')
  if (roomLayer) fly.classList.remove('hdr', 'narrow')
  fly.classList.add('fly')
  fly.querySelectorAll('.l-room').forEach((n) => n.remove())
  const srcRoom = hdr.querySelector('.l-room')
  if (srcRoom) {
    const lr0 = srcRoom.cloneNode(true) as HTMLElement
    clean(lr0)
    fly.appendChild(lr0)
  }
  fly.style.setProperty('--hw', `${from.width}px`)
  fly.style.setProperty('--ch', `${from.height}px`)
  fly.style.setProperty('--rw2', `${slot.width}px`)
  fly.style.setProperty('--rh2', `${slot.height}px`)
  fly.querySelectorAll<HTMLElement>('.who').forEach((w) => (w.style.opacity = '0'))
  if (roomLayer) fly.querySelectorAll<HTMLElement>('.l-home').forEach((n) => (n.style.display = 'none'))
  shift.appendChild(fly)
  fadeOutPage(t.page, shift)

  hdr.style.visibility = 'hidden'
  const line = hdr.querySelector<HTMLElement>('.vline')
  if (line) line.style.opacity = '0'

  const lh = fly.querySelector<HTMLElement>('.l-home')
  const lr = fly.querySelector<HTMLElement>('.l-room')
  const r0 = parseFloat(getComputedStyle(fly).borderRadius) || 28
  const r1 = parseFloat(getComputedStyle(hdr).borderRadius) || 28
  const q = new Spring(0, { ...RESIZE, eps: 0.0008 })
  q.on = (v) => {
    fly.style.left = `${lerp(from.left, slot.left, v)}px`
    fly.style.top = `${lerp(from.top, slot.top, v)}px`
    fly.style.width = `${lerp(from.width, slot.width, v)}px`
    fly.style.height = `${lerp(from.height, slot.height, v)}px`
    fly.style.borderRadius = `${lerp(r0, r1, clamp(v, 0, 1))}px`
    if (roomLayer) {
      if (lh) lh.style.opacity = '0'
      if (lr) lr.style.opacity = '1'
    } else {
      if (lh) lh.style.opacity = String(1 - clamp(v * 2.4, 0, 1))
      if (lr) lr.style.opacity = String(clamp((v - 0.35) * 2.2, 0, 1))
    }
    if (flip) {
      const a = 360 * clamp(v, 0, 1)
      const lift = Math.sin(Math.PI * clamp(v * 1.25, 0, 1)) * -22
      fly.style.transform = `perspective(1200px) translateY(${lift}px) rotateY(${a}deg) scale(${1 + 0.04 * Math.sin(Math.PI * clamp(v * 1.25, 0, 1))})`
      const m = a % 360
      if (lr) lr.style.opacity = m > 90 && m < 270 ? '0' : '1'
    }
  }
  q.on(0)

  // People fly out of the card.
  const cx = from.left + from.width / 2
  const cy = from.top + from.height / 2
  people.forEach((el, i) => {
    const pc = el.querySelector<HTMLElement>('.pc')
    if (!pc) return
    const txt = [...el.querySelectorAll<HTMLElement>('.nm,.sub')]
    const fr = pc.getBoundingClientRect()
    const mine = el.dataset.self === '1'
    const sx = cx
    const sy = mine ? from.top + from.height + 40 : cy
    const dx = sx - (fr.left + fr.width / 2)
    const dy = sy - (fr.top + fr.height / 2)
    const p = new Spring(1, { ...RESIZE, eps: 0.0008 })
    const apply = (v: number) => {
      pc.style.transform = `translate(${dx * v}px,${dy * v}px) scale(${lerp(1, 0.5, v)})`
      pc.style.opacity = String(clamp(1 - v * 1.4, 0, 1))
      txt.forEach((n) => (n.style.opacity = String(clamp(1 - v * 1.6, 0, 1))))
    }
    p.on = apply
    apply(1)
    pc.style.position = 'relative'
    pc.style.zIndex = '3'
    window.setTimeout(() => {
      void p.to(0).then(() => {
        pc.style.transform = ''
        pc.style.opacity = ''
        pc.style.zIndex = ''
        pc.style.position = ''
        txt.forEach((n) => (n.style.opacity = ''))
      })
    }, 60 + i * 45)
  })
  if (dock) dock.style.opacity = ''
  dock?.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 160, easing: OUT, fill: 'backwards' })

  return q.to(1).then(() => {
    hdr.style.visibility = ''
    fly.remove()
    if (line) {
      line.style.opacity = ''
      line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: 'ease-out' })
    }
  })
}

/** Room to Home: the header shrinks back into its card while the rest of Home fades in. */
export function flyOut(t: Travel, card: HTMLElement, items: HTMLElement[]): Promise<void> {
  const shift = shiftEl()
  if (!shift) return Promise.resolve()
  if (reducedMotion()) {
    items.forEach((n) => n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }))
    return Promise.resolve()
  }
  const to = card.getBoundingClientRect()
  const from = t.rect
  const fly = t.node
  fly.classList.remove('hdr', 'narrow')
  fly.classList.add('fly')
  fly.querySelectorAll('.l-home').forEach((n) => n.remove())
  const homeLayer = card.querySelector('.l-home')?.cloneNode(true) as HTMLElement | undefined
  if (homeLayer) {
    clean(homeLayer)
    fly.insertBefore(homeLayer, fly.firstChild)
  }
  fly.style.setProperty('--hw', `${to.width}px`)
  fly.style.setProperty('--rw2', `${from.width}px`)
  fly.style.setProperty('--rh2', `${from.height}px`)
  fly.style.setProperty('--ch', `${to.height}px`)
  shift.appendChild(fly)
  card.style.visibility = 'hidden'
  items.forEach((n) => n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 80, easing: 'ease-out', fill: 'backwards' }))
  const lh = fly.querySelector<HTMLElement>('.l-home')
  const lr = fly.querySelector<HTMLElement>('.l-room')
  const r0 = parseFloat(getComputedStyle(card).borderRadius) || 28
  const r1 = parseFloat(getComputedStyle(fly).borderRadius) || 28
  const q = new Spring(1, { ...RESIZE, eps: 0.0008 })
  q.on = (v) => {
    fly.style.borderRadius = `${lerp(r0, r1, clamp(v, 0, 1))}px`
    fly.style.left = `${lerp(to.left, from.left, v)}px`
    fly.style.top = `${lerp(to.top, from.top, v)}px`
    fly.style.width = `${lerp(to.width, from.width, v)}px`
    fly.style.height = `${lerp(to.height, from.height, v)}px`
    if (lh) lh.style.opacity = String(1 - clamp(v * 2.4, 0, 1))
    if (lr) lr.style.opacity = String(clamp((v - 0.35) * 2.2, 0, 1))
  }
  q.on(1)
  return q.to(0).then(() => {
    card.style.visibility = ''
    fly.remove()
  })
}

