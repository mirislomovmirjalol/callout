import { toast } from 'sonner'
import { AudioEngine, canChooseOutput, type MicConfig, type TransmitMode } from './audio'
import { Mesh, type PeerRuntime } from './mesh'
import type { ChannelInfo, ErrorCode, PeerInfo, ServerMessage, SignalData } from './protocol'
import { Signaling, type SocketStatus } from './signaling'
import {
  getVolume,
  isLocalMuted,
  isPriority,
  setFlag,
  settingsStore,
  updateSettings,
  type Settings,
  type Suppression,
} from './settings'
import { pttStore, startPttBridge, stopPttBridge } from './ptt'
import { playCue } from './sounds'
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
  /** @deprecated Same value as `space`; kept so pre-v2 UI code keeps compiling. */
  room: string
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
}

const DEFAULT_CHANNEL = 'lobby'
const AFK_CHANNEL = 'afk'
const DUCK_GAIN = 0.3
const DUCK_IN_MS = 80
const DUCK_OUT_MS = 300

const initialState: SessionState = {
  phase: 'lobby',
  space: '',
  room: '',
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
}

export const sessionStore = createStore<SessionState>(initialState)

/** Fast-changing mic level lives apart so only the meters re-render. */
export const levelStore = createStore({ level: -120, open: false })

const ERROR_MESSAGES: Record<LobbyErrorCode, string> = {
  bad_request: 'That space name or nickname was not accepted. Check both and try again.',
  bad_password: 'Wrong space password.',
  space_full: 'This space is full. A space holds up to 40 people.',
  channel_full: 'That channel is full. A channel holds up to 10 people.',
  already_joined: 'This connection is already in a space. Reload the page and try again.',
  too_many_channels: 'This space already has 12 channels.',
  mic_denied: 'Microphone access is blocked. Allow it in your browser’s site settings, then try again.',
  mic_missing: 'No microphone was found. Plug one in and try again.',
  mic_failed: 'The microphone could not be started. Another app may be using it.',
}

// ---- module-level runtime (not React state) -------------------------------------

let engine: AudioEngine | null = null

/** The live call's audio engine, for the Club check and mic test while in a space. */
export function getEngine(): AudioEngine | null {
  return engine
}
let signaling: Signaling | null = null
let mesh: Mesh | null = null
let joinToken = 0
let hasWelcomed = false
/** A join is on the wire and no welcome came back yet. */
let awaitingWelcome = false
/** The mic and mesh exist, so a `join` may go out. The socket itself is opened earlier. */
let micReady = false
let joinPending = false
/** We just entered a channel and still owe offers to everyone in it. */
let pendingEnter = false
/** The mic was muted by walking into the AFK channel (so walking out undoes it). */
let mutedByAfk = false
let ducked = false
let joinParams = { space: '', name: '', password: '', channel: DEFAULT_CHANNEL }
let appliedDevice = { deviceId: '', echoCancellation: true }
let appliedSuppression: Suppression = 'rnnoise'

function micConfigFrom(settings: Settings): MicConfig {
  return {
    deviceId: settings.micId,
    echoCancellation: settings.echoCancellation,
    rnnoise: settings.suppression === 'rnnoise', // legacy flag; `suppression` wins
    suppression: settings.suppression,
  }
}

function cue(kind: Parameters<typeof playCue>[0]) {
  const { cues, cueVolume } = settingsStore.get()
  if (!cues) return
  try {
    playCue(kind, cueVolume)
  } catch {
    // a missing or suspended audio context must never break the session
  }
}

function newView(info: PeerInfo): PeerView {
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

function sameInfo(a: PeerInfo, b: PeerInfo): boolean {
  return a.name === b.name && a.muted === b.muted && a.deafened === b.deafened && a.ptt === b.ptt && a.away === b.away
}

function patchPeer(id: string, patch: Partial<PeerView>) {
  sessionStore.set((state) => {
    const index = state.peers.findIndex((p) => p.id === id)
    if (index === -1) return state
    const current = state.peers[index]
    const keys = Object.keys(patch) as Array<keyof PeerView>
    if (keys.every((k) => Object.is(current[k], patch[k]))) return state
    const peers = state.peers.slice()
    peers[index] = { ...current, ...patch }
    return { ...state, peers }
  })
  // A priority speaker starting or stopping ducks (or restores) everyone else.
  if ('speaking' in patch && computeDuck() !== ducked) applyGains()
}

// ---- gains: volume, local mute, deafen and priority ducking -------------------------

function computeDuck(): boolean {
  const { peers, deafened } = sessionStore.get()
  if (deafened) return false
  return peers.some((p) => p.speaking && isPriority(p.name) && !isLocalMuted(p.name))
}

function targetGain(name: string, deafened: boolean, duck: boolean): number {
  if (deafened || isLocalMuted(name)) return 0
  const base = getVolume(name) / 100
  return duck && !isPriority(name) ? base * DUCK_GAIN : base
}

function applyGains() {
  const { peers, deafened } = sessionStore.get()
  const duck = computeDuck()
  // Fade the ducking in fast and out slowly; other changes use the default short ramp.
  const fadeMs = duck === ducked ? undefined : duck ? DUCK_IN_MS : DUCK_OUT_MS
  ducked = duck
  for (const peer of peers) mesh?.setGain(peer.id, targetGain(peer.name, deafened, duck), getVolume(peer.name) > 100, fadeMs)
}

// ---- state sync ------------------------------------------------------------------------

function sendState() {
  const { muted, deafened, away } = sessionStore.get()
  signaling?.send({ t: 'state', muted, deafened, ptt: settingsStore.get().transmitMode === 'ptt', away })
}

function applyMute() {
  const { muted, deafened } = sessionStore.get()
  engine?.setMuted(muted || deafened)
  applyGains()
  sendState()
}

function applyTransmitMode(mode: TransmitMode) {
  engine?.setTransmitMode(mode)
  // Leaving push-to-talk must not leave a held key stuck on.
  engine?.setPttHeld(mode === 'ptt' && pttStore.get().held)
}

function syncPttBridge(settings: Settings) {
  if (settings.transmitMode === 'ptt') startPttBridge(settings.pttHelperPort)
  else stopPttBridge()
}

function cleanup() {
  signaling?.close()
  mesh?.destroy()
  engine?.close()
  signaling = mesh = engine = null
  micReady = joinPending = hasWelcomed = awaitingWelcome = pendingEnter = mutedByAfk = ducked = false
  levelStore.set({ level: -120, open: false })
}

function backToLobby(error: LobbyError | null) {
  const wasInRoom = sessionStore.get().phase === 'room'
  joinToken += 1
  cleanup()
  sessionStore.set((s) => ({ ...initialState, space: s.space, room: s.space, name: s.name, lobbyError: error }))
  if (error && wasInRoom) cue('disconnect')
}

// ---- public actions ------------------------------------------------------------------

function sendJoin() {
  const { muted, deafened, away, channel: current } = sessionStore.get()
  awaitingWelcome = true
  signaling?.send({
    t: 'join',
    space: joinParams.space,
    name: joinParams.name,
    password: joinParams.password,
    muted,
    deafened,
    channel: hasWelcomed ? current : joinParams.channel,
    ptt: settingsStore.get().transmitMode === 'ptt',
    away,
  })
}

/** Call directly from the Join click: the AudioContext is created before the first await. */
export async function joinSpace(space: string, name: string, password: string, channel = DEFAULT_CHANNEL): Promise<void> {
  if (sessionStore.get().phase !== 'lobby') return
  const token = ++joinToken
  const audio = new AudioEngine()
  engine = audio
  joinParams = { space, name, password, channel }
  sessionStore.set({ ...initialState, phase: 'joining', space, room: space, name, channel })

  const settings = settingsStore.get()
  const config = micConfigFrom(settings)
  audio.onGate = (report) => {
    levelStore.patch({ level: report.level, open: report.open })
    const { muted, deafened } = sessionStore.get()
    sessionStore.patch({
      localSpeaking: report.speaking,
      transmitting: !(muted || deafened) && report.transmitting,
    })
  }
  audio.onNotice = (message) => toast(message)
  audio.onMicLost = () => {
    toast.error('Microphone disconnected. Switching to the system default.')
    updateSettings({ micId: '' })
  }

  signaling = new Signaling({
    onOpen: () => {
      // The socket is opened before the mic is ready (the handshake hides behind mic startup), but we
      // only announce ourselves once we can actually be heard.
      if (micReady) sendJoin()
      else joinPending = true
    },
    onMessage: onServerMessage,
    onStatus: (socket) => {
      const was = sessionStore.get().socket
      sessionStore.patch({ socket })
      if (was === 'open' && socket === 'reconnecting' && sessionStore.get().phase === 'room') cue('disconnect')
    },
    onLatency: (serverPing) => sessionStore.patch({ serverPing }),
  })
  signaling.connect()

  try {
    await audio.start(config, settings.threshold, settings.transmitMode !== 'open')
  } catch (err) {
    if (token !== joinToken) return
    backToLobby({ code: micErrorCode(err), message: ERROR_MESSAGES[micErrorCode(err)] })
    return
  }
  if (token !== joinToken) return
  appliedDevice = { deviceId: config.deviceId, echoCancellation: settings.echoCancellation }
  appliedSuppression = settings.suppression

  applyTransmitMode(settings.transmitMode)
  audio.setHighpass(settings.highpass)
  if (canChooseOutput() && settings.outputId) await audio.setOutputDevice(settings.outputId).catch(() => undefined)
  if (token !== joinToken) return

  mesh = new Mesh({
    ctx: audio.ctx,
    stream: audio.stream,
    track: audio.track,
    send: (to: string, data: SignalData) => signaling?.send({ t: 'signal', to, data }),
    update: patchPeer,
    gain: (id) => {
      const { peers, deafened } = sessionStore.get()
      const peer = peers.find((p) => p.id === id)
      return peer ? targetGain(peer.name, deafened, computeDuck()) : 1
    },
    boosted: (id) => {
      const peer = sessionStore.get().peers.find((p) => p.id === id)
      return peer ? getVolume(peer.name) > 100 : false
    },
  })
  micReady = true
  if (joinPending) {
    joinPending = false
    sendJoin()
  }
}

/** Old name of joinSpace. */
export const joinRoom = joinSpace

export function leaveRoom() {
  const { phase } = sessionStore.get()
  if (phase === 'lobby') return
  backToLobby(null)
  // After cleanup: the engine's context is closed by now, so the cue uses its own.
  if (phase === 'room') cue('leave')
}

export function clearLobbyError() {
  sessionStore.patch({ lobbyError: null })
}

export function toggleMute() {
  const { muted, deafened } = sessionStore.get()
  mutedByAfk = false
  // Unmuting while deafened brings the user fully back, as in TeamSpeak.
  if (deafened && muted) {
    sessionStore.patch({ muted: false, deafened: false })
    cue('undeafen')
  } else {
    sessionStore.patch({ muted: !muted })
    cue(muted ? 'unmute' : 'mute')
  }
  applyMute()
}

export function toggleDeafen() {
  const deafened = !sessionStore.get().deafened
  sessionStore.patch({ deafened })
  cue(deafened ? 'deafen' : 'undeafen')
  applyMute()
}

/** Ask the server to move me; the switch happens when its `moved` reply arrives. */
export function moveToChannel(channelId: string) {
  const { phase, channel } = sessionStore.get()
  if (phase !== 'room' || channelId === channel) return
  signaling?.send({ t: 'move', channel: channelId })
}

/** The server creates the channel (max 12) and moves me into it. */
export function createChannel(name: string) {
  const clean = name.trim()
  if (sessionStore.get().phase !== 'room' || !clean) return
  signaling?.send({ t: 'create_channel', name: clean })
}

/** Mute one person for me only. Persisted per nickname. */
export function toggleLocalMute(peerName: string) {
  setFlag('localMutes', peerName, !isLocalMuted(peerName))
}

/** While a priority person speaks, everyone else is ducked to 30 %. Persisted per nickname. */
export function setPriority(peerName: string, on: boolean) {
  setFlag('priority', peerName, on)
}

export function setAway(away: boolean) {
  if (sessionStore.get().away === away) return
  sessionStore.patch({ away })
  sendState()
}

// ---- server messages ---------------------------------------------------------------------

function toChannelViews(channels: ChannelInfo[]): ChannelView[] {
  return channels.map((c) => ({ id: c.id, name: c.name, members: c.peers }))
}

/** Keep existing links' runtime; brand-new people start blank. */
function mergePeers(previous: PeerView[], infos: PeerInfo[]): PeerView[] {
  return infos.map((info) => {
    const old = previous.find((p) => p.id === info.id)
    if (!old) return newView(info)
    return sameInfo(old, info) ? old : { ...old, ...info }
  })
}

function othersIn(channels: ChannelInfo[], channelId: string, selfId: string | null): PeerInfo[] {
  return (channels.find((c) => c.id === channelId)?.peers ?? []).filter((p) => p.id !== selfId)
}

/** AFK is a channel with side effects: entering sets away and mutes; leaving undoes both. */
function applyChannelRules(previous: string, next: string) {
  if (next === AFK_CHANNEL && previous !== AFK_CHANNEL) {
    const { muted } = sessionStore.get()
    if (!muted) mutedByAfk = true
    sessionStore.patch({ away: true, muted: true })
    applyMute()
  } else if (previous === AFK_CHANNEL && next !== AFK_CHANNEL) {
    const unmute = mutedByAfk
    mutedByAfk = false
    sessionStore.patch(unmute ? { away: false, muted: false } : { away: false })
    applyMute()
  }
}

function onServerMessage(message: ServerMessage) {
  switch (message.t) {
    case 'welcome': {
      awaitingWelcome = false
      mesh?.closeAll()
      mesh?.setIceServers(message.iceServers)
      signaling?.resetBackoff()
      const previous = sessionStore.get().channel
      const others = othersIn(message.channels, message.channel, message.id)
      sessionStore.patch({
        phase: 'room',
        space: message.space,
        room: message.space,
        channel: message.channel,
        channels: toChannelViews(message.channels),
        selfId: message.id,
        locked: message.locked,
        peers: others.map(newView),
      })
      pendingEnter = false
      applyGains()
      applyChannelRules(hasWelcomed ? previous : DEFAULT_CHANNEL, message.channel)
      const { muted, deafened } = sessionStore.get()
      engine?.setMuted(muted || deafened)
      // Newcomer rule: we offer to everyone already in the channel.
      for (const peer of others) mesh?.connectTo(peer.id)
      if (!hasWelcomed) cue('join')
      hasWelcomed = true
      return
    }
    case 'space': {
      onSpaceSnapshot(message.channels)
      return
    }
    case 'moved': {
      const state = sessionStore.get()
      const previous = state.channel
      // Close every old connection first; offers go out once the snapshot lists the new people.
      mesh?.closeAll()
      pendingEnter = true
      sessionStore.patch({
        channel: message.channel,
        peers: [],
        channels: relocateSelf(state.channels, state.selfId, message.channel),
      })
      applyChannelRules(previous, message.channel)
      cue('move')
      return
    }
    case 'signal': {
      if (sessionStore.get().peers.some((p) => p.id === message.from)) mesh?.handleSignal(message.from, message.data)
      return
    }
    case 'error': {
      if (awaitingWelcome || sessionStore.get().phase !== 'room') {
        backToLobby({ code: message.code, message: ERROR_MESSAGES[message.code] })
      } else {
        toast.error(ERROR_MESSAGES[message.code])
      }
      return
    }
  }
}

/** Show me in the target channel right away instead of waiting for the next snapshot. */
function relocateSelf(channels: ChannelView[], selfId: string | null, target: string): ChannelView[] {
  const me = channels.flatMap((c) => c.members).find((m) => m.id === selfId)
  if (!me) return channels
  return channels.map((c) => {
    const rest = c.members.filter((m) => m.id !== selfId)
    return { ...c, members: c.id === target ? [...rest, me] : rest }
  })
}

function onSpaceSnapshot(channels: ChannelInfo[]) {
  const state = sessionStore.get()
  const mine = channels.find((c) => c.id === state.channel)
  const others = othersIn(channels, state.channel, state.selfId)
  const iAmThere = mine?.peers.some((p) => p.id === state.selfId) ?? false

  const nextIds = new Set(others.map((p) => p.id))
  for (const peer of state.peers) {
    if (!nextIds.has(peer.id)) mesh?.remove(peer.id)
  }

  // Cues for people entering or leaving my channel (not for the initial crowd after a move).
  if (hasWelcomed && !pendingEnter) {
    const before = new Set(state.peers.map((p) => p.id))
    if (others.some((p) => !before.has(p.id))) cue('join')
    if (state.peers.some((p) => !nextIds.has(p.id))) cue('leave')
  }
  // Toasts for people entering or leaving the whole space.
  if (hasWelcomed) {
    const known = new Map(state.channels.flatMap((c) => c.members).map((m) => [m.id, m.name]))
    const now = new Map(channels.flatMap((c) => c.peers).map((m) => [m.id, m.name]))
    for (const [id, name] of now) if (id !== state.selfId && !known.has(id)) toast(`${name} joined`)
    for (const [id, name] of known) if (id !== state.selfId && !now.has(id)) toast(`${name} left`)
  }

  sessionStore.set((s) => ({
    ...s,
    channels: toChannelViews(channels),
    peers: mergePeers(s.peers, others),
  }))

  if (pendingEnter && iAmThere) {
    pendingEnter = false
    for (const peer of others) mesh?.connectTo(peer.id)
  }
  applyGains()
}

function micErrorCode(err: unknown): LobbyErrorCode {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') return 'mic_denied'
    if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') return 'mic_missing'
  }
  return 'mic_failed'
}

// ---- live settings -------------------------------------------------------------------------

let previous = settingsStore.get()
syncPttBridge(previous)

settingsStore.subscribe(() => {
  const next = settingsStore.get()
  const before = previous
  previous = next

  if (next.transmitMode !== before.transmitMode || next.pttHelperPort !== before.pttHelperPort) syncPttBridge(next)
  if (!engine) return

  if (next.threshold !== before.threshold) engine.setThreshold(next.threshold)
  if (next.transmitMode !== before.transmitMode) {
    applyTransmitMode(next.transmitMode)
    sendState()
  }
  if (next.highpass !== before.highpass) engine.setHighpass(next.highpass)
  if (next.volumes !== before.volumes || next.localMutes !== before.localMutes || next.priority !== before.priority) {
    applyGains()
  }
  if (next.outputId !== before.outputId) {
    mesh?.setOutputDevice(next.outputId)
    void engine.setOutputDevice(next.outputId).catch(() => toast.error('Could not switch the output device.'))
  }

  const deviceChanged =
    next.micId !== appliedDevice.deviceId || next.echoCancellation !== appliedDevice.echoCancellation
  const suppressionChanged = next.suppression !== appliedSuppression

  if (deviceChanged) {
    // One rebuild that carries the (possibly also changed) suppression kind.
    const revertDevice = appliedDevice
    const revertSuppression = appliedSuppression
    engine
      .reconfigure(micConfigFrom(next))
      .then(() => {
        appliedDevice = { deviceId: next.micId, echoCancellation: next.echoCancellation }
        appliedSuppression = next.suppression
      })
      .catch(() => {
        toast.error('Could not switch the microphone. Keeping the previous one.')
        updateSettings({
          micId: revertDevice.deviceId,
          echoCancellation: revertDevice.echoCancellation,
          suppression: revertSuppression,
        })
      })
  } else if (suppressionChanged) {
    const reverted = appliedSuppression
    appliedSuppression = next.suppression
    engine.setSuppression(next.suppression).catch(() => {
      appliedSuppression = reverted
      toast.error('Could not switch noise suppression. Keeping the previous one.')
      updateSettings({ suppression: reverted })
    })
  }
})

// Push-to-talk key state (from the helper or the focused page) drives the gate directly.
let lastHeld = false
pttStore.subscribe(() => {
  const held = pttStore.get().held
  if (held === lastHeld) return
  lastHeld = held
  if (!engine || settingsStore.get().transmitMode !== 'ptt') return
  engine.setPttHeld(held)
  const { muted, deafened } = sessionStore.get()
  if (!muted && !deafened) cue(held ? 'ptt-on' : 'ptt-off')
})

window.addEventListener('pagehide', () => leaveRoom())
