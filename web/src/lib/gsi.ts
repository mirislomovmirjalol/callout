// Connect CS2: ask the server for a token and the config text, write the one file Counter-Strike reads
// (Game State Integration), and take it away again when a club PC signs out. We touch nothing else in the game folder.
import { api } from './account'
import { createStore, useStore } from './store'

export const CFG_FILE = 'gamestate_integration_callout.cfg'
export const CFG_FOLDER = 'Counter-Strike Global Offensive/game/csgo/cfg'
export const STEAM_PATH = `C:\\Program Files (x86)\\Steam\\steamapps\\common\\${CFG_FOLDER.replaceAll('/', '\\')}`

export interface GsiState {
  /** idle: nothing yet. working: asking. command: the PowerShell line is ready (and copied). done: file written. manual: file downloaded, the user places it. error: could not even get a token. */
  phase: 'idle' | 'working' | 'command' | 'done' | 'manual' | 'error'
  /** The one PowerShell line that writes the file. */
  command?: string
  /** It went to the clipboard. */
  copied?: boolean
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

/** The config text of this connect, kept for the other ways to place it. */
let lastCfg = ''

/**
 * One PowerShell line: find Steam (registry), every Steam library (libraryfolders.vdf), the first one with CS2, and write
 * our file there. Chrome cannot write under Program Files, so this is the main way. It runs nothing it downloads.
 */
export function psCommand(cfg: string): string {
  // A double-quoted PowerShell string: quotes as `" and line breaks as `n, so the file keeps its lines.
  const body = cfg.trim().replaceAll('`', '').replaceAll('$', '').replaceAll('"', '`"').replace(/\r?\n/g, '`n')
  const token = /"token"\s+"([^"]+)"/.exec(cfg)?.[1] ?? ''
  const uri = /"uri"\s+"([^"]+)"/.exec(cfg)?.[1] ?? ''
  const game = 'steamapps\\common\\Counter-Strike Global Offensive\\game\\csgo\\cfg'
  // Named loop variables (no $_) and no regex escapes: pasting through chats and launchers tends to eat those.
  return [
    `$c="${body}\`n"`,
    `$k='${token}'`,
    `$u='${uri}'`,
    `$r=@()`,
    // 1. The running game knows where it is: game\bin\win64\cs2.exe -> game\csgo\cfg.
    `$p=Get-Process cs2 -ea 0|select -f 1`,
    `if($p){$r+=(Split-Path (Split-Path (Split-Path $p.Path)))+'\\csgo\\cfg'}`,
    // 2. Steam and its libraries.
    `$s=(gp HKCU:\\Software\\Valve\\Steam -ea 0).SteamPath`,
    `$b=@($s)`,
    `$v="$s\\steamapps\\libraryfolders.vdf"`,
    `if(Test-Path $v){foreach($m in (sls '"path"\\s+"(.+)"' $v).Matches){$b+=$m.Groups[1].Value.Replace('\\\\','\\')}}`,
    // 3. The usual folders on every drive (clubs move games around).
    `foreach($d in (Get-PSDrive -PSProvider FileSystem).Root){$b+=$d+'SteamLibrary';$b+=$d+'Steam';$b+=$d+'Program Files (x86)\\Steam';$b+=$d+'Games\\Steam';$b+=$d+'Games\\SteamLibrary'}`,
    `foreach($x in $b){if($x){$r+="$x\\${game}"}}`,
    `$w=0`,
    `foreach($x in ($r|select -Unique)){if(Test-Path $x){Set-Content "$x\\${CFG_FILE}" $c -enc ascii;"Wrote: $x";$w++}}`,
    `if($w){try{irm -Method Post -Uri $u -ContentType application/json -Body ('{"provider":{"steamid":"1"},"auth":{"token":"'+$k+'"}}')|Out-Null;'Callout: test sent. The Game page should say Connected. Then restart CS2.'}catch{'Callout: written, but this PC cannot reach the Callout server.'}}else{'Callout: CS2 not found. Start CS2, then run this again.'}`,
  ].join(';')
}

export async function connectCs2(): Promise<void> {
  if (gsiStore.get().phase === 'working') return
  gsiStore.set({ phase: 'working' })
  try {
    lastCfg = (await api<{ token: string; cfg: string }>('/gsi/token', 'POST', {})).cfg
  } catch {
    gsiStore.set({ phase: 'error', error: 'Could not get a key. Check that you are signed in, then try again.' })
    return
  }
  const command = psCommand(lastCfg)
  let copied = false
  try {
    await navigator.clipboard.writeText(command)
    copied = true
  } catch {
    // shown with a copy button instead
  }
  gsiStore.set({ phase: 'command', command, copied })
}

/** CS2 on a drive Chrome may write to (not under Program Files): pick its cfg folder. */
export async function pickFolder(): Promise<void> {
  if (!lastCfg || !canPickFolder()) return
  const keep = gsiStore.get()
  try {
    const dir = await window.showDirectoryPicker!({ id: 'cs2cfg', mode: 'readwrite', startIn: 'documents' })
    const w = await (await dir.getFileHandle(CFG_FILE, { create: true })).createWritable()
    await w.write(lastCfg)
    await w.close()
    handle = dir
    gsiStore.set({ phase: 'done', folder: dir.name, warn: dir.name !== 'cfg' })
  } catch {
    // Closed, or Chrome refused the folder: the command is still there.
    gsiStore.set(keep)
  }
}

/** Last resort: the file itself, placed by hand. */
export function downloadCfg(): void {
  if (!lastCfg) return
  download(lastCfg)
  gsiStore.set({ ...gsiStore.get(), phase: 'manual' })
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
