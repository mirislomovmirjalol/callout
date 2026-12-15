import { useSyncExternalStore } from 'react'

export const SPACE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
/** @deprecated old name from when spaces were called rooms. */
export const ROOM_RE = SPACE_RE

/** `space` is the name in `/r/<space>`; `room` is the same value under its old name. */
export type Route = { page: 'home' } | { page: 'room'; space: string; room: string }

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

// Old names, kept so existing callers keep working.
export const sanitizeRoom = sanitizeSpace
export const finalizeRoom = finalizeSpace
export const randomRoomName = randomSpaceName

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function parse(pathname: string): Route {
  const match = /^\/r\/([^/]+)\/?$/.exec(pathname)
  if (match) {
    const space = finalizeSpace(safeDecode(match[1]))
    if (SPACE_RE.test(space)) return { page: 'room', space, room: space }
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
