import { settingsStore } from '@/lib/app/settings'
import { MAX_BYTES, MAX_CLIPS, pruneIds } from './clips-core'
import { currentMatchId, onMatchStart } from '@/lib/game/match'
import { staleIds } from './moments-core'
import { createStore } from '@/lib/app/store'
import type { LineupNade } from '@/lib/phone/deck-protocol'

type ClipKind = 'death' | 'moment' | 'manual' | 'lineup'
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
  /** Lineups: the grenade thrown and my side then (shown in freeze time for this map and side). */
  nade?: LineupNade
  side?: 'CT' | 'T'
}

/** Saved clips, newest first. Filled by `listClips()`, kept current by `saveClip` and `deleteClip`. */
export const clipsStore = createStore<{ clips: Clip[]; loaded: boolean }>({ clips: [], loaded: false })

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
  const match = input.match ?? (currentMatchId() || undefined)
  const clip: Clip = { ...input, id: input.id ?? crypto.randomUUID(), ...(match ? { match } : {}) }
  const next = [clip, ...clipsStore.get().clips.filter((c) => c.id !== clip.id)].sort((a, b) => b.at - a.at)
  // Lineups are a library of their own: they do not push match clips out (and are kept by themselves).
  const drop = new Set(pruneIds(next.filter((c) => c.kind !== 'lineup').map((c) => ({ id: c.id, size: c.blob.size, saved: c.saved })), MAX_CLIPS, MAX_BYTES))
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

/** Deletes a clip and the other angles of it. */
export async function deleteClip(id: string): Promise<void> {
  const gone = new Set(clipsStore.get().clips.filter((c) => c.id === id || c.parent === id).map((c) => c.id))
  gone.add(id)
  clipsStore.patch({ clips: clipsStore.get().clips.filter((c) => !gone.has(c.id)) })
  try {
    const db = await open()
    const tx = db.transaction(STORE, 'readwrite')
    gone.forEach((g) => tx.objectStore(STORE).delete(g))
    await done(tx)
  } catch {
    // gone from the list anyway
  }
}

/** Keep a clip (never deleted automatically) or let it go with its match. */
export async function keepClip(id: string, saved: boolean): Promise<void> {
  const clip = clipsStore.get().clips.find((c) => c.id === id)
  if (!clip) return
  const next = { ...clip, saved }
  clipsStore.patch({ clips: clipsStore.get().clips.map((c) => (c.id === id ? next : c)) })
  try {
    const db = await open()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(next)
    await done(tx)
  } catch {
    // kept for this session
  }
}

// A new match started: unsaved clips of the matches before it go.
onMatchStart((current) => {
  if (!settingsStore.get().autoDelete) return
  void listClips().then((clips) => staleIds(clips, current).forEach((id) => void deleteClip(id)))
})
