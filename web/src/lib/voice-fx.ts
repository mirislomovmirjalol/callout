// The voice changer, as the rest of the app sees it: which voices exist, which one is chosen, and how to choose.
// The audio graph and the WebAssembly live in voice-fx-node.ts, which loads only when somebody picks a voice.
import { createStore, useStore } from './store'

export type VoiceFxId = 'normal' | 'deep' | 'giant' | 'high' | 'radio' | 'robot'

/** In the order of the picker. `index` is the voice number inside the WebAssembly module (web/fx/src/voices.rs). */
export const VOICE_FX: ReadonlyArray<{ id: VoiceFxId; index: number; label: string; delayMs: number }> = [
  { id: 'normal', index: 0, label: 'Normal', delayMs: 0 },
  { id: 'deep', index: 1, label: 'Deep', delayMs: 10 },
  { id: 'giant', index: 2, label: 'Giant', delayMs: 10 },
  { id: 'high', index: 3, label: 'High', delayMs: 10 },
  { id: 'radio', index: 4, label: 'Radio', delayMs: 0 },
  { id: 'robot', index: 5, label: 'Robot', delayMs: 0 },
]

/**
 * The chosen voice. Session state, not a setting: it is Normal when you join and goes back to Normal when you leave.
 * `busy` is true while a change is on its way (the module may be loading); `ok` turns false for good if this browser
 * cannot run the module in a worklet, and the row then offers Normal only.
 */
export const voiceFxStore = createStore<{ voice: VoiceFxId; busy: boolean; ok: boolean }>({ voice: 'normal', busy: false, ok: true })

export const useVoiceFx = () => useStore(voiceFxStore, (s) => s.voice)
export const useVoiceFxOk = () => useStore(voiceFxStore, (s) => s.ok)

type Impl = typeof import('./voice-fx-node')
let impl: Promise<Impl> | null = null

/** Picks a voice for what you send. Resolves when it is in effect; a failure turns it off with a notice, never throws. */
export function setVoiceFx(voice: VoiceFxId): Promise<void> {
  if (!voiceFxStore.get().ok || (voice === voiceFxStore.get().voice && !voiceFxStore.get().busy)) return Promise.resolve()
  voiceFxStore.patch({ voice })
  impl ??= import('./voice-fx-node')
  return impl.then((m) => m.applyVoice(voice))
}

/** Back to Normal for the next call. The audio engine is already gone when this runs. */
export function resetVoiceFx() {
  voiceFxStore.patch({ voice: 'normal', busy: false, ok: true })
  if (impl) void impl.then((m) => m.forget())
}
