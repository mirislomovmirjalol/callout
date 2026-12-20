// Settings of the three optional voice features (mic doctor, voice assistant, voice positions). Kept apart from
// settings.ts so those stay untouched; same pattern: one persisted store, sanitized on load.
import type { AssistantSwitch, Lang } from './assistant-core'
import { clampPosition, fromOldStrip, type Side } from './positions-core'
import { createStore, useStore } from './store'

export const ASSISTANT_EVENTS = ['joined', 'left', 'muted', 'unmuted', 'deafened', 'moved', 'lost', 'back', 'chat'] as const satisfies readonly AssistantSwitch[]

export const ASSISTANT_LANGS = ['uz', 'ru', 'en'] as const satisfies readonly Lang[]

export interface FeatureSettings {
  /** Voice assistant: short spoken notices. OFF by default. */
  assistant: boolean
  /** Which notices are spoken (only used while `assistant` is on). */
  assistantEvents: Record<AssistantSwitch, boolean>
  /** First language to try for the words. */
  assistantLang: Lang
  /** 0..1, how loud the assistant is. It plays on its own and never touches the voices' levels. */
  assistantVolume: number
  /** Voice positions: each voice comes from where that person sits (club neighbours from their side). ON by default. */
  positions: boolean
  /** Position per nickname, -1..1 (90 degrees left to 90 degrees right). Only what the user dragged. */
  positionMap: Record<string, number>
  /** "X is on my left / right" per nickname, for people in the same club. Only what the user tapped. */
  sides: Record<string, Side>
}

const KEY = 'callout.features.v3'
/**
 * The previous key. It saved the whole object on any change, so `positions: false` there mostly means "never
 * touched": voice positions are a new, stronger feature now and start on for everybody. Dragged spots are kept, scaled
 * from the old 35 % strip to the new full one, so each dot stays where it was on screen.
 */
const OLD_KEY = 'callout.features.v2'

export const defaultFeatureSettings: FeatureSettings = {
  assistant: false,
  assistantEvents: { joined: true, left: true, muted: true, unmuted: true, deafened: true, moved: true, lost: true, back: true, chat: false },
  assistantLang: 'uz',
  assistantVolume: 0.6,
  positions: true,
  positionMap: {},
  sides: {},
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function sanitizeFeatures(raw: unknown): FeatureSettings {
  const out: FeatureSettings = { ...defaultFeatureSettings, assistantEvents: { ...defaultFeatureSettings.assistantEvents }, positionMap: {}, sides: {} }
  if (!isRecord(raw)) return out
  if (typeof raw.assistant === 'boolean') out.assistant = raw.assistant
  if (typeof raw.positions === 'boolean') out.positions = raw.positions
  if (typeof raw.assistantLang === 'string' && (ASSISTANT_LANGS as readonly string[]).includes(raw.assistantLang)) {
    out.assistantLang = raw.assistantLang as Lang
  }
  if (typeof raw.assistantVolume === 'number' && Number.isFinite(raw.assistantVolume)) {
    out.assistantVolume = Math.min(1, Math.max(0, raw.assistantVolume))
  }
  if (isRecord(raw.assistantEvents)) {
    for (const e of ASSISTANT_EVENTS) if (typeof raw.assistantEvents[e] === 'boolean') out.assistantEvents[e] = raw.assistantEvents[e]
  }
  if (isRecord(raw.positionMap)) {
    for (const [name, v] of Object.entries(raw.positionMap)) {
      if (typeof v === 'number' && Number.isFinite(v)) out.positionMap[name] = clampPosition(v)
    }
  }
  if (isRecord(raw.sides)) {
    for (const [name, v] of Object.entries(raw.sides)) if (v === 'left' || v === 'right') out.sides[name] = v
  }
  return out
}

/** Settings saved under the previous key, moved to this one: positions on, dragged spots scaled to the full strip. */
export function migrateFeatures(old: unknown): FeatureSettings {
  const out = sanitizeFeatures(isRecord(old) ? { ...old, positions: true, sides: {}, positionMap: {} } : null)
  if (isRecord(old) && isRecord(old.positionMap)) {
    for (const [name, v] of Object.entries(old.positionMap)) {
      if (typeof v === 'number' && Number.isFinite(v)) out.positionMap[name] = fromOldStrip(v)
    }
  }
  return out
}

function load(): FeatureSettings {
  try {
    const text = localStorage.getItem(KEY)
    if (text) return sanitizeFeatures(JSON.parse(text))
    const old = localStorage.getItem(OLD_KEY)
    return old ? migrateFeatures(JSON.parse(old)) : sanitizeFeatures(null)
  } catch {
    return sanitizeFeatures(null)
  }
}

export const featureStore = createStore<FeatureSettings>(load())

featureStore.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(featureStore.get()))
  } catch {
    // private mode: lasts for the session only
  }
})

export function updateFeatures(partial: Partial<FeatureSettings>) {
  featureStore.patch(partial)
}

export function setAssistantEvent(event: AssistantSwitch, on: boolean) {
  const s = featureStore.get()
  featureStore.patch({ assistantEvents: { ...s.assistantEvents, [event]: on } })
}

export function useFeature<K extends keyof FeatureSettings>(key: K): FeatureSettings[K] {
  return useStore(featureStore, (s) => s[key])
}

/** Save where one teammate sits. `null` goes back to the automatic spread. */
export function setPosition(name: string, pan: number | null) {
  const next = { ...featureStore.get().positionMap }
  if (pan === null) delete next[name]
  else next[name] = clampPosition(pan)
  featureStore.patch({ positionMap: next })
}

/**
 * "X is on my left / right" for someone in the club with me. `null` forgets it (back to the seat finder or the name
 * order). A dragged spot would hide the tap, so it is dropped.
 */
export function setSide(name: string, side: Side | null) {
  const sides = { ...featureStore.get().sides }
  if (side === null) delete sides[name]
  else sides[name] = side
  const positionMap = { ...featureStore.get().positionMap }
  delete positionMap[name]
  featureStore.patch({ sides, positionMap })
}

/** Several sides at once ("Flip sides"). Dragged spots of those people are dropped for the same reason. */
export function setSides(sides: Record<string, Side>) {
  const positionMap = { ...featureStore.get().positionMap }
  for (const name of Object.keys(sides)) delete positionMap[name]
  featureStore.patch({ sides, positionMap })
}
