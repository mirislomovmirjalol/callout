import { createStore } from '@/lib/app/store'

/**
 * Push-to-talk bridge. No React in here.
 *
 * Two sources feed one `held` flag:
 *  - the Callout PTT helper (Windows .exe) over ws://127.0.0.1:<port>, which sees
 *    global key/mouse input even while CS2 has focus;
 *  - an in-page key (default Backquote) that works while this tab is focused.
 *
 * Whoever calls startPttBridge() decides when PTT matters (transmitMode === 'ptt');
 * nothing runs between startPttBridge() and stopPttBridge().
 */

type PttStatus = 'off' | 'connecting' | 'connected' | 'unavailable'

export interface PttState {
  status: PttStatus
  /** helperHeld || inPageHeld. This is what the audio engine should follow. */
  held: boolean
  /** Helper binding, e.g. "Mouse 4" or "F9". null until the helper has said hello. */
  key: string | null
  /** Why status is 'unavailable'. Human-readable, safe to show as help text. */
  error?: string
  helperHeld: boolean
  inPageHeld: boolean
  /** KeyboardEvent.code of the in-page key, e.g. "Backquote". */
  inPageKey: string
  /** True while the helper waits for the next key/mouse button to bind. */
  rebinding: boolean
  /** Helper version string once connected. */
  helperVersion: string | null
}

const DEFAULT_PORT = 47115
const RECONNECT_MS = 3000
const REBIND_UI_TIMEOUT_MS = 16_000 // helper gives up after 15 s
const FAILURES_BEFORE_UNAVAILABLE = 2
const KEY_STORAGE = 'callout.pttInPageKey'
const DEFAULT_IN_PAGE_KEY = 'Backquote'

function loadInPageKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) || DEFAULT_IN_PAGE_KEY
  } catch {
    return DEFAULT_IN_PAGE_KEY
  }
}

export const pttStore = createStore<PttState>({
  status: 'off',
  held: false,
  key: null,
  error: undefined,
  helperHeld: false,
  inPageHeld: false,
  inPageKey: loadInPageKey(),
  rebinding: false,
  helperVersion: null,
})

let started = false
let port = DEFAULT_PORT
let ws: WebSocket | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let rebindTimer: ReturnType<typeof setTimeout> | null = null
let failures = 0

/** Single place that keeps `held` consistent with its two sources. */
function update(partial: Partial<PttState>): void {
  const s = { ...pttStore.get(), ...partial }
  s.held = s.helperHeld || s.inPageHeld
  pttStore.set((prev) => {
    const keys = Object.keys(s) as Array<keyof PttState>
    return keys.every((k) => Object.is(prev[k], s[k])) ? prev : s
  })
}

function clearRebindTimer(): void {
  if (rebindTimer) clearTimeout(rebindTimer)
  rebindTimer = null
}

// ---------------------------------------------------------------- helper socket

async function describeFailure(): Promise<string> {
  const base =
    "Can't reach the Callout PTT helper. Start callout-ptt.exe on this PC and keep its window open."
  try {
    // Chrome's Local Network Access permission (the name changed between versions).
    for (const name of ['local-network-access', 'loopback-network']) {
      try {
        const res = await navigator.permissions.query({ name } as unknown as PermissionDescriptor)
        if (res.state === 'denied') {
          return 'Your browser blocked this site from talking to the PTT helper on your PC. Allow "Local network access" for this site in the address-bar lock menu, then reload.'
        }
        break
      } catch {
        /* unknown permission name in this browser */
      }
    }
  } catch {
    /* no Permissions API */
  }
  return base + ' If it is running, allow "Local network access" for this site when the browser asks.'
}

function noteFailure(reason?: string): void {
  failures += 1
  if (failures >= FAILURES_BEFORE_UNAVAILABLE) {
    const current = pttStore.get()
    if (current.status !== 'unavailable') update({ status: 'unavailable', error: reason ?? current.error })
    if (!reason) {
      void describeFailure().then((msg) => {
        if (started && pttStore.get().status === 'unavailable') update({ error: msg })
      })
    }
  }
}

function scheduleReconnect(): void {
  if (!started || retryTimer) return
  retryTimer = setTimeout(() => {
    retryTimer = null
    connect()
  }, RECONNECT_MS)
}

function connect(): void {
  if (!started || ws) return
  if (pttStore.get().status !== 'unavailable') update({ status: 'connecting', error: undefined })

  let socket: WebSocket
  try {
    socket = new WebSocket(`ws://127.0.0.1:${port}`)
  } catch {
    // e.g. Safari refuses ws:// from an https page.
    failures = FAILURES_BEFORE_UNAVAILABLE
    noteFailure(
      "This browser doesn't let https pages talk to a helper on your PC. Use Chrome, Edge or Firefox, or use the in-page key.",
    )
    scheduleReconnect()
    return
  }
  ws = socket
  let opened = false

  socket.onopen = () => {
    if (ws !== socket) return
    opened = true
    failures = 0
    update({ status: 'connected', error: undefined })
  }

  socket.onmessage = (ev) => {
    if (ws !== socket || typeof ev.data !== 'string') return
    let msg: { t?: string; down?: unknown; key?: unknown; version?: unknown }
    try {
      msg = JSON.parse(ev.data)
    } catch {
      return
    }
    switch (msg.t) {
      case 'hello':
        update({
          key: typeof msg.key === 'string' ? msg.key : null,
          helperVersion: msg.version == null ? null : String(msg.version),
        })
        break
      case 'ptt':
        update({ helperHeld: msg.down === true })
        break
      case 'bind':
        clearRebindTimer()
        update({ key: typeof msg.key === 'string' ? msg.key : pttStore.get().key, rebinding: false })
        break
    }
  }

  socket.onerror = () => {
    /* details are never exposed; onclose follows and handles it */
  }

  socket.onclose = () => {
    if (ws !== socket) return
    ws = null
    clearRebindTimer()
    // A dropped socket while the key was held means "released", never "stuck on".
    if (opened) {
      failures = 0
      update({ helperHeld: false, rebinding: false, key: null, helperVersion: null, status: 'connecting' })
    } else {
      update({ helperHeld: false, rebinding: false })
      noteFailure()
    }
    scheduleReconnect()
  }
}

// ------------------------------------------------------------------ in-page key

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || !el.tagName) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.code !== pttStore.get().inPageKey) return
  if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return
  e.preventDefault()
  if (!pttStore.get().inPageHeld) update({ inPageHeld: true })
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.code !== pttStore.get().inPageKey) return
  if (pttStore.get().inPageHeld) update({ inPageHeld: false })
}

function releaseInPage(): void {
  if (pttStore.get().inPageHeld) update({ inPageHeld: false })
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') releaseInPage()
}

function addInPageListeners(): void {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', releaseInPage)
  window.addEventListener('pagehide', releaseInPage)
  document.addEventListener('visibilitychange', onVisibility)
}

function removeInPageListeners(): void {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', releaseInPage)
  window.removeEventListener('pagehide', releaseInPage)
  document.removeEventListener('visibilitychange', onVisibility)
}

// -------------------------------------------------------------------- public API

/** Start listening (helper + in-page key). Safe to call repeatedly. */
export function startPttBridge(helperPort: number = DEFAULT_PORT): void {
  if (started) {
    if (helperPort === port) return
    stopPttBridge()
  }
  started = true
  port = helperPort
  failures = 0
  addInPageListeners()
  connect()
}

/** Stop everything and release. */
export function stopPttBridge(): void {
  started = false
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  clearRebindTimer()
  removeInPageListeners()
  const socket = ws
  ws = null
  if (socket) {
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
    try {
      socket.close()
    } catch {
      /* already closed */
    }
  }
  failures = 0
  update({
    status: 'off',
    error: undefined,
    key: null,
    helperHeld: false,
    inPageHeld: false,
    rebinding: false,
    helperVersion: null,
  })
}

/** Ask the helper to bind the next key or mouse button the user presses. */
export function beginRebind(): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  ws.send(JSON.stringify({ t: 'bind_start' }))
  update({ rebinding: true })
  clearRebindTimer()
  rebindTimer = setTimeout(() => update({ rebinding: false }), REBIND_UI_TIMEOUT_MS)
}

/** Abort a rebind in progress (the helper also accepts Esc). */
export function cancelRebind(): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'bind_cancel' }))
  clearRebindTimer()
  update({ rebinding: false })
}

/** Change the in-page hold-to-talk key. `code` is a KeyboardEvent.code, e.g. "KeyV". */
export function setInPageKey(code: string): void {
  if (!code) return
  try {
    localStorage.setItem(KEY_STORAGE, code)
  } catch {
    /* private mode */
  }
  update({ inPageKey: code, inPageHeld: false })
}
