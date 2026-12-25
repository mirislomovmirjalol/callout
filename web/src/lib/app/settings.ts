import { createStore, useStore } from './store'

export type ThemeChoice = 'system' | 'light' | 'dark'
export type TransmitMode = 'voice' | 'ptt' | 'open'
export type Suppression = 'off' | 'browser' | 'rnnoise' | 'gtcrn'

export interface Settings {
  /** Send my screen's view of the moment when a teammate keeps a clip (needs Record on). Default on. */
  shareAngles: boolean
  /** The phone shows how I died, full screen at half speed. Default on. */
  deathReplay: boolean
  /** Clips I did not keep are deleted when the match ends. Default on. */
  autoDelete: boolean
  /** Enter rooms muted and deafened: for people who only want the deck, the clips and the plans. Unmute brings it back. */
  voiceOff: boolean
  /** Record was on last time: entering a room asks for the screen again (the same tap). Cancelling turns it off. */
  autoRecord: boolean
  theme: ThemeChoice
  nickname: string
  micId: string
  outputId: string
  /** Voice-gate threshold in dBFS, -80..-10 (transmitMode 'voice'). */
  threshold: number
  transmitMode: TransmitMode
  suppression: Suppression
  /**
   * Mic volume: makeup gain in dB (0..24) applied AFTER the gate, so thresholds and calibration are untouched.
   * With `micAuto` on, the gate worklet keeps this value near the level that puts your speech around -18 dBFS and
   * the app stores the learned value here as the starting point for the next call.
   */
  micGainDb: number
  /** Auto level: adapt `micGainDb` from your own gated speech only (never from the noise behind a closed gate). */
  micAuto: boolean
  /** Close-talk "headset voice focus": high-pass plus gentle treble cut. */
  highpass: boolean
  echoCancellation: boolean
  /**
   * "Instant gate": no look-ahead in the voice gate. Saves 5 ms, but the first few ms of a word can be lost.
   * Default off: the look-ahead protects the first syllable.
   */
  instantGate: boolean
  /**
   * "Only my voice": the gate learns how loud YOU are (your boom mic is 3 cm from your mouth) and only opens for sound
   * within ~14 dB of that, so a neighbour shouting in the club cannot open your mic. Default on.
   */
  onlyMe: boolean
  /**
   * Ask the browser for its smallest audio buffer (AudioContext latencyHint 0): about 15-20 ms less mouth-to-ear
   * delay. On by default; the engine turns it off by itself if the device under-runs. Applies the next time you join.
   */
  lowLatencyOutput: boolean
  /** The fast lane between PCs on one local network (lib/call/lane.ts). On by default. Applies the next time you join. */
  fastLane: boolean
  /** Short taps on the phone for presses, tabs, sounds and sent messages. */
  haptics: boolean
  /** Sound cues for join / leave / move / mute / ... */
  cues: boolean
  /** Cue volume, 0..1. */
  cueVolume: number
  /** Per-nickname playback volume in percent, 0..200. */
  volumes: Record<string, number>
  /** Nicknames muted for me only. */
  localMutes: Record<string, boolean>
  /** Nicknames whose soundboard clips I do not hear. */
  soundMutes: Record<string, boolean>
  /** Master volume for everyone's voice, percent 0..100. Multiplies the per-person volumes. */
  outputVolume: number
  /** Soundboard volume, 0..1. */
  soundVolume: number
  /** Nicknames whose voice ducks everyone else while they speak. */
  priority: Record<string, boolean>
  /** Port of the push-to-talk helper on 127.0.0.1. */
  pttHelperPort: number
}

const KEY = 'callout.settings.v2'
const KEY_V1 = 'callout.settings.v1'

const defaults: Settings = {
  voiceOff: false,
  autoRecord: false,
  theme: 'dark',
  nickname: '',
  micId: '',
  outputId: '',
  threshold: -50,
  transmitMode: 'voice',
  suppression: 'rnnoise',
  micGainDb: 0,
  micAuto: true,
  highpass: true,
  echoCancellation: true,
  instantGate: false,
  onlyMe: false,
  lowLatencyOutput: true,
  fastLane: true,
  haptics: true,
  shareAngles: true,
  deathReplay: true,
  autoDelete: true,
  cues: true,
  cueVolume: 0.5,
  volumes: {},
  localMutes: {},
  soundMutes: {},
  outputVolume: 100,
  soundVolume: 0.5,
  priority: {},
  pttHelperPort: 47115,
}

/** Upper end of the mic volume range. */
export const MIC_GAIN_MAX_DB = 24

const TRANSMIT_MODES: readonly string[] = ['voice', 'ptt', 'open']
const SUPPRESSIONS: readonly string[] = ['off', 'browser', 'rnnoise', 'gtcrn']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Keep only fields of the right type so a hand-edited or old blob cannot break the app. */
function sanitize(raw: Record<string, unknown>): Partial<Settings> {
  const out: Partial<Settings> = {}
  const str = (k: 'nickname' | 'micId' | 'outputId') => {
    if (typeof raw[k] === 'string') out[k] = raw[k]
  }
  const bool = (k: 'highpass' | 'echoCancellation' | 'instantGate' | 'onlyMe' | 'lowLatencyOutput' | 'fastLane' | 'cues' | 'micAuto' | 'haptics' | 'shareAngles' | 'deathReplay' | 'autoDelete' | 'voiceOff' | 'autoRecord') => {
    if (typeof raw[k] === 'boolean') out[k] = raw[k]
  }
  const record = <V,>(k: 'volumes' | 'localMutes' | 'soundMutes' | 'priority', type: string): void => {
    const value = raw[k]
    if (!isRecord(value)) return
    const clean: Record<string, V> = {}
    for (const [name, v] of Object.entries(value)) if (typeof v === type) clean[name] = v as V
    ;(out as Record<string, unknown>)[k] = clean
  }
  str('nickname')
  str('micId')
  str('outputId')
  bool('highpass')
  bool('echoCancellation')
  bool('instantGate')
  bool('onlyMe')
  bool('lowLatencyOutput')
  bool('fastLane')
  bool('cues')
  bool('haptics')
  bool('shareAngles')
  bool('deathReplay')
  bool('autoDelete')
  bool('micAuto')
  bool('voiceOff')
  bool('autoRecord')
  record<number>('volumes', 'number')
  record<boolean>('localMutes', 'boolean')
  record<boolean>('soundMutes', 'boolean')
  record<boolean>('priority', 'boolean')
  if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') out.theme = raw.theme
  if (typeof raw.threshold === 'number' && Number.isFinite(raw.threshold)) out.threshold = raw.threshold
  // Older blobs have neither field: the defaults (0 dB, Auto on) fill in, so existing users get Auto level.
  if (typeof raw.micGainDb === 'number' && Number.isFinite(raw.micGainDb)) {
    out.micGainDb = Math.min(MIC_GAIN_MAX_DB, Math.max(0, raw.micGainDb))
  }
  if (typeof raw.cueVolume === 'number' && Number.isFinite(raw.cueVolume)) {
    out.cueVolume = Math.min(1, Math.max(0, raw.cueVolume))
  }
  if (typeof raw.outputVolume === 'number' && Number.isFinite(raw.outputVolume)) {
    out.outputVolume = Math.min(100, Math.max(0, Math.round(raw.outputVolume)))
  }
  if (typeof raw.soundVolume === 'number' && Number.isFinite(raw.soundVolume)) {
    out.soundVolume = Math.min(1, Math.max(0, raw.soundVolume))
  }
  if (typeof raw.pttHelperPort === 'number' && raw.pttHelperPort > 0 && raw.pttHelperPort < 65536) {
    out.pttHelperPort = Math.round(raw.pttHelperPort)
  }
  if (typeof raw.transmitMode === 'string' && TRANSMIT_MODES.includes(raw.transmitMode)) {
    out.transmitMode = raw.transmitMode as TransmitMode
  }
  if (typeof raw.suppression === 'string' && SUPPRESSIONS.includes(raw.suppression)) {
    out.suppression = raw.suppression as Suppression
  }
  return out
}

function read(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function load(): Settings {
  const v2 = read(KEY)
  if (v2) return { ...defaults, ...sanitize(v2) }

  // v1 -> v2: `rnnoise: boolean` became `suppression`, `voiceActivation: boolean` became `transmitMode`.
  const v1 = read(KEY_V1)
  if (!v1) return defaults
  const migrated = sanitize(v1)
  if (typeof v1.rnnoise === 'boolean') migrated.suppression = v1.rnnoise ? 'rnnoise' : 'browser'
  if (v1.voiceActivation === false) migrated.transmitMode = 'open'
  return { ...defaults, ...migrated }
}

export const settingsStore = createStore<Settings>(load())

settingsStore.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settingsStore.get()))
  } catch {
    // storage may be unavailable (private mode); settings then last for the session only
  }
})

export function updateSettings(partial: Partial<Settings>) {
  settingsStore.patch(partial)
}

export function getVolume(name: string): number {
  return settingsStore.get().volumes[name] ?? 100
}

export function setVolume(name: string, percent: number) {
  const volumes = { ...settingsStore.get().volumes, [name]: Math.round(percent) }
  settingsStore.patch({ volumes })
}

export function isLocalMuted(name: string): boolean {
  return settingsStore.get().localMutes[name] === true
}

export function isSoundMuted(name: string): boolean {
  return settingsStore.get().soundMutes[name] === true
}

export function isPriority(name: string): boolean {
  return settingsStore.get().priority[name] === true
}

/** Store a per-nickname flag; `false` removes the entry so the blob stays small. */
export function setFlag(field: 'localMutes' | 'soundMutes' | 'priority', name: string, on: boolean) {
  const next = { ...settingsStore.get()[field] }
  if (on) next[name] = true
  else delete next[name]
  settingsStore.patch({ [field]: next })
}

export function useSetting<K extends keyof Settings>(key: K): Settings[K] {
  return useStore(settingsStore, (s) => s[key])
}
