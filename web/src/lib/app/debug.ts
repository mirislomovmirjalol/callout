import type { StepName } from '@/components/tray/tray-store'
import { announce } from '@/lib/audio/assistant'
import type { AssistantEvent } from '@/lib/audio/assistant-core'
import { chatStore } from '@/lib/room/chat'
import { watchStore } from '@/lib/audio/mic-watch'
import { disconnectPhones, openDeck } from '@/lib/phone/deck-host'
import { deckStore } from '@/lib/phone/deck-wire'
import type { ChatMessage } from '@/lib/call/protocol'
import { replayStore, requestReplay } from '@/lib/audio/replay'
import { seatDebug, type SeatDebug } from '@/lib/audio/seats'
import { noticeStore } from './notices'
import { getPlacements, leaveRoom, moveToChannel, serverChannel, sessionStore } from '@/lib/call/session'
import { settingsStore, updateSettings, type Settings } from './settings'
import { setVoiceFx, voiceFxStore, type VoiceFxId } from '@/lib/audio/voice-fx'
import { soundLog, type SoundEvent } from '@/lib/audio/soundboard'
import type { LinkType } from '@/lib/call/stats'
import type { PerfReport } from './perf-log'

export interface DebugPeer {
  id: string
  name: string
  connectionState: RTCPeerConnectionState
  ping: number | null
  type: LinkType | null
  /** Same as `type`. */
  route: LinkType | null
  delayMs: number | null
  jitterBufferMs: number | null
  outputMs: number | null
  playout: 'native' | 'boost' | 'placed' | 'lane' | null
  packetsReceived: number
}

export interface DebugChannel {
  id: string
  name: string
  members: Array<{ id: string; name: string }>
}

declare global {
  interface Window {
    /** Test hook used by e2e; not a public API. */
    __callout: {
      /** People in MY channel (excluding me). */
      peers(): DebugPeer[]
      /** Id of my current channel, as the server has it (the channel list shows a move before the server answers). */
      channel(): string
      /** Every channel in the space with its members (including me). */
      channels(): DebugChannel[]
      /** Ask the server to move me; resolves visibly through channel(). */
      moveTo(id: string): void
      /** Chat messages in memory, oldest first. */
      chat(): ChatMessage[]
      /** Soundboard clips received, newest last. */
      sounds(): SoundEvent[]
      /** Voice positions: pan of each remote voice by peer id, null when it plays untouched. */
      placements(): Record<string, number | null>
      /** The seat finder: frames measured, whose voices it hears, my row and the rows the club sent. */
      seats(): SeatDebug
      /** Voice assistant: pretend something happened. */
      announce(kind: AssistantEvent, name?: string): void
      /** Kind of the mic doctor's issue shown right now, or null. */
      watch(): string | null
      /** Replay (replay.ts): the ring's state, and the energy of the last replay at some frequencies (Goertzel). */
      replay: {
        state(): { active: boolean; ready: boolean; talkMs: number; playing: boolean }
        energies(freqs: number[]): Promise<number[]>
        last(): Promise<{ from: string; rate: number; samples: number; talkMs: number } | null>
        request(): Promise<void>
      }
      /** The voice changer's chosen voice (voice-fx.ts). */
      voiceFx(): { voice: string; busy: boolean; ok: boolean }
      /** Pick a voice for what you send ('normal', 'deep', 'giant', 'high', 'radio', 'robot'). */
      setVoiceFx(id: VoiceFxId): Promise<void>
      /** Change settings as the settings screen would. */
      patchSettings(partial: Partial<Settings>): void
      /** Text of the notices on screen, oldest first. */
      notices(): string[]
      /** Leave the room (what the dock's leave button does). */
      leave(): void
      /** Open a tray step by name. */
      tray(name: string, params?: Record<string, unknown>): Promise<void>
      /** With ?perf=1: slow taps, the INP so far and long frames (perf-log.ts). Null without the flag. */
      perf(): Promise<PerfReport | null>
      /** Phone deck (deck-host.ts). */
      deck: {
        open(): void
        close(): void
        state(): ReturnType<typeof deckStore.get>
        /** My own mute and deafen, as the PC session has them. */
        me(): { muted: boolean; deafened: boolean; volume: number }
        /** Open the Phone step of the tray. */
        tray(): Promise<void>
      }
    }
  }
}

/** A debug flag: ?name=1 in the URL (kept for the tab's session, like device.ts's), or localStorage callout.debug.<name> = 1. */
function debugFlag(name: string): boolean {
  try {
    const q = new URLSearchParams(location.search).get(name)
    if (q !== null) sessionStorage.setItem(`callout.debug.${name}`, q)
    return (sessionStorage.getItem(`callout.debug.${name}`) ?? localStorage.getItem(`callout.debug.${name}`)) === '1'
  } catch {
    return false
  }
}

// ?perf=1: slow taps (an INP estimate) and, on Chrome, long animation frames, logged in the console as "[perf] ...".
const perfOn = debugFlag('perf')
if (perfOn) void import('./perf-log').then((m) => m.startPerfLog()).catch(() => undefined)

window.__callout = {
  peers: () =>
    sessionStore.get().peers.map((p) => ({
      id: p.id,
      name: p.name,
      connectionState: p.connectionState,
      ping: p.ping,
      type: p.type,
      route: p.type,
      delayMs: p.delayMs,
      jitterBufferMs: p.jitterBufferMs,
      outputMs: p.outputMs,
      playout: p.playout,
      packetsReceived: p.packetsReceived,
    })),
  channel: serverChannel,
  channels: () =>
    sessionStore.get().channels.map((c) => ({
      id: c.id,
      name: c.name,
      members: c.members.map((m) => ({ id: m.id, name: m.name })),
    })),
  moveTo: (id) => moveToChannel(id),
  chat: () => chatStore.get().messages,
  sounds: () => soundLog.slice(),
  watch: () => watchStore.get().issue?.kind ?? null,
  announce: (kind, name) => announce(kind, name),
  placements: getPlacements,
  seats: seatDebug,
  replay: {
    state: () => replayStore.get(),
    energies: (freqs) => import('@/lib/audio/replay-impl').then((m) => m.replayEnergies(freqs)),
    last: () => import('@/lib/audio/replay-impl').then((m) => (m.lastReplay ? { from: m.lastReplay.from, rate: m.lastReplay.rate, samples: m.lastReplay.pcm.length, talkMs: m.lastReplay.talkMs } : null)),
    request: () => requestReplay(),
  },
  voiceFx: () => voiceFxStore.get(),
  setVoiceFx: (id) => setVoiceFx(id),
  patchSettings: (partial) => updateSettings(partial),
  notices: () => noticeStore.get().list.map((n) => n.text),
  leave: leaveRoom,
  tray: (name, params) => import('@/components/tray/tray-store').then((m) => m.tray.open(name as StepName, params)),
  perf: () => (perfOn ? import('./perf-log').then((m) => m.perfReport()) : Promise.resolve(null)),
  deck: {
    open: openDeck,
    close: disconnectPhones,
    state: () => deckStore.get(),
    me: () => ({ muted: sessionStore.get().muted, deafened: sessionStore.get().deafened, volume: settingsStore.get().outputVolume }),
    tray: () => import('@/components/tray/tray-store').then((m) => m.tray.open('phone')),
  },
}
