import { moveToChannel, sessionStore } from './session'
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
  playout: 'native' | 'boost' | null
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
}
