// Sound places, the pure half: what a place holds, the ready-made ones, how a place is matched against the live
// settings, and how names are chosen. No imports on purpose: it runs under plain node for the tests (web/tests).
// The stateful half (store, sync, the notice) is places.ts.

export type Suppression = 'off' | 'browser' | 'rnnoise' | 'gtcrn'
export type TransmitMode = 'voice' | 'ptt' | 'open'

/** The settings a place saves. */
export interface SoundSettings {
  suppression: Suppression
  transmitMode: TransmitMode
  /** How loud you must be to open the mic, dBFS. */
  threshold: number
  micAuto: boolean
  /** Only meaningful while `micAuto` is off: with Auto on, the app keeps learning it. */
  micGainDb: number
  highpass: boolean
  echoCancellation: boolean
  instantGate: boolean
  /** "Only my voice": the gate follows how loud you are, so voices quieter than yours do not open it. */
  onlyMe: boolean
}

export const SOUND_KEYS = ['suppression', 'transmitMode', 'threshold', 'micAuto', 'micGainDb', 'highpass', 'echoCancellation', 'instantGate', 'onlyMe'] as const

export interface Place extends SoundSettings {
  id: string
  name: string
  /** When it last changed (ms since epoch). */
  at: number
  /** The network it was saved on: an opaque id the server gives (`here`). Absent when saved signed out. */
  net?: string
  gone?: boolean
}

/** A ready-made place: it sets only what it names, so it never changes how you talk (voice, push to talk). */
export interface Preset {
  id: string
  name: string
  set: Partial<SoundSettings>
  /** One line for the tile. */
  about: string
}

export const PRESETS: readonly Preset[] = [
  { id: 'preset:quiet', name: 'Quiet room', set: { suppression: 'rnnoise', threshold: -50, onlyMe: false }, about: 'AI filter, gate −50' },
  { id: 'preset:loud', name: 'Loud club', set: { suppression: 'gtcrn', threshold: -38, onlyMe: true }, about: 'Max filter, gate −38' },
  { id: 'preset:delay', name: 'Least delay', set: { suppression: 'browser', instantGate: true, onlyMe: false }, about: 'Browser filter, instant gate' },
]

export const MAX_PLACES = 12
export const MAX_NAME = 24

const FILTER: Record<Suppression, string> = { off: 'No filter', browser: 'Browser filter', rnnoise: 'AI filter', gtcrn: 'Max filter' }

/** "Max filter, gate -38" for a tile. Push to talk and open mic have no gate to speak of. */
export function describePlace(p: SoundSettings): string {
  const how = p.transmitMode === 'ptt' ? 'push to talk' : p.transmitMode === 'open' ? 'open mic' : `gate −${Math.abs(Math.round(p.threshold))}`
  return `${FILTER[p.suppression]}, ${how}`
}

type Wanted = Partial<SoundSettings>

/** Does the live `settings` hold what `want` says? The learned boost is ignored while Auto is on, on both sides. */
export function matches(want: Wanted, settings: SoundSettings): boolean {
  for (const k of SOUND_KEYS) {
    const w = want[k]
    if (w === undefined) continue
    if (k === 'micGainDb') {
      if (settings.micAuto && (want.micAuto ?? settings.micAuto)) continue
      if (Math.abs((w as number) - settings.micGainDb) > 0.05) return false
      continue
    }
    if (w !== settings[k]) return false
  }
  return true
}

/** The values a place saves, taken from the live settings. */
export function takeSettings(s: SoundSettings): SoundSettings {
  return {
    suppression: s.suppression,
    transmitMode: s.transmitMode,
    threshold: s.threshold,
    micAuto: s.micAuto,
    micGainDb: s.micGainDb,
    highpass: s.highpass,
    echoCancellation: s.echoCancellation,
    instantGate: s.instantGate,
    onlyMe: s.onlyMe,
  }
}

/**
 * The patch that applies a place or preset in one go. With Auto on, the live boost stays as the app learned it, so a
 * place never throws away a good level.
 */
export function settingsPatch(want: Wanted, live: SoundSettings): Partial<SoundSettings> {
  const patch: Partial<SoundSettings> = {}
  for (const k of SOUND_KEYS) {
    const w = want[k]
    if (w === undefined) continue
    if (k === 'micGainDb' && (want.micAuto ?? live.micAuto)) continue
    ;(patch as Record<string, unknown>)[k] = w
  }
  return patch
}

export interface Current {
  id: string
  name: string
  /** A saved place (it can be updated and renamed) or a ready-made one. */
  saved: boolean
  /** The live settings have moved away from it. */
  dirty: boolean
}

/**
 * Which place the live settings are at: the one the person chose last (`activeId`), changed or not, else any place
 * that matches exactly (saved ones first), else none.
 */
export function currentPlace(settings: SoundSettings, places: readonly Place[], activeId: string | null): Current | null {
  const saved = places.filter((p) => !p.gone)
  const active = activeId ? (saved.find((p) => p.id === activeId) ?? PRESETS.find((p) => p.id === activeId)) : undefined
  if (active) {
    const isSaved = 'at' in active
    return { id: active.id, name: active.name, saved: isSaved, dirty: !matches(isSaved ? (active as Place) : (active as Preset).set, settings) }
  }
  const exact = saved.find((p) => matches(p, settings))
  if (exact) return { id: exact.id, name: exact.name, saved: true, dirty: false }
  const preset = PRESETS.find((p) => matches(p.set, settings))
  return preset ? { id: preset.id, name: preset.name, saved: false, dirty: false } : null
}

/** The place for a network: the newest saved one that remembers it. */
export function placeForNet(places: readonly Place[], net: string | null): Place | null {
  if (!net) return null
  return places.filter((p) => !p.gone && p.net === net).sort((a, b) => b.at - a.at)[0] ?? null
}

/** A name worth keeping: trimmed, one line, not too long. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)
}

/** The same name is the same place, whatever the case. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Saves `s` under `name`: a place with that name is overwritten, else a new one is added. At most MAX_PLACES stay. */
export function savePlace(places: readonly Place[], name: string, s: SoundSettings, net: string | undefined, id: string, now: number): { places: Place[]; saved: Place } {
  const clean = cleanName(name)
  const old = places.find((p) => !p.gone && sameName(p.name, clean))
  const saved: Place = { ...takeSettings(s), id: old?.id ?? id, name: old?.name ?? clean, at: now, ...(net ? { net } : old?.net ? { net: old.net } : {}) }
  const rest = places.filter((p) => p.id !== saved.id)
  const live = [saved, ...rest.filter((p) => !p.gone)].slice(0, MAX_PLACES)
  return { places: [...live, ...rest.filter((p) => p.gone)], saved }
}

/** Overwrites a place with the live settings (the "Update" button). Its name and network stay. */
export function updatePlace(places: readonly Place[], id: string, s: SoundSettings, now: number): Place[] {
  return places.map((p) => (p.id === id && !p.gone ? { ...p, ...takeSettings(s), at: now } : p))
}

export function renamePlace(places: readonly Place[], id: string, name: string, now: number): Place[] {
  const clean = cleanName(name)
  if (!clean) return [...places]
  return places.map((p) => (p.id === id && !p.gone ? { ...p, name: clean, at: now } : p))
}

/** A removal is kept as a tombstone, so other devices do not bring the place back. */
export function removePlace(places: readonly Place[], id: string, now: number): Place[] {
  return places.map((p) => (p.id === id ? { id: p.id, name: p.name, at: now, gone: true, ...takeSettings(p) } : p))
}

/** What a stranger's blob may become: places with known fields of the right type, nothing else. */
export function cleanPlaces(raw: unknown): Place[] {
  if (!Array.isArray(raw)) return []
  const out: Place[] = []
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) continue
    const p = r as Record<string, unknown>
    if (typeof p.id !== 'string' || !p.id || typeof p.at !== 'number' || !Number.isFinite(p.at)) continue
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
    const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
    out.push({
      id: p.id.slice(0, 40),
      name: typeof p.name === 'string' ? cleanName(p.name) || 'Place' : 'Place',
      at: p.at,
      ...(typeof p.net === 'string' && /^[0-9a-f]{8,64}$/.test(p.net) ? { net: p.net } : {}),
      ...(p.gone === true ? { gone: true as const } : {}),
      suppression: (['off', 'browser', 'rnnoise', 'gtcrn'] as const).find((x) => x === p.suppression) ?? 'rnnoise',
      transmitMode: (['voice', 'ptt', 'open'] as const).find((x) => x === p.transmitMode) ?? 'voice',
      threshold: Math.min(-10, Math.max(-80, num(p.threshold, -50))),
      micAuto: bool(p.micAuto, true),
      micGainDb: Math.min(24, Math.max(0, num(p.micGainDb, 0))),
      highpass: bool(p.highpass, true),
      echoCancellation: bool(p.echoCancellation, true),
      instantGate: bool(p.instantGate, false),
      onlyMe: bool(p.onlyMe, false),
    })
  }
  return out
}

/**
 * The mic check's result becomes the place for network `net`: the place it already had is overwritten (its name
 * stays), else a new one is added under `name` (" 2", " 3" when that name is taken).
 */
export function savePlaceForNet(places: readonly Place[], net: string, s: SoundSettings, name: string, id: string, now: number): { places: Place[]; saved: Place } {
  const old = placeForNet(places, net)
  if (old) {
    const saved: Place = { ...old, ...takeSettings(s), at: now }
    return { places: places.map((p) => (p.id === old.id ? saved : p)), saved }
  }
  const base = cleanName(name) || 'Place'
  const taken = (n: string) => places.some((p) => !p.gone && sameName(p.name, n))
  let unique = base
  for (let k = 2; taken(unique); k++) unique = `${base.slice(0, MAX_NAME - String(k).length - 1)} ${k}`
  const saved: Place = { ...takeSettings(s), id, name: unique, at: now, net }
  const live = [saved, ...places.filter((p) => !p.gone)].slice(0, MAX_PLACES)
  return { places: [...live, ...places.filter((p) => p.gone)], saved }
}

/**
 * Undo for a change to the list: `before` comes back. A place that was added becomes a tombstone (synced devices drop
 * it too), and every place that changed or fell off comes back as new (`now`), so a merge keeps the old one.
 */
export function revertPlaces(before: readonly Place[], current: readonly Place[], now: number): Place[] {
  const old = new Map(before.map((p) => [p.id, p]))
  const out: Place[] = []
  for (const p of current) {
    const was = old.get(p.id)
    old.delete(p.id)
    if (!was) out.push(p.gone ? p : { id: p.id, name: p.name, at: now, gone: true, ...takeSettings(p) })
    else out.push(JSON.stringify(was) === JSON.stringify(p) ? was : { ...was, at: now })
  }
  for (const was of old.values()) out.push(was.gone ? was : { ...was, at: now })
  return out
}

/** What the room's mic check should do: run now, wait (the network is still being looked up), or nothing. */
export type CheckDue = 'due' | 'wait' | 'no'

/**
 * The check runs by itself the first time you are in a call on a network with no sound place. Without a network
 * (signed out, or the server does not say) it runs once on this device. `netChecked` are the networks this device
 * already checked or skipped.
 */
export function checkDue(a: { here: string | null; netPending: boolean; placeHere: boolean; netChecked: readonly string[]; deviceDone: boolean }): CheckDue {
  if (a.placeHere) return 'no'
  if (a.here) return a.netChecked.includes(a.here) ? 'no' : 'due'
  if (a.netPending) return 'wait'
  return a.deviceDone ? 'no' : 'due'
}
