/** Wire types shared by signaling, mesh and session. */

export interface PeerInfo {
  id: string
  name: string
  muted: boolean
  deafened: boolean
  /** Uses push-to-talk (transmit mode), as opposed to voice activation or open mic. */
  ptt: boolean
  away: boolean
}

export interface ChannelInfo {
  id: string
  name: string
  peers: PeerInfo[]
}

export type ErrorCode =
  | 'bad_request'
  | 'bad_password'
  | 'space_full'
  | 'channel_full'
  | 'already_joined'
  | 'too_many_channels'

/**
 * Payload relayed between two browsers. `gen` identifies the RTCPeerConnection
 * generation of a link: a rebuilt connection gets a higher number, which tells
 * the answering side to throw its old connection away.
 */
export type SignalData =
  | { sdp: RTCSessionDescriptionInit; gen: number }
  | { candidate: RTCIceCandidateInit; gen: number }
  | { restart: true; gen: number }

export type ServerMessage =
  | {
      t: 'welcome'
      id: string
      space: string
      channel: string
      locked: boolean
      channels: ChannelInfo[]
      iceServers: RTCIceServer[]
    }
  /** Full snapshot of every channel; sent to everyone in the space on any change. */
  | { t: 'space'; channels: ChannelInfo[] }
  /** To the mover only, after a successful move or create_channel. */
  | { t: 'moved'; channel: string }
  | { t: 'signal'; from: string; data: SignalData }
  | { t: 'error'; code: ErrorCode }
  | { t: 'pong' }

export type ClientMessage =
  | {
      t: 'join'
      space: string
      name: string
      password: string
      muted: boolean
      deafened: boolean
      channel?: string
      ptt?: boolean
      away?: boolean
    }
  | { t: 'move'; channel: string }
  | { t: 'create_channel'; name: string }
  | { t: 'signal'; to: string; data: SignalData }
  | { t: 'state'; muted: boolean; deafened: boolean; ptt?: boolean; away?: boolean }
  | { t: 'ping' }

export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value === 'object' && value !== null && 't' in value) {
      return value as ServerMessage
    }
  } catch {
    // ignore malformed frames
  }
  return null
}
