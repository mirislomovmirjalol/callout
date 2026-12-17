// The pure half of account sync: how two copies of a list, or of the prefs, become one. No imports on purpose: it runs
// under plain node for the tests (web/tests). The stateful half, which talks to the server, is sync.ts.

export const DAY_MS = 86_400_000
/** A removed item is remembered this long, so a device that was away cannot bring it back. */
export const TOMBSTONE_DAYS = 90
/** The server keeps at most this much for one key. */
export const MAX_BYTES = 12_000

/** An item of a synced list: `at` is when it last changed, `gone` marks a removal (a tombstone). */
export interface Item {
  at: number
  gone?: boolean
}
export interface Versioned<V> {
  v: V
  at: number
}

const json = (x: unknown) => JSON.stringify(x)
export const sameJson = (a: unknown, b: unknown) => json(a) === json(b)

/** Which of two copies of one item wins: the newer, then a removal, then (so every device agrees) the larger text. */
function winner<T extends Item>(a: T, b: T): T {
  if (a.at !== b.at) return a.at > b.at ? a : b
  if (!!a.gone !== !!b.gone) return a.gone ? a : b
  return json(a) >= json(b) ? a : b
}

/** Merges two lists item by item (newest `at` wins), drops old tombstones, and returns a stable order: newest first. */
export function mergeItems<T extends Item>(local: readonly T[], remote: readonly T[], idOf: (t: T) => string, now: number): T[] {
  const byId = new Map<string, T>()
  for (const item of [...local, ...remote]) {
    const id = idOf(item)
    const have = byId.get(id)
    byId.set(id, have ? winner(have, item) : item)
  }
  const cutoff = now - TOMBSTONE_DAYS * DAY_MS
  return [...byId.values()].filter((t) => !(t.gone && t.at < cutoff)).sort((a, b) => b.at - a.at || (idOf(a) < idOf(b) ? -1 : 1))
}

/** Keeps the newest `max` live items; tombstones always stay (they are small, and they are what stops a revival). */
export function capLive<T extends Item>(items: readonly T[], max: number): T[] {
  let live = 0
  return items.filter((t) => t.gone || ++live <= max)
}

/** Makes a list fit the server's limit: the oldest tombstones go first, then the oldest live items. */
export function fitSize<T extends Item>(items: readonly T[], maxBytes = MAX_BYTES): T[] {
  const out = [...items].sort((a, b) => b.at - a.at)
  const size = () => json(out).length
  while (out.length > 0 && size() > maxBytes) {
    let drop = -1
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].gone) {
        drop = i
        break
      }
    }
    out.splice(drop >= 0 ? drop : out.length - 1, 1)
  }
  return out
}

/** The live items, in order. */
export const live = <T extends Item>(items: readonly T[]): T[] => items.filter((t) => !t.gone)

/** Two whole values with one `at` each: the newer wins as a whole. A `null` loses to anything, and `at` 0 means untouched. */
export function mergePrefs<V>(local: Versioned<V> | null, remote: Versioned<V> | null): Versioned<V> | null {
  if (!local || local.at <= 0) return remote ?? (local && local.at > 0 ? local : null)
  if (!remote) return local
  if (local.at !== remote.at) return local.at > remote.at ? local : remote
  return json(local.v) >= json(remote.v) ? local : remote
}

/* ------------------------------------------------------------------ prefs */

export const PREF_KEYS = ['volumes', 'localMutes', 'soundMutes', 'priority', 'theme', 'cues', 'cueVolume', 'soundVolume'] as const
export type PrefKey = (typeof PREF_KEYS)[number]
export type Prefs = Partial<Record<PrefKey, unknown>>

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const unit = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : undefined)

function flags(v: unknown, type: 'number' | 'boolean'): Record<string, number | boolean> | undefined {
  if (!isRecord(v)) return undefined
  const out: Record<string, number | boolean> = {}
  for (const [k, x] of Object.entries(v)) if (typeof x === type && (type !== 'number' || Number.isFinite(x as number))) out[k] = x as number | boolean
  return out
}

/** What a server value may become on this device: only known fields of the right type. Anything else is dropped. */
export function cleanPrefs(raw: unknown): Prefs {
  const out: Prefs = {}
  if (!isRecord(raw)) return out
  const volumes = flags(raw.volumes, 'number')
  if (volumes) out.volumes = volumes
  for (const k of ['localMutes', 'soundMutes', 'priority'] as const) {
    const f = flags(raw[k], 'boolean')
    if (f) out[k] = f
  }
  if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') out.theme = raw.theme
  if (typeof raw.cues === 'boolean') out.cues = raw.cues
  const cueVolume = unit(raw.cueVolume)
  if (cueVolume !== undefined) out.cueVolume = cueVolume
  const soundVolume = unit(raw.soundVolume)
  if (soundVolume !== undefined) out.soundVolume = soundVolume
  return out
}

/** The synced part of a full settings object. */
export function pickPrefs(settings: Record<string, unknown>): Prefs {
  const out: Prefs = {}
  for (const k of PREF_KEYS) out[k] = settings[k]
  return out
}

/* ------------------------------------------------------------------ pushing, with a stale answer */

export type PutResult = { ok: true; at: number } | { ok: false; stale: { v: unknown; at: number } }

export interface PushArgs<V> {
  /** The value to send, read fresh on every try. */
  getLocal(): V
  /** `at` of the copy the server had when this device last looked (null: none). */
  getBase(): number | null
  setBase(at: number | null): void
  /** Folds a newer server copy into the local one, and returns what is to be kept. */
  merge(local: V, remote: unknown, remoteAt: number): V
  /** Writes the merged value into the app's own stores. */
  applyLocal(v: V): void
  /** One PUT. Throws when the server cannot be reached. */
  put(v: V, at: number, base: number | null): Promise<PutResult>
  now(): number
  /** One try sends, a stale answer merges and tries again. Never more than this many sends. */
  maxTries?: number
}

/**
 * Sends one key. On a stale answer (409) the server's copy is merged in and the send is repeated, at most `maxTries`
 * times in all, so two devices that keep changing things can never make this loop for ever.
 * 'ok': the server has the merged value. 'gave_up': still stale after the last try; the next local change tries again.
 */
export async function pushKey<V>(a: PushArgs<V>): Promise<'ok' | 'gave_up'> {
  const tries = a.maxTries ?? 3
  for (let i = 0; i < tries; i++) {
    const local = a.getLocal()
    const res = await a.put(local, a.now(), a.getBase())
    if (res.ok) {
      a.setBase(res.at)
      return 'ok'
    }
    const merged = a.merge(local, res.stale.v, res.stale.at)
    a.applyLocal(merged)
    a.setBase(res.stale.at)
    // The server copy already says the same thing: nothing left to send.
    if (sameJson(merged, res.stale.v)) return 'ok'
  }
  return 'gave_up'
}
