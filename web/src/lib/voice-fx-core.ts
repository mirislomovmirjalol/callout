// The voices, as plain data (no browser APIs), shared by the app and the tests.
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

