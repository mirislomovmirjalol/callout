// STUB: replaced by clip-rec.
import { createStore } from './store'

export interface RecorderState {
  state: 'off' | 'asking' | 'on' | 'error'
  error?: string
}
export const recorderStore = createStore<RecorderState>({ state: 'off' })
export async function startRecording(): Promise<void> {
  recorderStore.set({ state: 'error', error: 'Not built yet' })
}
export function stopRecording(): void {
  recorderStore.set({ state: 'off' })
}
export async function clip(_seconds: number, _afterSeconds = 0): Promise<Blob> {
  throw new Error('Not built yet')
}
