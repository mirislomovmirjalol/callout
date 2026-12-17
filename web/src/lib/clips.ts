import { MAX_BYTES, MAX_CLIPS, pruneIds } from './clips-core'
import { createStore, useStore } from './store'

export type ClipKind = 'death' | 'moment' | 'manual'
export interface Clip {
  id: string
  kind: ClipKind
  blob: Blob
  /** Epoch ms when it was saved. */
  at: number
  map: string
  round: number
  title: string
  /** Length of the clip in ms. */
  ms: number
  /** Kept by the user. Unsaved clips are deleted when the match ends (see SPEC-moments.md). */
  saved?: boolean
  /** The match this clip belongs to: `${map}:${epoch ms the match was first seen}`. */
  match?: string
  /** Another angle of the clip with this id, recorded on a teammate's PC. */
  parent?: string
  /** Whose screen this is: the teammate's name ('' or absent = mine). */
  owner?: string
}

/** Saved clips, newest first. Filled by `listClips()`, kept current by `saveClip` and `deleteClip`. */
export const clipsStore = createStore<{ clips: Clip[]; loaded: boolean }>({ clips: [], loaded: false })
export const useClips = <T>(select: (s: { clips: Clip[]; loaded: boolean }) => T) => useStore(clipsStore, select)

const DB = 'callout-clips'
const STORE = 'clips'
let dbp: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      dbp = null
      reject(req.error)
    }
  })
  return dbp
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
  })

async function readAll(): Promise<Clip[]> {
  const db = await open()
  const req = db.transaction(STORE).objectStore(STORE).getAll()
  const list = await new Promise<Clip[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as Clip[])
    req.onerror = () => reject(req.error)
  })
  return list.sort((a, b) => b.at - a.at)
}

/** All clips, newest first. */
export async function listClips(): Promise<Clip[]> {
  try {
    const clips = await readAll()
    clipsStore.set({ clips, loaded: true })
    return clips
  } catch {
    clipsStore.patch({ loaded: true })
    return clipsStore.get().clips
  }
}

/** Saves a clip, then drops the oldest ones past 30 clips or 400 MB. Still returns the clip when storage fails. */
export async function saveClip(input: Omit<Clip, 'id'> & { id?: string }): Promise<Clip> {
  const clip: Clip = { ...input, id: input.id ?? crypto.randomUUID() }
  const next = [clip, ...clipsStore.get().clips.filter((c) => c.id !== clip.id)].sort((a, b) => b.at - a.at)
  const drop = new Set(pruneIds(next.map((c) => ({ id: c.id, size: c.blob.size })), MAX_CLIPS, MAX_BYTES))
  clipsStore.set({ clips: next.filter((c) => !drop.has(c.id)), loaded: true })
  try {
    const db = await open()
    const tx = db.transaction(STORE, 'readwrite')
    const os = tx.objectStore(STORE)
    os.put(clip)
    drop.forEach((id) => os.delete(id))
    await done(tx)
  } catch {
    // private mode or full disk: the clip lives until the tab closes
  }
  return clip
}

export async function deleteClip(id: string): Promise<void> {
  clipsStore.patch({ clips: clipsStore.get().clips.filter((c) => c.id !== id) })
  try {
    const db = await open()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(id)
    await done(tx)
  } catch {
    // gone from the list anyway
  }
}
