// The shape of a session and the pure helpers that derive it. No side effects: those live in session.ts.
import type { PeerRuntime } from './mesh'
import type { ChannelInfo, ErrorCode, PeerInfo } from './protocol'
import type { SocketStatus } from './signaling'
import { createStore } from './store'

// ---- state -----------------------------------------------------------------------

export interface PeerView extends PeerInfo, PeerRuntime {}

export interface ChannelView {
  id: string
  name: string
  /** Everyone in the channel, including me when I am in it. */
  members: PeerInfo[]
}

export type LobbyErrorCode = ErrorCode | 'mic_denied' | 'mic_missing' | 'mic_failed'

export interface LobbyError {
  code: LobbyErrorCode
  message: string
}

export interface SessionState {
  phase: 'lobby' | 'joining' | 'room'
  space: string
  /** Id of the channel I am in. */
  channel: string
  channels: ChannelView[]
  selfId: string | null
  name: string
  locked: boolean
  /** The user's own mute switch. Deafening additionally silences the mic without changing this. */
  muted: boolean
  deafened: boolean
  away: boolean
  socket: SocketStatus
  /** Round-trip to the signaling server in ms. */
  serverPing: number | null
  localSpeaking: boolean
  /** The gate is open right now (voice, push-to-talk or open mic). */
  transmitting: boolean
  /** People in MY channel, excluding me, with live connection runtime. */
  peers: PeerView[]
  lobbyError: LobbyError | null
  /** Squad rooms only: the permanent room's name, look and my role in it. */
  squad: SquadRoom | null
}

export interface SquadRoom {
  id: string
  name: string
  color: string
  glyph: string
  role: 'host' | 'guest'
  locked: boolean
}

export const DEFAULT_CHANNEL = 'lobby'

export const initialState: SessionState = {
  phase: 'lobby',
  space: '',
  channel: DEFAULT_CHANNEL,
  channels: [],
  selfId: null,
  name: '',
  locked: false,
  muted: false,
  deafened: false,
  away: false,
  socket: 'closed',
  serverPing: null,
  localSpeaking: false,
  transmitting: false,
  peers: [],
  lobbyError: null,
  squad: null,
}

export const sessionStore = createStore<SessionState>(initialState)

/** Fast-changing mic level lives apart so only the meters re-render. */
/** `gate` is the open threshold in force (the setting, or higher while Only my voice follows your level), dBFS. */
export const levelStore = createStore({ level: -120, open: false, gate: -50 })

export const ERROR_MESSAGES: Record<LobbyErrorCode, string> = {
  bad_request: 'That room name or nickname was not accepted. Check both and try again.',
  bad_password: 'Wrong room password.',
  space_full: 'This room is full. A room holds up to 40 people.',
  channel_full: 'That channel is full. A channel holds up to 10 people.',
  already_joined: 'This connection is already in a room. Reload the page and try again.',
  too_many_channels: 'This room already has 12 channels.',
  slow_down: 'You are sending too fast. Wait a moment.',
  not_member: 'This is a squad, and only its members can join. Sign in, or ask the host for an invite.',
  forbidden: 'Only the squad host can do that.',
  mic_denied: 'Microphone access is blocked. Allow it in your browser’s site settings, then try again.',
  mic_missing: 'No microphone was found. Plug one in and try again.',
  mic_failed: 'The microphone could not be started. Another app may be using it.',
}

// ---- helpers ---------------------------------------------------------------------

export function newView(info: PeerInfo): PeerView {
  return {
    ...info,
    connectionState: 'new',
    speaking: false,
    level: 0,
    ping: null,
    type: null,
    packetsReceived: 0,
    packetsLost: 0,
    jitter: null,
    delayMs: null,
    jitterBufferMs: null,
    frameMs: null,
    bitrateKbps: null,
    outputMs: null,
    playout: null,
  }
}

export function sameInfo(a: PeerInfo, b: PeerInfo): boolean {
  return a.name === b.name && a.muted === b.muted && a.deafened === b.deafened && a.ptt === b.ptt && a.away === b.away && a.color === b.color && a.host === b.host && a.uid === b.uid
}

export function toChannelViews(channels: ChannelInfo[]): ChannelView[] {
  return channels.map((c) => ({ id: c.id, name: c.name, members: c.peers }))
}

/** Keep existing links' runtime; brand-new people start blank. */
export function mergePeers(previous: PeerView[], infos: PeerInfo[]): PeerView[] {
  return infos.map((info) => {
    const old = previous.find((p) => p.id === info.id)
    if (!old) return newView(info)
    return sameInfo(old, info) ? old : { ...old, ...info }
  })
}

export function othersIn(channels: ChannelInfo[], channelId: string, selfId: string | null): PeerInfo[] {
  return (channels.find((c) => c.id === channelId)?.peers ?? []).filter((p) => p.id !== selfId)
}

/** Show me in the target channel right away instead of waiting for the next snapshot. */
export function relocateSelf(channels: ChannelView[], selfId: string | null, target: string): ChannelView[] {
  const me = channels.flatMap((c) => c.members).find((m) => m.id === selfId)
  if (!me) return channels
  return channels.map((c) => {
    const rest = c.members.filter((m) => m.id !== selfId)
    return { ...c, members: c.id === target ? [...rest, me] : rest }
  })
}

export function micErrorCode(err: unknown): LobbyErrorCode {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') return 'mic_denied'
    if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') return 'mic_missing'
  }
  return 'mic_failed'
}
