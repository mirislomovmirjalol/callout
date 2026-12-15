import { announce } from './assistant'
import type { AssistantEvent } from './assistant-core'
import { chatStore } from './chat'
import { watchStore } from './mic-watch'
import { deckStore, disconnectPhones, openDeck } from './deck-host'
import type { ChatMessage } from './protocol'
import { getPlacements, moveToChannel, sessionStore } from './session'
import { settingsStore } from './settings'
import { soundLog, type SoundEvent } from './soundboard'
import type { LinkType } from './stats'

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
  playout: 'native' | 'boost' | 'placed' | null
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
      /** Id of my current channel. */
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
      /** Voice assistant: pretend something happened. */
      announce(kind: AssistantEvent, name?: string): void
      /** Kind of the mic doctor's issue shown right now, or null. */
      watch(): string | null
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
  channel: () => sessionStore.get().channel,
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
  deck: {
    open: openDeck,
    close: disconnectPhones,
    state: () => deckStore.get(),
    me: () => ({ muted: sessionStore.get().muted, deafened: sessionStore.get().deafened, volume: settingsStore.get().outputVolume }),
    tray: () => import('../components/tray/tray-store').then((m) => m.tray.open('phone')),
  },
}
