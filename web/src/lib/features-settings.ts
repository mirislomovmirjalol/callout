// Settings of the three optional voice features (mic doctor, voice assistant, voice positions). Kept apart from
// settings.ts so those stay untouched; same pattern: one persisted store, sanitized on load.
import { createStore, useStore } from './store'

export const ASSISTANT_EVENTS = [
  'joined',
  'left',
  'muted',
  'unmuted',
  'deafened',
  'undeafened',
  'moved',
  'lost',
  'back',
  'chat',
] as const
export type AssistantEvent = (typeof ASSISTANT_EVENTS)[number]

export const ASSISTANT_LANGS = ['uz', 'ru', 'en'] as const
export type AssistantLang = (typeof ASSISTANT_LANGS)[number]

export interface FeatureSettings {
  /** Mic doctor: watch my own mic and say what is wrong. On by default; nothing is recorded or stored. */
  micDoctor: boolean
  /** Voice assistant: short spoken notices. OFF by default. */
  assistant: boolean
  /** Which events are spoken (only used while `assistant` is on). Chat is off by default. */
  assistantEvents: Record<AssistantEvent, boolean>
  /** First language to try (clips, then the system voice). */
  assistantLang: AssistantLang
  /** 0..1, how loud the assistant is. It never touches the voices' levels; it just plays quietly. */
  assistantVolume: number
  /** Voice positions: spread teammates slightly left/right when more than 2 people are in the channel. */
  positions: boolean
  /** Position per nickname, -1..1 (the strip limits it to +-POSITION_USER_MAX). Only what the user dragged. */
  positionMap: Record<string, number>
  /** Doctor issues the user dismissed for good ("Don't tell me again"), by kind. */
  doctorMuted: Record<string, boolean>
}

const KEY = 'callout.features.v1'

export const defaultFeatureSettings: FeatureSettings = {
  micDoctor: true,
  assistant: false,
  assistantEvents: {
    joined: true,
    left: true,
    muted: true,
    unmuted: true,
    deafened: true,
    undeafened: true,
    moved: true,
    lost: true,
    back: true,
    chat: false,
  },
  assistantLang: 'uz',
  assistantVolume: 0.5,
  positions: true,
  positionMap: {},
  doctorMuted: {},
}

/** Auto spread never goes past this (35 %). */
export const POSITION_AUTO_MAX = 0.35
/** What the user may drag a person to. Never hard-panned. */
export const POSITION_USER_MAX = 0.7

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function sanitizeFeatures(raw: unknown): FeatureSettings {
  const out: FeatureSettings = {
    ...defaultFeatureSettings,
    assistantEvents: { ...defaultFeatureSettings.assistantEvents },
    positionMap: {},
    doctorMuted: {},
  }
  if (!isRecord(raw)) return out
  if (typeof raw.micDoctor === 'boolean') out.micDoctor = raw.micDoctor
  if (typeof raw.assistant === 'boolean') out.assistant = raw.assistant
  if (typeof raw.positions === 'boolean') out.positions = raw.positions
  if (typeof raw.assistantLang === 'string' && (ASSISTANT_LANGS as readonly string[]).includes(raw.assistantLang)) {
    out.assistantLang = raw.assistantLang as AssistantLang
  }
  if (typeof raw.assistantVolume === 'number' && Number.isFinite(raw.assistantVolume)) {
    out.assistantVolume = Math.min(1, Math.max(0, raw.assistantVolume))
  }
  if (isRecord(raw.assistantEvents)) {
    for (const e of ASSISTANT_EVENTS) if (typeof raw.assistantEvents[e] === 'boolean') out.assistantEvents[e] = raw.assistantEvents[e]
  }
  if (isRecord(raw.positionMap)) {
    for (const [name, v] of Object.entries(raw.positionMap)) {
      if (typeof v === 'number' && Number.isFinite(v)) out.positionMap[name] = Math.min(1, Math.max(-1, v))
    }
  }
  if (isRecord(raw.doctorMuted)) {
    for (const [kind, v] of Object.entries(raw.doctorMuted)) if (v === true) out.doctorMuted[kind] = true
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

export function setAssistantEvent(event: AssistantEvent, on: boolean) {
  const s = featureStore.get()
  featureStore.patch({ assistantEvents: { ...s.assistantEvents, [event]: on } })
}

export function useFeature<K extends keyof FeatureSettings>(key: K): FeatureSettings[K] {
  return useStore(featureStore, (s) => s[key])
}
