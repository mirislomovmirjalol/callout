import { accountStore, api, ApiError } from './account'
import { GLYPHS, OBJECT_COLORS, roomLook, type GlyphName, type ObjectColor } from '@/lib/room/identity'
import { placesSnapshot, replacePlaces, placesStore, setHere } from '@/lib/audio/places'
import { cleanItems, playbook, replacePlaybook, type PlanItem } from '@/lib/game/playbook'
import { cleanPlaces, type Place } from '@/lib/audio/places-core'
import { recentSnapshot, replaceRecent, subscribeRecent, type RecentSpace } from '@/lib/room/recent'
import { settingsStore, updateSettings, type Settings } from '@/lib/app/settings'
import {
  capLive,
  cleanPrefs,
  fitSize,
  live,
  mergeItems,
  mergePrefs,
  pickPrefs,
  pushKey,
  sameJson,
  type Item,
  type Prefs,
  type PutResult,
  type Versioned,
} from './sync-core'

/**
 * Account sync. After sign-in the page reads `/api/data`, merges it with what is on this device (item by item, the
 * newest `at` wins, removals are remembered) and writes the result back a moment after every change. It never
 * blocks joining a room and never loops: a stale answer is merged and retried a few times at most.
 */

const KEY = 'callout.sync.v1'
const DEBOUNCE_MS = 2000
const RETRY_MS = 30_000
const MAX_ROOMS = 8

type Key = 'rooms' | 'places' | 'prefs' | 'plans'

interface Meta {
  uid: string | null
  /** `at` of the copy the server had when this device last looked, per key. */
  base: Record<Key, number | null>
  /** When one of the synced preferences last changed here. 0 until it does: defaults never overwrite the account. */
  prefsAt: number
}
const fresh = (): Meta => ({ uid: null, base: { rooms: null, places: null, prefs: null, plans: null }, prefsAt: 0 })

function loadMeta(): Meta {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (raw && typeof raw === 'object') {
      const r = raw as Partial<Meta>
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
      return { uid: typeof r.uid === 'string' ? r.uid : null, base: { rooms: num(r.base?.rooms), places: num(r.base?.places), prefs: num(r.base?.prefs), plans: num(r.base?.plans) }, prefsAt: num(r.prefsAt) ?? 0 }
    }
  } catch {
    // start fresh
  }
  return fresh()
}
let meta = loadMeta()
function saveMeta() {
  try {
    localStorage.setItem(KEY, JSON.stringify(meta))
  } catch {
    // the account just gets asked again next time
  }
}

/* ------------------------------------------------------------------ rooms as synced items */

interface RoomItem extends Item {
  space: string
  name?: string
  color?: ObjectColor
  glyph?: GlyphName
}
const roomId = (r: RoomItem) => r.space
const SPACE = /^[a-z0-9][a-z0-9-]{0,39}$/
/** A squad's room comes with the account, not with this list. */
const syncable = (space: string) => SPACE.test(space) && !space.startsWith('sq-')

function cleanRooms(raw: unknown): RoomItem[] {
  if (!Array.isArray(raw)) return []
  const out: RoomItem[] = []
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) continue
    const x = r as Record<string, unknown>
    if (typeof x.space !== 'string' || !syncable(x.space) || typeof x.at !== 'number' || !Number.isFinite(x.at)) continue
    if (x.gone === true) {
      out.push({ space: x.space, at: x.at, gone: true })
      continue
    }
    const look = roomLook(x.space)
    out.push({
      space: x.space,
      at: x.at,
      name: typeof x.name === 'string' ? x.name.slice(0, 40) : '',
      color: OBJECT_COLORS.includes(x.color as ObjectColor) ? (x.color as ObjectColor) : look.color,
      glyph: GLYPHS.includes(x.glyph as GlyphName) ? (x.glyph as GlyphName) : look.glyph,
    })
  }
  return out
}

function localRooms(): RoomItem[] {
  const { list, gone } = recentSnapshot()
  return [
    ...list.filter((r) => syncable(r.space)).map((r) => ({ space: r.space, at: r.at, name: r.name, color: r.color, glyph: r.glyph })),
    ...gone.filter((g) => syncable(g.space)).map((g) => ({ space: g.space, at: g.at, gone: true as const })),
  ]
}

function applyRooms(items: RoomItem[]) {
  const squads = recentSnapshot().list.filter((r) => !syncable(r.space))
  const liveItems = live(items).slice(0, MAX_ROOMS)
  const list: RecentSpace[] = liveItems.map((r) => ({ space: r.space, at: r.at, name: r.name ?? '', color: r.color ?? roomLook(r.space).color, glyph: r.glyph ?? roomLook(r.space).glyph }))
  const gone = items.filter((r) => r.gone).map((r) => ({ space: r.space, at: r.at }))
  replaceRecent([...list, ...squads].sort((a, b) => b.at - a.at), gone)
}

const roomsOut = (items: RoomItem[]) => fitSize(capLive(items, MAX_ROOMS))
const placesOut = (items: Place[]) => fitSize(items)

/* ------------------------------------------------------------------ my plans (lib/game/playbook.ts) */

/** The server keeps up to 96 kB of plans (cloud/src/api/data.rs), counted in UTF-8 bytes. */
const PLANS_BYTES = 94_000
const planId = (p: PlanItem) => p.id
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length
/** Makes the playbook fit: the oldest removals go first, then the plans changed longest ago. */
function plansOut(items: PlanItem[]): PlanItem[] {
  const out = [...items].sort((a, b) => b.at - a.at)
  while (out.length && bytes(out) > PLANS_BYTES) {
    const gone = out.map((x) => !!x.gone).lastIndexOf(true)
    out.splice(gone >= 0 ? gone : out.length - 1, 1)
  }
  return out
}

/* ------------------------------------------------------------------ the server */

interface Remote {
  v: unknown
  at: number
}
interface DataResponse {
  data?: Partial<Record<Key, Remote | null>>
  here?: string | null
}

/** One PUT. `keepalive` lets it outlive the page when the tab is closing. */
async function put(key: Key, v: unknown, at: number, base: number | null, keepalive = false): Promise<PutResult> {
  const res = await fetch(`/api/data/${key}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ v, at, base }),
    keepalive,
  })
  let json: Record<string, unknown> | null = null
  try {
    json = (await res.json()) as Record<string, unknown>
  } catch {
    // no body
  }
  if (res.ok && json && typeof json.at === 'number') return { ok: true, at: json.at }
  if (res.status === 409 && json && typeof json.at === 'number') return { ok: false, stale: { v: json.v, at: json.at } }
  throw new ApiError(res.status, String(json?.error ?? 'server_error'))
}

/* ------------------------------------------------------------------ running */

let running = false
let applying = false
const dirty = new Set<Key>()
let timer = 0
let retries = 0
let flushing: Promise<void> | null = null
let again = false
const unsub: Array<() => void> = []

const noteDirty = (key: Key) => {
  if (applying || !running) return
  dirty.add(key)
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void flushNow(), DEBOUNCE_MS)
}

const withApplying = (fn: () => void) => {
  applying = true
  try {
    fn()
  } finally {
    applying = false
  }
}

function applyPrefs(p: Versioned<Prefs>) {
  const clean = cleanPrefs(p.v)
  withApplying(() => updateSettings(clean as Partial<Settings>))
  meta.prefsAt = p.at
}

/** Looks at the account once, merges it with this device, and starts watching for changes. */
export async function startSync(): Promise<void> {
  if (running) return
  const user = accountStore.get().user
  if (!user) return
  let res: DataResponse
  try {
    res = await api<DataResponse>('/data')
  } catch {
    // No data on this server, or it could not be reached: try again when the page is looked at next.
    armRetryOnFocus()
    return
  }
  if (running || accountStore.get().user?.id !== user.id) return
  running = true
  if (meta.uid !== user.id) meta = { ...fresh(), uid: user.id, prefsAt: meta.prefsAt }
  const data = res.data ?? {}
  const now = Date.now()
  const push: Key[] = []

  // rooms
  {
    const remote = data.rooms ? cleanRooms(data.rooms.v) : []
    const local = localRooms()
    const merged = capLive(mergeItems(local, remote, roomId, now), MAX_ROOMS)
    meta.base.rooms = data.rooms?.at ?? null
    if (!sameJson(merged, local)) withApplying(() => applyRooms(merged))
    if (!sameJson(merged, mergeItems(remote, [], roomId, now))) push.push('rooms')
  }
  // places
  {
    const remote = data.places ? cleanPlaces(data.places.v) : []
    const local = placesSnapshot()
    const merged = mergeItems(local, remote, (p) => p.id, now)
    meta.base.places = data.places?.at ?? null
    if (!sameJson(merged, local)) withApplying(() => replacePlaces(merged))
    if (!sameJson(merged, mergeItems(remote, [], (p) => p.id, now))) push.push('places')
  }
  // plans
  {
    const remote = data.plans ? cleanItems(data.plans.v) : []
    const local = playbook.get().items
    const merged = mergeItems(local, remote, planId, now)
    meta.base.plans = data.plans?.at ?? null
    if (!sameJson(merged, mergeItems(local, [], planId, now))) withApplying(() => replacePlaybook(merged))
    if (!sameJson(merged, mergeItems(remote, [], planId, now))) push.push('plans')
  }
  // prefs
  {
    const remote: Versioned<Prefs> | null = data.prefs ? { v: cleanPrefs(data.prefs.v), at: data.prefs.at } : null
    const local: Versioned<Prefs> = { v: pickPrefs(settingsStore.get() as unknown as Record<string, unknown>), at: meta.prefsAt }
    const winner = mergePrefs(local, remote)
    meta.base.prefs = data.prefs?.at ?? null
    if (winner && winner === remote) applyPrefs(remote)
    else if (winner && winner.at > 0 && winner.at !== (remote?.at ?? -1)) push.push('prefs')
  }
  saveMeta()

  prevPrefs = JSON.stringify(pickPrefs(settingsStore.get() as unknown as Record<string, unknown>))
  unsub.push(subscribeRecent(() => noteDirty('rooms')))
  unsub.push(placesStore.subscribe(() => noteDirty('places')))
  unsub.push(playbook.subscribe(() => noteDirty('plans')))
  unsub.push(settingsStore.subscribe(onSettings))
  window.addEventListener('pagehide', onPageHide)
  document.addEventListener('visibilitychange', onVisibility)
  unsub.push(() => {
    window.removeEventListener('pagehide', onPageHide)
    document.removeEventListener('visibilitychange', onVisibility)
  })

  // Where you are now: a place saved for this network is used (once), with a notice.
  setHere(typeof res.here === 'string' && res.here ? res.here : null)

  for (const k of push) dirty.add(k)
  if (dirty.size) void flushNow()
}

let prevPrefs = ''
function onSettings() {
  const next = JSON.stringify(pickPrefs(settingsStore.get() as unknown as Record<string, unknown>))
  if (next === prevPrefs) return
  prevPrefs = next
  if (applying) return
  meta.prefsAt = Date.now()
  saveMeta()
  noteDirty('prefs')
}

function onVisibility() {
  if (document.visibilityState === 'hidden' && dirty.size) void flushNow()
}

/** The page is going away: send what is waiting, once, and do not wait for the answer. */
function onPageHide() {
  window.clearTimeout(timer)
  for (const key of [...dirty]) {
    const body = snapshot(key)
    if (body) void put(key, body.v, body.at, meta.base[key], true).catch(() => undefined)
  }
}

function snapshot(key: Key): { v: unknown; at: number } | null {
  if (key === 'rooms') return { v: roomsOut(localRooms()), at: Date.now() }
  if (key === 'places') return { v: placesOut(placesSnapshot()), at: Date.now() }
  if (key === 'plans') return { v: plansOut(playbook.get().items), at: Date.now() }
  if (meta.prefsAt <= 0) return null
  return { v: pickPrefs(settingsStore.get() as unknown as Record<string, unknown>), at: meta.prefsAt }
}

async function sendKey(key: Key): Promise<'ok' | 'gave_up'> {
  const now = () => Date.now()
  if (key === 'rooms') {
    return pushKey<RoomItem[]>({
      getLocal: localRooms,
      getBase: () => meta.base.rooms,
      setBase: (a) => (meta.base.rooms = a),
      merge: (l, r) => capLive(mergeItems(l, cleanRooms(r), roomId, now()), MAX_ROOMS),
      applyLocal: (v) => withApplying(() => applyRooms(v)),
      put: (v, at, base) => put('rooms', roomsOut(v), at, base),
      now,
    })
  }
  if (key === 'places') {
    return pushKey<Place[]>({
      getLocal: placesSnapshot,
      getBase: () => meta.base.places,
      setBase: (a) => (meta.base.places = a),
      merge: (l, r) => mergeItems(l, cleanPlaces(r), (p) => p.id, now()),
      applyLocal: (v) => withApplying(() => replacePlaces(v)),
      put: (v, at, base) => put('places', placesOut(v), at, base),
      now,
    })
  }
  if (key === 'plans') {
    return pushKey<PlanItem[]>({
      getLocal: () => playbook.get().items,
      getBase: () => meta.base.plans,
      setBase: (a) => (meta.base.plans = a),
      merge: (l, r) => mergeItems(l, cleanItems(r), planId, now()),
      applyLocal: (v) => withApplying(() => replacePlaybook(v)),
      put: (v, at, base) => put('plans', plansOut(v), at, base),
      now,
    })
  }
  return pushKey<Versioned<Prefs>>({
    getLocal: () => ({ v: pickPrefs(settingsStore.get() as unknown as Record<string, unknown>), at: meta.prefsAt }),
    getBase: () => meta.base.prefs,
    setBase: (a) => (meta.base.prefs = a),
    merge: (l, r, at) => mergePrefs(l, { v: cleanPrefs(r), at }) ?? l,
    applyLocal: (v) => applyPrefs(v),
    put: (v, _at, base) => put('prefs', v.v, v.at, base),
    now,
  })
}

/** Sends every key that changed. One run at a time; a change that comes meanwhile is picked up by one more run. */
export function flushNow(): Promise<void> {
  if (!running) return Promise.resolve()
  window.clearTimeout(timer)
  if (flushing) {
    again = true
    return flushing
  }
  flushing = (async () => {
    do {
      again = false
      for (const key of [...dirty]) {
        if (!running) return
        dirty.delete(key)
        if (key === 'prefs' && meta.prefsAt <= 0) continue
        try {
          const r = await sendKey(key)
          if (r === 'gave_up') continue // the next change sends it again
          retries = 0
        } catch (e) {
          // Cannot reach the server (or it said no): keep it for another go, a few times at most.
          if (!(e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429)) dirty.add(key)
        }
        saveMeta()
      }
    } while (again && running)
    if (dirty.size && running && retries < 3) {
      retries++
      timer = window.setTimeout(() => void flushNow(), RETRY_MS)
    }
  })().finally(() => {
    flushing = null
  })
  return flushing
}

export function stopSync() {
  running = false
  window.clearTimeout(timer)
  unsub.splice(0).forEach((f) => f())
  dirty.clear()
  retries = 0
  again = false
  disarmRetry()
}

/** The first look failed: look again when the person comes back to the page, once. */
let retryArmed = false
function armRetryOnFocus() {
  if (retryArmed) return
  retryArmed = true
  document.addEventListener('visibilitychange', onBack)
  window.addEventListener('online', onBack)
}
function disarmRetry() {
  retryArmed = false
  document.removeEventListener('visibilitychange', onBack)
  window.removeEventListener('online', onBack)
}
function onBack() {
  if (document.visibilityState === 'hidden') return
  disarmRetry()
  void startSync()
}
