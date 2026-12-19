// The voices, as plain data (no browser APIs), shared by the app and the tests.
export type VoiceFxId = 'normal' | 'deep' | 'giant' | 'high' | 'radio' | 'robot' | 'demon' | 'chipmunk' | 'alien' | 'stadium' | 'megaphone' | 'underwater' | 'ghost'

/** In the order of the picker. `index` is the voice number inside the WebAssembly module (web/fx/src/voices.rs). */
export const VOICE_FX: ReadonlyArray<{ id: VoiceFxId; index: number; label: string; delayMs: number }> = [
  { id: 'normal', index: 0, label: 'Normal', delayMs: 0 },
  { id: 'deep', index: 1, label: 'Deep', delayMs: 10 },
  { id: 'giant', index: 2, label: 'Giant', delayMs: 10 },
  { id: 'demon', index: 6, label: 'Demon', delayMs: 10 },
  { id: 'high', index: 3, label: 'High', delayMs: 10 },
  { id: 'chipmunk', index: 7, label: 'Chipmunk', delayMs: 10 },
  { id: 'alien', index: 8, label: 'Alien', delayMs: 10 },
  { id: 'robot', index: 5, label: 'Robot', delayMs: 0 },
  { id: 'radio', index: 4, label: 'Radio', delayMs: 0 },
  { id: 'megaphone', index: 10, label: 'Megaphone', delayMs: 0 },
  { id: 'stadium', index: 9, label: 'Stadium', delayMs: 0 },
  { id: 'underwater', index: 11, label: 'Underwater', delayMs: 0 },
  { id: 'ghost', index: 12, label: 'Ghost', delayMs: 0 },
]

