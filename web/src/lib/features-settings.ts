// Settings of the three optional voice features (mic doctor, voice assistant, voice positions). Kept apart from
// settings.ts so those stay untouched; same pattern: one persisted store, sanitized on load.
import type { AssistantSwitch, Lang } from './assistant-core'
import { clampPosition } from './positions-core'
import { createStore, useStore } from './store'

export const ASSISTANT_EVENTS = ['joined', 'left', 'muted', 'unmuted', 'deafened', 'lost', 'back'] as const satisfies readonly AssistantSwitch[]

export const ASSISTANT_LANGS = ['uz', 'ru', 'en'] as const satisfies readonly Lang[]
export type AssistantLang = Lang

export interface FeatureSettings {
  /** Voice assistant: short spoken notices. OFF by default. */
  assistant: boolean
  /** Which notices are spoken (only used while `assistant` is on). */
  assistantEvents: Record<AssistantSwitch, boolean>
  /** Also say it when I mute or deafen myself with a key (I know already, so off by default). */
  assistantOwnKeys: boolean
  /** First language to try for the words. */
  assistantLang: Lang
  /** 0..1, how loud the assistant is. It plays on its own and never touches the voices' levels. */
  assistantVolume: number
  /** Voice positions: spread teammates slightly left and right when more than 2 people are in the channel. */
  positions: boolean
  /** Position per nickname, -POSITION_MAX..POSITION_MAX. Only what the user chose. */
  positionMap: Record<string, number>
  /** Test only (latency measuring): positions with just one teammate. Not in the UI. */
  positionsForce: boolean
}

const KEY = 'callout.features.v2'

export const defaultFeatureSettings: FeatureSettings = {
  assistant: false,
  assistantEvents: { joined: true, left: true, muted: true, unmuted: true, deafened: true, lost: true, back: true },
  assistantOwnKeys: false,
  assistantLang: 'uz',
  assistantVolume: 0.6,
  positions: false,
  positionMap: {},
  positionsForce: false,
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function sanitizeFeatures(raw: unknown): FeatureSettings {
  const out: FeatureSettings = { ...defaultFeatureSettings, assistantEvents: { ...defaultFeatureSettings.assistantEvents }, positionMap: {} }
  if (!isRecord(raw)) return out
  if (typeof raw.assistant === 'boolean') out.assistant = raw.assistant
  if (typeof raw.assistantOwnKeys === 'boolean') out.assistantOwnKeys = raw.assistantOwnKeys
  if (typeof raw.positions === 'boolean') out.positions = raw.positions
  if (typeof raw.positionsForce === 'boolean') out.positionsForce = raw.positionsForce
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
  return out
}

function load(): FeatureSettings {
  try {
    const text = localStorage.getItem(KEY)
    return sanitizeFeatures(text ? JSON.parse(text) : null)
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
