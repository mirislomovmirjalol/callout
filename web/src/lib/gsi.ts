// Connect CS2: ask the server for a token and the config text, write the one file Counter-Strike reads
// (Game State Integration), and take it away again when a club PC signs out. We touch nothing else in the game folder.
import { api } from './account'
import { createStore, useStore } from './store'

export const CFG_FILE = 'gamestate_integration_callout.cfg'
export const CFG_FOLDER = 'Counter-Strike Global Offensive/game/csgo/cfg'
export const STEAM_PATH = `C:\\Program Files (x86)\\Steam\\steamapps\\common\\${CFG_FOLDER.replaceAll('/', '\\')}`

export interface GsiState {
  /** idle: nothing yet. working: asking. done: file written. manual: file downloaded, the user places it. error: could not even get a token. */
  phase: 'idle' | 'working' | 'done' | 'manual' | 'error'
  /** The folder the file was written to. */
  folder?: string
  /** The folder was not named cfg. */
  warn?: boolean
  error?: string
}

export const gsiStore = createStore<GsiState>({ phase: 'idle' })
export const useGsi = () => useStore(gsiStore, (s) => s)

interface DirHandle {
  name: string
  getFileHandle(name: string, o?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }> }>
  removeEntry(name: string): Promise<void>
}
declare global {
  interface Window {
    showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<DirHandle>
  }
}

/** Kept in memory only: it is how a club PC removes the file again. */
let handle: DirHandle | null = null

export const canPickFolder = () => typeof window.showDirectoryPicker === 'function'

function download(cfg: string) {
  const url = URL.createObjectURL(new Blob([cfg], { type: 'text/plain' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: CFG_FILE })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export async function connectCs2(): Promise<void> {
  if (gsiStore.get().phase === 'working') return
  gsiStore.set({ phase: 'working' })
  let cfg: string
  try {
    cfg = (await api<{ token: string; cfg: string }>('/gsi/token', 'POST', {})).cfg
  } catch {
    gsiStore.set({ phase: 'error', error: 'Could not get a key. Check that you are signed in, then try again.' })
    return
  }
  if (!canPickFolder()) {
    download(cfg)
    gsiStore.set({ phase: 'manual' })
    return
  }
  try {
    const dir = await window.showDirectoryPicker!({ id: 'cs2cfg', mode: 'readwrite', startIn: 'documents' })
    const w = await (await dir.getFileHandle(CFG_FILE, { create: true })).createWritable()
    await w.write(cfg)
    await w.close()
    handle = dir
    gsiStore.set({ phase: 'done', folder: dir.name, warn: dir.name !== 'cfg' })
  } catch (e) {
    // Closing the picker is not a problem; a refused folder falls back to the file.
    if (e instanceof DOMException && e.name === 'AbortError') gsiStore.set({ phase: 'idle' })
    else {
      download(cfg)
      gsiStore.set({ phase: 'manual' })
    }
  }
}

/** Any device signing out: the server forgets the key. The file stays; it is useless without it. */
export async function dropToken(): Promise<void> {
  try {
    await api('/gsi/token', 'DELETE')
  } catch {
    // the server drops it with the session anyway
  }
}

/** A club PC signing out: the game must stop sending this account's play. Call before the session ends. */
export async function forgetGame(): Promise<void> {
  const dir = handle
  handle = null
  gsiStore.set({ phase: 'idle' })
  try {
    await dir?.removeEntry(CFG_FILE)
  } catch {
    // already gone, or the folder is no longer allowed
  }
  try {
    await api('/gsi/token', 'DELETE')
  } catch {
    // the server drops it with the session anyway
  }
}
