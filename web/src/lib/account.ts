import { GLYPHS, OBJECT_COLORS, registerSquadTitle, roomOfSquad, type GlyphName, type ObjectColor } from './identity'
import { rememberMyColor } from './me'
import { pushNotice } from './notices'
import { settingsStore, updateSettings } from './settings'
import { createStore, useStore } from './store'
import tokens from '@shared/tokens.json'

/**
 * Optional accounts. Only the Cloudflare Worker has `/api/*`; against the Go server (or with no database) the
 * config call fails, `available` stays false and the whole interface hides the account parts.
 */

export interface Look {
  color: ObjectColor
  glyph: GlyphName
}
export interface AccountUser {
  id: string
  name: string
  invisible: boolean
  /** Null until the person has picked a look (a new account is asked once). */
  color: ObjectColor | null
  glyph: GlyphName | null
}
export interface SquadSummary extends Look {
  id: string
  name: string
  room: string
  role: 'host' | 'guest'
  locked: boolean
  members: number
}
export interface Friend {
  uid: string
  name: string
  color: ObjectColor | null
  glyph: GlyphName | null
}
export interface Presence {
  online: boolean
  squad: { id: string; name: string } | null
}
export interface Providers {
  google: boolean
  telegram: boolean
  steam: boolean
  test: boolean
}

interface AccountState {
  /** The first look at the server has finished. */
  loaded: boolean
  available: boolean
  providers: Providers
  user: AccountUser | null
  deviceKind: 'phone' | 'pc' | null
  squads: SquadSummary[]
  friends: Friend[]
  incoming: Friend[]
  presence: Record<string, Presence>
  /** The account socket is open (presence is live). */
  live: boolean
}

const NONE: Providers = { google: false, telegram: false, steam: false, test: false }
export const accountStore = createStore<AccountState>({
  loaded: false,
  available: false,
  providers: NONE,
  user: null,
  deviceKind: null,
  squads: [],
  friends: [],
  incoming: [],
  presence: {},
  live: false,
})
export const useAccount = <T>(select: (s: AccountState) => T) => useStore(accountStore, select)

const asColor = (v: unknown): ObjectColor | null => (OBJECT_COLORS.includes(v as ObjectColor) ? (v as ObjectColor) : null)
const asGlyph = (v: unknown): GlyphName | null => (GLYPHS.includes(v as GlyphName) ? (v as GlyphName) : null)

/** The circle colour (an index into the teammate palette) that matches an object colour name. */
const HEX: Record<ObjectColor, string> = { blue: '#1E9BFF', green: '#14B86A', orange: '#FF8A1F', red: '#FF3B47', violet: '#8B4DFF', teal: '#10B5C4', pink: '#F03FA8', gold: '#E9A90C', graphite: '#2B2B2E' }
export function personIndex(color: ObjectColor | null | undefined): number {
  if (!color) return 0
  const i = tokens.people.findIndex((h) => h.toLowerCase() === HEX[color].toLowerCase())
  return i < 0 ? 0 : i
}

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

/** JSON in, JSON out, the session cookie rides along. Throws ApiError, or a plain Error when the server is no Worker. */
export async function api<T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let json: unknown = null
  try {
    json = await res.json()
  } catch {
    throw new Error('no_api')
  }
  if (!res.ok) throw new ApiError(res.status, String((json as { error?: string } | null)?.error ?? 'server_error'))
  return json as T
}

let loading: Promise<void> | null = null

/** Looks at the server once, and again after a sign-in or sign-out. */
export function loadAccount(force = false): Promise<void> {
  if (loading && !force) return loading
  loading = (async () => {
    try {
      const cfg = await api<{ providers: Providers }>('/config')
      if (!cfg.providers) throw new Error('no_api')
      accountStore.patch({ available: true, providers: { ...NONE, ...cfg.providers } })
    } catch {
      accountStore.patch({ loaded: true, available: false })
      return
    }
    await refreshMe()
    // No way to sign in and nobody signed in: the account controls would lead nowhere, so they stay hidden.
    const { providers, user } = accountStore.get()
    if (!user && !(providers.google || providers.telegram || providers.test)) accountStore.patch({ available: false })
    accountStore.patch({ loaded: true })
  })()
  return loading
}

async function refreshMe() {
  try {
    const me = await api<{ user: { id: string; name: string; invisible: boolean; color?: string | null; glyph?: string | null }; device: { kind: 'phone' | 'pc' } }>('/me')
    const user: AccountUser = { id: me.user.id, name: me.user.name, invisible: me.user.invisible, color: asColor(me.user.color), glyph: asGlyph(me.user.glyph) }
    accountStore.patch({ user, deviceKind: me.device.kind })
    // One name and one colour everywhere: the account's, unless the person typed another name on this device.
    if (!settingsStore.get().nickname.trim()) updateSettings({ nickname: user.name })
    if (user.color) rememberMyColor(personIndex(user.color))
    await Promise.all([refreshSquads(), refreshFriends()])
    openSocket()
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) clearUser()
  }
}

function clearUser() {
  closeSocket()
  accountStore.patch({ user: null, deviceKind: null, squads: [], friends: [], incoming: [], presence: {}, live: false })
}

export async function refreshSquads() {
  try {
    const r = await api<{ squads: Array<Omit<SquadSummary, 'color' | 'glyph'> & { color: string; glyph: string }> }>('/squads')
    const squads = r.squads.map((s) => ({ ...s, color: asColor(s.color) ?? 'violet', glyph: asGlyph(s.glyph) ?? 'bolt' }))
    for (const s of squads) registerSquadTitle(s.room, s.name)
    accountStore.patch({ squads })
  } catch {
    // keep what we had
  }
}

export async function refreshFriends() {
  try {
    const r = await api<{ friends: Friend[]; incoming: Friend[] }>('/friends')
    const fix = (f: Friend): Friend => ({ ...f, color: asColor(f.color), glyph: asGlyph(f.glyph) })
    accountStore.patch({ friends: r.friends.map(fix), incoming: r.incoming.map(fix) })
  } catch {
    // keep what we had
  }
}

export async function saveLook(look: Partial<Look> & { name?: string }) {
  await api('/me', 'PATCH', look)
  const user = accountStore.get().user
  if (!user) return
  const next = { ...user, ...look }
  accountStore.patch({ user: next })
  if (look.color) rememberMyColor(personIndex(look.color))
  if (look.name) updateSettings({ nickname: look.name })
}

export async function setInvisible(invisible: boolean) {
  await api('/me', 'PATCH', { invisible })
  const user = accountStore.get().user
  if (user) accountStore.patch({ user: { ...user, invisible } })
}

export async function signOut() {
  try {
    await api('/logout', 'POST', {})
  } catch {
    // signed out on our side anyway
  }
  clearUser()
}

/** Called once a sign-in finished (QR claimed, dev login, a redirect back from a provider). */
export async function signedIn() {
  await loadAccount(true)
}

export const isPhoneDevice = () => /iPhone|iPad|Android.+Mobile|Mobile.+Android/i.test(navigator.userAgent) || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700)

/** Start of a provider sign-in: a full page redirect to the Worker, which comes back to `next`. */
export function providerUrl(provider: 'google' | 'telegram', next: string, kind: 'phone' | 'pc' = isPhoneDevice() ? 'phone' : 'pc'): string {
  return `/api/auth/${provider}/start?kind=${kind}&next=${encodeURIComponent(next)}`
}

/** The test-only sign-in (a build with the test provider and ENV=dev). */
export async function devSignIn(name: string, kind: 'phone' | 'pc' = isPhoneDevice() ? 'phone' : 'pc') {
  const KEY = 'callout.dev.id'
  let id = localStorage.getItem(KEY)
  if (!id) {
    id = Math.random().toString(36).slice(2, 12)
    localStorage.setItem(KEY, id)
  }
  const r = await api<{ new: boolean }>('/auth/test', 'POST', { id, name, kind })
  await signedIn()
  return r.new
}

export const squadFor = (room: string): SquadSummary | undefined => accountStore.get().squads.find((s) => s.room === room)
export const squadRoom = roomOfSquad

/* ------------------------------------------------------------------ account socket (friend presence) */

let sock: WebSocket | null = null
let retry = 0
let retryTimer = 0
let pingTimer = 0
let wantSocket = false

function openSocket() {
  wantSocket = true
  if (sock) return
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const ws = new WebSocket(`${scheme}://${location.host}/api/ws`)
  sock = ws
  ws.onopen = () => {
    retry = 0
    accountStore.patch({ live: true })
    window.clearInterval(pingTimer)
    pingTimer = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"t":"ping"}'), 30_000)
  }
  ws.onmessage = (e) => {
    let m: { t?: string; [k: string]: unknown }
    try {
      m = JSON.parse(String(e.data))
    } catch {
      return
    }
    onSocketMessage(m)
  }
  ws.onclose = () => {
    window.clearInterval(pingTimer)
    if (sock === ws) sock = null
    accountStore.patch({ live: false })
    if (!wantSocket) return
    window.clearTimeout(retryTimer)
    retryTimer = window.setTimeout(openSocket, Math.min(30_000, 1000 * 2 ** retry++))
  }
}

function closeSocket() {
  wantSocket = false
  window.clearTimeout(retryTimer)
  window.clearInterval(pingTimer)
  const ws = sock
  sock = null
  if (ws) {
    ws.onclose = null
    ws.close()
  }
}

function onSocketMessage(m: { t?: string; [k: string]: unknown }) {
  const presence = { ...accountStore.get().presence }
  switch (m.t) {
    case 'hello': {
      const roster = (m.friends as Array<{ uid: string; online: boolean; squad: Presence['squad'] }>) ?? []
      const next: Record<string, Presence> = {}
      for (const f of roster) next[f.uid] = { online: f.online, squad: f.squad }
      accountStore.patch({ presence: next })
      return
    }
    case 'presence': {
      presence[String(m.uid)] = { online: Boolean(m.online), squad: (m.squad as Presence['squad']) ?? null }
      accountStore.patch({ presence })
      return
    }
    case 'friend': {
      void refreshFriends()
      if (m.ev === 'request') pushNotice('info', `${String(m.name)} wants to be your friend.`)
      else if (m.ev === 'accepted') pushNotice('info', `${String(m.name)} is your friend now.`)
      return
    }
    case 'invisible': {
      const user = accountStore.get().user
      if (user) accountStore.patch({ user: { ...user, invisible: Boolean(m.on) } })
      return
    }
    case 'signed_out':
      clearUser()
      pushNotice('info', 'This device was signed out.')
      return
  }
}
