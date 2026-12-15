import { useSyncExternalStore } from 'react'

export const SPACE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/

/** `space` is the name in `/r/<space>`. */
export type Route =
  | { page: 'home' }
  | { page: 'download' }
  | { page: 'room'; space: string }
  /** `/q/<code>` the phone approves a PC, `/s/<code>` a squad invite, `/f/<code>` a friend invite. */
  | { page: 'link'; kind: 'q' | 's' | 'f'; code: string }

const listeners = new Set<() => void>()
let current = location.pathname

function notify() {
  if (location.pathname === current) return
  current = location.pathname
  listeners.forEach((l) => l())
}

window.addEventListener('popstate', notify)

export function navigate(path: string, replace = false) {
  if (path === location.pathname) return
  if (replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  notify()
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
