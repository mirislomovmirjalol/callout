import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { isValidName } from './names-core.ts'

export const SPACE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/

/** `space` is the name in `/r/<space>`. */
export type Route =
  | { page: 'home' }
  | { page: 'download' }
  | { page: 'room'; space: string }
  /** The game side: `/moments` (record, the live match, clips) and `/moments/plans`. Old `/live` and `/settings` links open the first. */
  | { page: 'moments'; tab: MomentsTab }
  /** `/billz`: a room's word name; the page looks it up and opens `/r/<id>`. */
  | { page: 'name'; name: string }
  /** `/q/<code>` the phone approves a PC, `/s/<code>` a squad invite, `/f/<code>` a friend invite. */
  | { page: 'link'; kind: 'q' | 's' | 'f'; code: string }

export const MOMENTS_TABS = ['clips', 'plans'] as const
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
  // A short link: one word, or words joined by hyphens, and not a name a page or file already has (names-core.ts RESERVED).
  const word = /^\/([A-Za-z]+(?:-[A-Za-z]+)*)\/?$/.exec(pathname)
  if (word && isValidName(word[1].toLowerCase())) return { page: 'name', name: word[1].toLowerCase() }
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
