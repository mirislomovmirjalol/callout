import type { Row } from '@/lib/audio/seats-core'
/** Wire types shared by signaling, mesh and session. */
import type { DeckClipMessage } from '@/lib/phone/deck-protocol'
import type { TacMessage } from '@/lib/game/tactics'

export interface PeerInfo {
  id: string
  name: string
  muted: boolean
  deafened: boolean
  /** Uses push-to-talk (transmit mode), as opposed to voice activation or open mic. */
  ptt: boolean
  away: boolean
  /** Index into the teammate colours; use it modulo the palette length. */
  color: number
  /** Squad rooms: the verified account behind this connection, and whether it is the squad's host. */
  uid?: string
  host?: boolean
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
  | 'slow_down'
  | 'not_member'
  | 'forbidden'

/**
 * Payload relayed between two browsers. `gen` identifies the RTCPeerConnection
 * generation of a link: a rebuilt connection gets a higher number, which tells
 * the answering side to throw its old connection away.
 */
export type SignalData =
  | { sdp: RTCSessionDescriptionInit; gen: number }
  | { candidate: RTCIceCandidateInit; gen: number }
  | { restart: true; gen: number }
  /** The seat finder's row for the club (seats.ts). gen -1 so an older app never takes it for a restart request. */
  | { seat: Row; gen: -1 }

export interface ChatMessage {
  id: number
  /** Sender's connection id. */
  from: string
  name: string
  text: string
  /** Unix ms. */
  at: number
  /** The sender's own id for it, echoed (absent on older lines). */
  cid?: string
  /** A chat tool's line; absent for typed text. `text` is always readable on its own. */
  kind?: ChatKind
  d?: ChatData
}

export type ChatKind = 'word' | 'poll' | 'pick' | 'coin' | 'replay'

interface Voter {
  id: string
  name: string
  color: number
}

/** [eco, force] */
export type PollVotes = Voter[][]

export interface ChatData {
  /** word, pick: the person. */
  to?: string
  toName?: string
  toColor?: number
  word?: string
  side?: 'CT' | 'T'
  secs?: number
  votes?: PollVotes
  /** poll: ms left when the server sent it. Its own `until` is on its clock and is not used here. */
  left?: number
  /** Added by this client: when the poll closes, on `performance.now()`. */
  endsAt?: number
}

/** What a PC shares with its room while CS2 is live. */
export interface SquadGameShare {
  me: { team: 'CT' | 'T' | ''; alive: boolean; health: number; money: number; primary: string }
  pos: { x: number; y: number; z: number; yaw: number; at: number } | null
  /** My grenades this round. `age` is ms since the throw: the clocks of two PCs differ, so no absolute times. */
  nades?: { id: string; kind: 'smoke' | 'molotov' | 'flash' | 'he'; x: number; y: number; yaw: number; age: number; placed?: boolean }[]
}

interface ClipPart {
  id: string
  seq: number
  total: number
  mime: string
  data: string
}

export type ServerMessage =
  | {
      t: 'welcome'
      id: string
      space: string
      channel: string
      locked: boolean
      channels: ChannelInfo[]
      iceServers: RTCIceServer[]
      /** Up to 50 recent messages, oldest first. */
      chat?: ChatMessage[]
    }
  /** Full snapshot of every channel; sent to everyone in the space on any change. */
  | { t: 'space'; channels: ChannelInfo[] }
  /** To the mover only, after a successful move or create_channel. */
  | { t: 'moved'; channel: string }
  | { t: 'signal'; from: string; data: SignalData }
  | ({ t: 'chat' } & ChatMessage)
  | { t: 'sound'; from: string; sound: string }
  /** `cid`: the chat message that was refused. */
  | { t: 'error'; code: ErrorCode; cid?: string }
  | { t: 'poll'; id: number; votes: PollVotes; left: number }
  | { t: 'pong' }
  /** Squad rooms: which squad this is, my role in it, and whether it is locked. Sent after the join and whenever it changes. */
  | { t: 'squad'; id: string; name: string; color: string; glyph: string; role: 'host' | 'guest'; locked: boolean }
  /** Squad rooms: the host removed me; the server closes the socket next. */
  | { t: 'kicked' }
  /** Phone deck, PC side (see deck-host.ts and docs/protocol.md). */
  | { t: 'deck_ready'; code: string; ttl: number }
  | { t: 'deck_joined'; phone: string; count: number; token?: string }
  | { t: 'deck_left'; phone: string; count: number }
  | { t: 'deck_cmd'; from: string; action: string; args?: unknown }
  /** A room member's game state, relayed by the server (see lib/call/squad-game.ts). */
  | ({ t: 'game'; from: string } & SquadGameShare)
  /** A teammate kept a clip: please send your view of the same moment (see lib/clips/clip-angles.ts). Times are relative to now. */
  | { t: 'clip_req'; from: string; id: string; endAgoMs: number; ms: number }
  /** One chunk (base64) of a teammate's view, sent to me only. */
  | ({ t: 'clip_part'; from: string } & ClipPart)
  /** Tactics board change from someone else in the room (see lib/game/tactics.ts). */
  | ({ t: 'tac' } & TacMessage)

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
      /** The colour this device keeps, used when nobody in the space has it. */
      color?: number
    }
  | { t: 'move'; channel: string }
  | { t: 'create_channel'; name: string }
  | { t: 'signal'; to: string; data: SignalData }
  | { t: 'state'; muted: boolean; deafened: boolean; ptt?: boolean; away?: boolean }
  | { t: 'chat'; text: string; cid?: string; kind?: ChatKind; d?: ChatData }
  | { t: 'vote'; d: { poll: number; option: number } }
  | { t: 'sound'; sound: string }
  | ({ t: 'game' } & SquadGameShare)
  | { t: 'tac'; op: string; m: string; s?: unknown; id?: string }
  | { t: 'clip_req'; id: string; endAgoMs: number; ms: number }
  | ({ t: 'clip_part'; to: string } & ClipPart)
  | { t: 'ping' }
  | { t: 'kick'; to: string }
  | { t: 'lock'; locked: boolean }
  | { t: 'deck_open' }
  | { t: 'deck_close' }
  | { t: 'deck_restore'; tokens: string[] }
  | { t: 'deck_state'; s: unknown; to?: string }
  | { t: 'deck_levels'; l: number[]; n: number }
  | { t: 'deck_chat'; m: ChatMessage[]; full: boolean; to?: string }
  | DeckClipMessage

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
