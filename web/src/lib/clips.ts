// STUB: replaced by clip-rec.
import { createStore } from './store'

export interface Clip {
  id: string
  kind: 'death' | 'moment' | 'manual'
  blob: Blob
  at: number
  map: string
  round: number
  title: string
  ms: number
}
export const clipsStore = createStore<{ clips: Clip[] }>({ clips: [] })
export async function saveClip(c: Clip): Promise<void> {
  clipsStore.set({ clips: [c, ...clipsStore.get().clips].slice(0, 30) })
}
export async function listClips(): Promise<Clip[]> {
  return clipsStore.get().clips
}
export async function deleteClip(id: string): Promise<void> {
  clipsStore.set({ clips: clipsStore.get().clips.filter((c) => c.id !== id) })
}
