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
      // The rest fades in 160 ms (SPEC-room-v2, Motion): the dock sinks a little, people and cards shrink to 0.96.
      const rest = { duration: 160, easing: OUT, fill: 'forwards' } as const
      c.querySelectorAll<HTMLElement>('.rm-dock .dock').forEach((d) => d.animate([{ transform: 'none' }, { transform: 'translateY(16px)' }], rest))
      c.querySelectorAll<HTMLElement>('.person, .rm-alone, .rm-check, .nudge').forEach((n) => n.animate([{ transform: 'none' }, { transform: 'scale(.96)' }], rest))
      c.animate([{ opacity: 1 }, { opacity: 0 }], rest).onfinish = () => c.remove()
    }
    snap('.pg-room')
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

/** People rise in one after another: quick at first, then closer together (SPEC-room-v2, Motion: Joining). */
const PEOPLE_DELAYS = [90, 130, 160, 185, 205, 222]

/**
 * What arrives with the room, whichever way the card came: people rise 18 px from 0.9, staggered; the dock rises after
 * 200 ms; the side panel slides 16 px in after 160 ms. The mic check comes last (riseIn).
 */
function arrive({ people, dock }: InCtx) {
  const ease = { easing: OUT, fill: 'backwards' } as const
  people.forEach((p, i) => p.animate([{ opacity: 0, transform: 'translateY(18px) scale(.9)' }, { opacity: 1, transform: 'none' }], { ...ease, duration: 420, delay: PEOPLE_DELAYS[i] ?? 230 }))
  if (dock) {
    dock.style.opacity = ''
    dock.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { ...ease, duration: 320, delay: 200 })
  }
  document.querySelector<HTMLElement>('.rm-panel:not([data-leaving])')?.animate([{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }], { ...ease, duration: 360, delay: 160 })
}

/** Reduced motion: everything is a 200 ms crossfade. */
function crossfade({ hdr, people, dock }: InCtx) {
  hdr.style.visibility = ''
  if (dock) dock.style.opacity = ''
  for (const n of [hdr, dock, document.querySelector<HTMLElement>('.rm-panel'), ...people]) n?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
}

/** Joining with nothing that travelled (a reload, a link): the card rises from below on the resize spring, the rest arrives. */
export function enterRoom(ctx: InCtx) {
  if (reducedMotion()) return crossfade(ctx)
  const { hdr } = ctx
  hdr.style.visibility = ''
  const dy = Math.min(260, window.innerHeight * 0.32)
  const sp = new Spring(1, { ...RESIZE, eps: 0.0008 })
  sp.on = (v) => (hdr.style.transform = v ? `translateY(${dy * v}px) scale(${1 - 0.1 * v})` : '')
  sp.on(1)
  void sp.to(0)
  arrive(ctx)
}

/** The mic check card: last into the room, 360 ms after the given delay. */
export function riseIn(el: HTMLElement, delay: number) {
  if (reducedMotion()) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
    return
  }
  el.animate([{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay, easing: OUT, fill: 'backwards' })
}

/** Home or lobby to Room: the card grows and travels to the header while the people, the dock and the panel arrive. */
export function flyIn(t: Travel, { hdr, people, dock }: InCtx): Promise<void> {
  const shift = shiftEl()
  if (!shift) return Promise.resolve()
  if (reducedMotion()) {
    fadeOutPage(t.page, shift)
    // The room hid these while it waited for the trip: nothing travels now, so give them back.
    crossfade({ hdr, people, dock })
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

  arrive({ hdr, people, dock })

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

