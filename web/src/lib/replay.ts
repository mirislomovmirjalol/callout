// Replay, as the rest of the app sees it. "Somebody said something worth hearing again": everyone in the channel
// hears the last 8 seconds of talking once more. No audio is sent: each browser keeps the last 20 seconds of its own
// room in a ring inside a worklet (replay.js, web/fx), and the server only relays the sound id `replay`.
// The worklet and the playback code are in replay-impl.ts, which loads when the first voice arrives.
import { createStore, useStore } from './store'

/** How much talking a replay plays, and how little is not worth playing. */
export const REPLAY_MS = 8000
export const MIN_TALK_MS = 1000

export interface ReplayState {
  /** The ring is running: you are in a channel with somebody. */
  active: boolean
  /** The ring holds enough talking to replay. */
  ready: boolean
  /** Roughly how much talking the last 8 seconds hold. */
  talkMs: number
  playing: boolean
  /** performance.now() when the replay started and how long it lasts, for a progress ring. */
  startedAt: number
  duration: number
}

export const replayStore = createStore<ReplayState>({ active: false, ready: false, talkMs: 0, playing: false, startedAt: 0, duration: 0 })

export const useReplay = () => useStore(replayStore, (s) => s)

type Impl = typeof import('./replay-impl')
let impl: Promise<Impl> | null = null
const load = () => (impl ??= import('./replay-impl'))
const quiet = () => undefined

/** A remote voice arrived (or was replaced). The first one starts the ring. */
export function tapVoice(id: string, stream: MediaStream) {
  void load().then((m) => m.tapVoice(id, stream)).catch(quiet)
}

/** A remote voice is gone. When the last one is, the ring stops and its audio is dropped. */
export function dropVoice(id: string) {
  if (impl) void impl.then((m) => m.dropVoice(id)).catch(quiet)
}

/** Keeps a person you muted for yourself out of the ring. */
export function muteVoice(id: string, muted: boolean) {
  if (impl) void impl.then((m) => m.muteVoice(id, muted)).catch(quiet)
}

/** The call ended: forget everything. */
export function stopReplay() {
  if (impl) void impl.then((m) => m.stop()).catch(quiet)
}

/** Ask the channel to replay: refuses with a short notice when there is little to replay. */
export function requestReplay(): Promise<void> {
  return load().then((m) => m.requestReplay()).catch(quiet)
}

/** The server relayed a `replay` from `who`. */
export function onReplaySound(from: string, who: { name: string; color?: number }, self: boolean) {
  void load().then((m) => m.onReplaySound(from, who, self)).catch(quiet)
}

/**
 * The R key. Call it from a keydown handler while a room is on screen; it returns true when the key was a replay
 * request (and the caller should stop handling it). Ignores keys typed into fields and with modifiers held.
 */
export function replayKey(event: KeyboardEvent): boolean {
  if (event.key !== 'r' && event.key !== 'R') return false
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return false
  event.preventDefault()
  void requestReplay()
  return true
}
