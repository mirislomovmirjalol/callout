import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

export const SPACE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/

/** `space` is the name in `/r/<space>`. */
export type Route =
  | { page: 'home' }
  | { page: 'download' }
  | { page: 'room'; space: string }
  /** The game side, its own service: `/moments` (clips), `/moments/live`, `/moments/plans`, `/moments/settings`. */
  | { page: 'moments'; tab: MomentsTab }
  /** `/q/<code>` the phone approves a PC, `/s/<code>` a squad invite, `/f/<code>` a friend invite. */
  | { page: 'link'; kind: 'q' | 's' | 'f'; code: string }

export const MOMENTS_TABS = ['clips', 'live', 'plans', 'settings'] as const
export type MomentsTab = (typeof MOMENTS_TABS)[number]
export const momentsPath = (tab: MomentsTab) => (tab === 'clips' ? '/moments' : `/moments/${tab}`)

const listeners = new Set<() => void>()
let current = location.pathname

function notify() {
  if (location.pathname === current) return
  current = location.pathname
  listeners.forEach((l) => l())
}

window.addEventListener('popstate', notify)

/** How a page change looks: `service` (Comms and Moments swap), `tab` (a Moments section), or nothing special. */
export type Motion = 'service' | 'tab' | undefined

type VTDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }
const canTransition = () => typeof (document as VTDoc).startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Service switches and Moments sections cross-fade with the View Transitions API where the browser has it.
 * The page renders synchronously inside the transition (flushSync), so the new snapshot is the new page.
 * Elsewhere, and with reduced motion, it is a plain swap (pages bring their own small entrance in CSS).
 */
export function navigate(path: string, replace = false, motion?: Motion) {
  if (path === location.pathname) return
  const swap = () => {
    if (replace) history.replaceState(null, '', path)
    else history.pushState(null, '', path)
    notify()
  }
  if (!motion || !canTransition()) return swap()
  const root = document.documentElement
  root.dataset.vt = motion
  const t = (document as VTDoc).startViewTransition!(() => flushSync(swap))
  void t.finished.finally(() => {
    if (root.dataset.vt === motion) delete root.dataset.vt
  })
}

/** Lowercase, spaces to hyphens, strip anything outside [a-z0-9-], cap at 40. */
export function sanitizeSpace(input: string): string {
  return input
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 40)
}

/** Same as sanitizeSpace, but also drops leading hyphens so the server accepts it. */
export function finalizeSpace(input: string): string {
  return sanitizeSpace(input).replace(/^-+/, '')
}

export function randomSpaceName(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(3))
  return 'squad-' + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function parse(pathname: string): Route {
  if (/^\/download\/?$/.test(pathname)) return { page: 'download' }
  const mo = /^\/moments(?:\/([a-z]+))?\/?$/.exec(pathname)
  if (mo) return { page: 'moments', tab: (MOMENTS_TABS as readonly string[]).includes(mo[1]) ? (mo[1] as MomentsTab) : 'clips' }
  const link = /^\/([qsf])\/([A-Za-z0-9_-]{6,64})\/?$/.exec(pathname)
  if (link) return { page: 'link', kind: link[1] as 'q' | 's' | 'f', code: link[2] }
  const match = /^\/r\/([^/]+)\/?$/.exec(pathname)
  if (match) {
    const space = finalizeSpace(safeDecode(match[1]))
    if (SPACE_RE.test(space)) return { page: 'room', space }
  }
  return { page: 'home' }
}

let cachedPath = ''
let cachedRoute: Route = { page: 'home' }

function snapshot(): Route {
  if (current !== cachedPath) {
    cachedPath = current
    cachedRoute = parse(current)
  }
  return cachedRoute
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, snapshot)
}
