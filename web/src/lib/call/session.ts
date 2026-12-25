import { AudioEngine, canChooseOutput, type MicConfig, type TransmitMode } from '@/lib/audio/audio'
import { addChat, addPending, applyPoll, CHAT_MAX_CHARS, chatPreview, countsUnread, failAllPending, failPending, isChatAttended, resetChat, retryPending, setChatHistory, setMyVote, showSlowDown } from '@/lib/room/chat'
import { newCid } from '@/lib/room/chat-core'
import { createLane, type Lane } from './lane'
import { Mesh } from './mesh'
import { pushNotice } from '@/lib/app/notices'
import type { ChannelInfo, ClientMessage, ServerMessage, SignalData, ChatData, ChatKind } from './protocol'
import { Signaling } from './signaling'
import { handleTac, tacConnected } from '@/lib/game/tactics'
import {
  getVolume,
  isLocalMuted,
  isPriority,
  isSoundMuted,
  setFlag,
  settingsStore,
  updateSettings,
  type Settings,
  type Suppression,
} from '@/lib/app/settings'
import { pttStore, startPttBridge, stopPttBridge } from '@/lib/audio/ptt'
import { getMyColor } from '@/lib/room/me'
import { announce } from '@/lib/audio/assistant'
import { featureStore } from '@/lib/audio/features-settings'
import { positionsActive } from '@/lib/audio/positions-core'
import { placementOf, seatStore } from '@/lib/audio/positions'
import { receiveSeatRow, stopSeats, syncSeats } from '@/lib/audio/seats'
import { playCue } from '@/lib/audio/sounds'
import { logSound, playClip, preloadSounds, soundLabel, stopClips } from '@/lib/audio/soundboard'
import { resetVoiceFx } from '@/lib/audio/voice-fx'
import { muteVoice, onReplaySound, stopReplay } from '@/lib/audio/replay'
import { refreshSquads } from '@/lib/account/account'
import { registerSquadTitle, roomOfSquad } from '@/lib/room/identity'
import { navigate } from '@/lib/app/router'
import {
  DEFAULT_CHANNEL,
  ERROR_MESSAGES,
  initialState,
  levelStore,
  mergePeers,
  micErrorCode,
  newView,
  othersIn,
  relocateSelf,
  sessionStore,
  toChannelViews,
  type LobbyError,
  type PeerView,
} from './session-state'

import { isSoloSpace } from '@/lib/phone/solo-core'
import { isMoveRefusal, MOVE_TIMEOUT_MS, shownChannels, stillMoving } from './move-core'
import { newBucket, take } from '@/lib/audio/sound-limit-core'
export { levelStore, sessionStore } from './session-state'
export type { ChannelView, LobbyErrorCode, PeerView, SessionState } from './session-state'

const AFK_CHANNEL = 'afk'
const DUCK_GAIN = 0.3
const DUCK_IN_MS = 80
const DUCK_OUT_MS = 300

// ---- module-level runtime (not React state) -------------------------------------

let engine: AudioEngine | null = null

/** The live call's audio engine, for the Club check and mic test while in a space. */
export function getEngine(): AudioEngine | null {
  return engine
}

/** Level of each remote voice right now (0..1 linear), by peer id. */
/** Where each voice sits in the audio graph right now (test hook and the Settings strip). */
export function getPlacements(): Record<string, number | null> {
  return mesh?.placements() ?? {}
}

export function getRemoteLevels(): Record<string, number> {
  return mesh?.levels() ?? {}
}

/** Open the microphone again with the current settings (the mic watch offers it when the mic stopped). */
export function restartMic(): Promise<void> {
  return engine ? engine.reconfigure(micConfigFrom(settingsStore.get())) : Promise.resolve()
}
let signaling: Signaling | null = null
let mesh: Mesh | null = null
let lane: Lane | null = null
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
/** The channel the server has me in. The store's `channel` runs ahead of it while a move is on its way. */
let confirmedChannel = DEFAULT_CHANNEL
/** A move the server has not answered yet (already shown), and its time limit. */
let movingTo: string | null = null
let moveTimer = 0
/** My soundboard clips, counted the way the server counts them (sound-limit-core.ts). */
const soundBucket = newBucket()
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

function patchPeer(id: string, patch: Partial<PeerView>) {
  let routeChanged = false
  sessionStore.set((state) => {
    const index = state.peers.findIndex((p) => p.id === id)
    if (index === -1) return state
    const current = state.peers[index]
    const keys = Object.keys(patch) as Array<keyof PeerView>
    if (keys.every((k) => Object.is(current[k], patch[k]))) return state
    // Found to be in the same club (or not any more): their voice moves to their side.
    routeChanged = 'type' in patch && (current.type === 'lan') !== (patch.type === 'lan')
    const peers = state.peers.slice()
    peers[index] = { ...current, ...patch }
    return { ...state, peers }
  })
  // A priority speaker starting or stopping ducks (or restores) everyone else.
  if (routeChanged || ('speaking' in patch && computeDuck() !== ducked)) applyGains()
}

// ---- gains: volume, local mute, deafen and priority ducking -------------------------

function computeDuck(): boolean {
  const { peers, deafened } = sessionStore.get()
  if (deafened) return false
  return peers.some((p) => p.speaking && isPriority(p.name) && !isLocalMuted(p.name))
}

function targetGain(name: string, deafened: boolean, duck: boolean): number {
  if (deafened || isLocalMuted(name)) return 0
  const base = (getVolume(name) / 100) * (settingsStore.get().outputVolume / 100)
  return duck && !isPriority(name) ? base * DUCK_GAIN : base
}

/** Two output channels: a mono device (or a headset in call mode that reports one) cannot place a voice. */
const stereoOut = () => (engine?.ctx.destination.maxChannelCount ?? 2) >= 2

/** Where each person in my channel sits (-1..1), or null when voice positions are not active (off, alone, mono output). */
function placeOf(): Record<string, number> | null {
  const state = sessionStore.get()
  const f = featureStore.get()
  if (!positionsActive(f.positions, state.peers.length, stereoOut())) return null
  return placementOf(state, f).pos
}

function applyGains() {
  const { peers, deafened } = sessionStore.get()
  const duck = computeDuck()
  // Fade the ducking in fast and out slowly; other changes use the default short ramp.
  const fadeMs = duck === ducked ? undefined : duck ? DUCK_IN_MS : DUCK_OUT_MS
  ducked = duck
  const place = placeOf()
  for (const peer of peers) muteVoice(peer.id, isLocalMuted(peer.name))
  for (const peer of peers) mesh?.setGain(peer.id, targetGain(peer.name, deafened, duck), getVolume(peer.name) > 100, fadeMs, place ? (place[peer.id] ?? 0) : null)
  syncSeatFinder(place !== null)
}

/** The seat finder runs while voices are placed and 3 to 7 of us share a club (more is too many to order), and
 *  while the browser's own noise filter is off: it would wipe out the leaks the finder listens for. */
function syncSeatFinder(placed: boolean) {
  const state = sessionStore.get()
  const club = state.peers.filter((p) => p.type === 'lan').map((p) => p.id)
  const tap = engine?.micTap()
  if (!placed || !engine || !state.selfId || club.length < 2 || club.length > 6 || !tap || tap.noiseSuppression) {
    if (seatStore.get().status !== 'off') stopSeats()
    return
  }
  syncSeats({
    ctx: engine.ctx,
    me: state.selfId,
    club,
    mic: () => engine?.micTap()?.stream ?? null,
    streamOf: (id) => mesh?.streamOf(id) ?? null,
    send: (to, row) => signaling?.send({ t: 'signal', to, data: { seat: row, gen: -1 } }),
  })
}

// ---- phone deck hooks (the logic lives in deck-host.ts) -----------------------------------

type DeckHandler = (message: ServerMessage) => void
let deckHandler: DeckHandler | null = null

let roomGameHandler: ((message: Extract<ServerMessage, { t: 'game' }>) => void) | null = null

let roomClipHandler: ((message: Extract<ServerMessage, { t: 'clip_req' | 'clip_part' }>) => void) | null = null

/** clip-angles.ts gets every `clip_req` and `clip_part`. */
export function setRoomClipHandler(handler: typeof roomClipHandler) {
  roomClipHandler = handler
}

/** squad-game.ts gets every teammate's `game` message. */
export function setRoomGameHandler(handler: typeof roomGameHandler) {
  roomGameHandler = handler
}

/** deck-host.ts gets every `deck_*` message and each `welcome` (a new socket needs a new deck). */
export function setDeckHandler(handler: DeckHandler | null) {
  deckHandler = handler
}

/** Bytes still waiting in the room socket (clips are paced by it). */
let lastIceServers: RTCIceServer[] = []
/** The STUN/TURN servers the room gave us (welcome): the phone deck's direct video link uses them too. */
export const roomIceServers = () => lastIceServers
export const deckBuffered = () => signaling?.buffered() ?? 0

/** Send a message on the live signaling socket. False when there is none open. */
export function sendDeck(message: ClientMessage): boolean {
  return signaling?.send(message) ?? false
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
  stopSeats()
  signaling?.close()
  mesh?.destroy()
  lane?.close()
  lane = null
  engine?.close()
  signaling = mesh = engine = null
  micReady = joinPending = hasWelcomed = awaitingWelcome = pendingEnter = mutedByAfk = ducked = false
  window.clearTimeout(moveTimer)
  movingTo = null
  confirmedChannel = DEFAULT_CHANNEL
  levelStore.set({ level: -120, open: false, gate: settingsStore.get().threshold })
  stopClips()
  resetChat()
  resetVoiceFx()
  stopReplay()
}

function backToLobby(error: LobbyError | null) {
  const wasInRoom = sessionStore.get().phase === 'room'
  joinToken += 1
  cleanup()
  sessionStore.set((s) => ({ ...initialState, space: s.space, name: s.name, lobbyError: error }))
  if (error && wasInRoom) cue('disconnect')
}

// ---- public actions ------------------------------------------------------------------

function sendJoin() {
  const { muted, deafened, away } = sessionStore.get()
  awaitingWelcome = true
  signaling?.send({
    t: 'join',
    space: joinParams.space,
    name: joinParams.name,
    password: joinParams.password,
    muted,
    deafened,
    channel: hasWelcomed ? confirmedChannel : joinParams.channel,
    ptt: settingsStore.get().transmitMode === 'ptt',
    away,
    color: getMyColor(),
  })
}

/** Call directly from the Join click: the AudioContext is created before the first await. */
export async function joinSpace(space: string, name: string, password: string, channel = DEFAULT_CHANNEL, solo = false): Promise<void> {
  if (sessionStore.get().phase !== 'lobby') return
  if (solo) return joinSolo(space, name, password, channel)
  const token = ++joinToken
  const audio = new AudioEngine()
  engine = audio
  joinParams = { space, name, password, channel }
  confirmedChannel = channel
  // Voice off (settings.voiceOff): in the room, silent both ways, until you press Unmute.
  const quiet = settingsStore.get().voiceOff
  sessionStore.set({ ...initialState, phase: 'joining', space, name, channel, muted: quiet, deafened: quiet })

  const settings = settingsStore.get()
  const config = micConfigFrom(settings)
  audio.onGate = (report) => {
    levelStore.patch({ level: report.level, open: report.open, gate: report.threshold })
    const { muted, deafened } = sessionStore.get()
    sessionStore.patch({
      localSpeaking: report.speaking,
      transmitting: !(muted || deafened) && report.transmitting,
    })
  }
  audio.onNotice = (message) => pushNotice('info', message)
  audio.onMicLost = () => {
    pushNotice('error', 'Microphone disconnected. Switching to the system default.')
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
      // A move sent on a socket that dropped may never be answered: show where the server has me.
      if (socket !== 'open') {
        undoMove(false)
        failAllPending()
      }
      sessionStore.patch({ socket })
      if (sessionStore.get().phase !== 'room') return
      if (was === 'open' && socket === 'reconnecting') {
        cue('disconnect')
        pushNotice('connection', 'Connection lost. Reconnecting.')
      } else if (was === 'reconnecting' && socket === 'open') {
        pushNotice('connection', 'Back online.')
      }
    },
    onLatency: (serverPing) => sessionStore.patch({ serverPing }),
  }, joinParams.space)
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

  lane = createLane(audio.ctx, audio.sent)
  mesh = new Mesh({
    ctx: audio.ctx,
    stream: audio.stream,
    track: audio.track,
    lane,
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
    pan: (id) => placeOf()?.[id] ?? null,
  })
  micReady = true
  if (joinPending) {
    joinPending = false
    sendJoin()
  }
}

/**
 * Solo (lib/phone/solo.ts): the room socket only, for the phone deck. No microphone, no audio engine, no peers: the private
 * room exists so the phone has something to pair with.
 */
function joinSolo(space: string, name: string, password: string, channel: string) {
  ++joinToken
  joinParams = { space, name, password, channel }
  confirmedChannel = channel
  sessionStore.set({ ...initialState, phase: 'joining', space, name, channel, muted: true })
  micReady = true
  signaling = new Signaling({
    onOpen: () => sendJoin(),
    onMessage: onServerMessage,
    onStatus: (socket) => {
      if (socket !== 'open') undoMove(false)
      sessionStore.patch({ socket })
    },
    onLatency: (serverPing) => sessionStore.patch({ serverPing }),
  }, space)
  signaling.connect()
}

export function leaveRoom() {
  const { phase, space } = sessionStore.get()
  if (phase === 'lobby') return
  backToLobby(null)
  // After cleanup: the engine's context is closed by now, so the cue uses its own. Solo was never a call: no sound.
  if (phase === 'room' && !isSoloSpace(space)) cue('leave')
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

/**
 * Move me to another channel. The channel list shows it at once; the voices switch when the server's `moved` reply
 * arrives. A refusal (full, gone) or no reply in MOVE_TIMEOUT_MS puts the list back where the server has me.
 */
export function moveToChannel(channelId: string) {
  const { phase, channel } = sessionStore.get()
  if (phase !== 'room' || channelId === channel) return
  if (!signaling?.send({ t: 'move', channel: channelId })) return
  showMove(channelId)
}

/** The channel the server has me in (the store's `channel` may already show a move on its way). */
export const serverChannel = () => confirmedChannel

/** Shows me in `target` while its move is on its way, or (null) back where the server has me. */
function showMove(target: string | null) {
  window.clearTimeout(moveTimer)
  movingTo = target
  const state = sessionStore.get()
  const channel = target ?? confirmedChannel
  sessionStore.patch({ channel, moving: target, channels: relocateSelf(state.channels, state.selfId, channel) })
  if (target !== null) moveTimer = window.setTimeout(() => undoMove(true), MOVE_TIMEOUT_MS)
}

function undoMove(timedOut: boolean) {
  if (movingTo === null) return
  showMove(null)
  if (timedOut) pushNotice('error', 'Could not switch channel. Try again.')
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

/** Their soundboard clips stop playing for me. Persisted per nickname. */
export function toggleSoundMute(peerName: string) {
  setFlag('soundMutes', peerName, !isSoundMuted(peerName))
}

/** The line shows at once; it says "Not sent" if the server never shows it back (lib/room/chat.ts). */
export function sendChat(text: string): boolean {
  const clean = text.trim().slice(0, CHAT_MAX_CHARS)
  if (!clean || sessionStore.get().phase !== 'room') return false
  const cid = newCid()
  addPending(cid, clean)
  deliverChat(cid, clean)
  return true
}

/** "Not sent. Tap to retry": the same `cid`, so the server never stores it twice. */
export function retryChat(cid: string) {
  const text = retryPending(cid)
  if (text !== null) deliverChat(cid, text)
}

function deliverChat(cid: string, text: string) {
  const { phase, socket } = sessionStore.get()
  if (phase !== 'room' || socket !== 'open' || !signaling?.send({ t: 'chat', text, cid })) failPending(cid)
}

/** A chat tool: a quick word, a poll, a pick, a coin or the replay line. `text` is what an older app shows. */
export function sendFun(kind: ChatKind, text: string, d?: ChatData) {
  const { phase, socket } = sessionStore.get()
  if (phase !== 'room' || socket !== 'open' || !signaling?.send({ t: 'chat', text, kind, d, cid: newCid() })) pushNotice('error', 'Not sent. Try again.')
}

export function sendVote(poll: number, option: number) {
  if (sessionStore.get().socket === 'open' && signaling?.send({ t: 'vote', d: { poll, option } })) setMyVote(poll, option)
}

/**
 * Plays my own clip the moment I press it and sends it to the others (the server's echo back to me is ignored). The
 * server's limit is kept here too, a little stricter, so a clip never plays only for me.
 */
export function sendSound(sound: string): boolean {
  const { phase, socket } = sessionStore.get()
  if (phase !== 'room' || socket !== 'open' || !signaling) return false
  if (!take(soundBucket, performance.now())) {
    showSlowDown()
    return false
  }
  if (!signaling.send({ t: 'sound', sound })) return false
  // Replay is not a clip: every browser plays its own recording when the server's message comes (replay.ts).
  if (sound !== 'replay') playSound(sessionStore.get().selfId ?? '', sound)
  return true
}

export function setAway(away: boolean) {
  if (sessionStore.get().away === away) return
  sessionStore.patch({ away })
  sendState()
}

function findMember(id: string) {
  return sessionStore.get().channels.flatMap((c) => c.members).find((m) => m.id === id)
}

const colorOf = (id: string) => findMember(id)?.color

/** A clip from the server. My own clips played when I pressed them (sendSound), so their echo is skipped here. */
function onSound(from: string, sound: string) {
  const self = from === sessionStore.get().selfId
  if (sound === 'replay') {
    // Not a clip: every browser plays its own last 8 seconds of talking (replay.ts).
    const who = findMember(from)
    if (who) onReplaySound(from, who, self)
    return
  }
  if (!self) playSound(from, sound)
}

function playSound(from: string, sound: string) {
  const { deafened, selfId, name } = sessionStore.get()
  const self = from === selfId
  const who = findMember(from) ?? (self ? { name, color: undefined } : undefined)
  const label = soundLabel(sound)
  if (!who || !label) return
  const played = !deafened && !isSoundMuted(who.name) && engine !== null
  logSound({ from, name: who.name, sound, played })
  if (!played || !engine) return
  playClip(engine.ctx, sound, settingsStore.get().soundVolume).catch(() => undefined)
  pushNotice('sound', `${self ? 'You' : who.name} played ${label}`, who.color)
}

// ---- server messages ---------------------------------------------------------------------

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
      lastIceServers = message.iceServers
      signaling?.resetBackoff()
      const previous = confirmedChannel
      confirmedChannel = message.channel
      window.clearTimeout(moveTimer)
      movingTo = null
      const others = othersIn(message.channels, message.channel, message.id)
      sessionStore.patch({
        phase: 'room',
        space: message.space,
        channel: message.channel,
        moving: null,
        channels: toChannelViews(message.channels),
        selfId: message.id,
        locked: message.locked,
        peers: others.map(newView),
      })
      pendingEnter = false
      setChatHistory(message.chat ?? [], message.id, sessionStore.get().name)
      applyGains()
      applyChannelRules(hasWelcomed ? previous : DEFAULT_CHANNEL, message.channel)
      const { muted, deafened } = sessionStore.get()
      engine?.setMuted(muted || deafened)
      // Newcomer rule: we offer to everyone already in the channel.
      for (const peer of others) mesh?.connectTo(peer.id)
      if (!hasWelcomed && !isSoloSpace(message.space)) {
        cue('join')
        preloadSounds()
      }
      hasWelcomed = true
      tacConnected((m) => sendDeck(m as ClientMessage))
      deckHandler?.(message)
      return
    }
    case 'game': {
      roomGameHandler?.(message)
      return
    }
    case 'clip_req':
    case 'clip_part': {
      roomClipHandler?.(message)
      return
    }
    case 'tac': {
      handleTac(message)
      deckHandler?.(message) // deck tabs of this browser have no room socket: deck-host relays to them
      return
    }
    case 'deck_ready':
    case 'deck_joined':
    case 'deck_left':
    case 'deck_cmd': {
      deckHandler?.(message)
      return
    }
    case 'space': {
      onSpaceSnapshot(message.channels)
      return
    }
    case 'moved': {
      const state = sessionStore.get()
      const previous = confirmedChannel
      confirmedChannel = message.channel
      // A newer move (a second tap) still waits for its own reply and stays shown.
      const still = stillMoving(movingTo, message.channel)
      if (still === null) {
        window.clearTimeout(moveTimer)
        movingTo = null
      }
      const shown = still ?? message.channel
      // Close every old connection first; offers go out once the snapshot lists the new people.
      mesh?.closeAll()
      pendingEnter = true
      sessionStore.patch({
        channel: shown,
        moving: still,
        peers: [],
        channels: relocateSelf(state.channels, state.selfId, shown),
      })
      applyChannelRules(previous, message.channel)
      cue('move')
      announce('moved')
      return
    }
    case 'signal': {
      if (!sessionStore.get().peers.some((p) => p.id === message.from)) return
      if ('seat' in message.data) receiveSeatRow(message.from, message.data.seat)
      else mesh?.handleSignal(message.from, message.data)
      return
    }
    case 'error': {
      // Not a join problem: the chat and the soundboard show it inline.
      if (message.code === 'slow_down') {
        showSlowDown(message.cid)
        return
      }
      // A move that was refused (that channel is full or gone): back where the server has me. The notice follows.
      if (movingTo !== null && isMoveRefusal(message.code)) undoMove(false)
      if (awaitingWelcome || sessionStore.get().phase !== 'room') {
        backToLobby({ code: message.code, message: ERROR_MESSAGES[message.code] })
      } else {
        pushNotice('error', ERROR_MESSAGES[message.code])
      }
      return
    }
    case 'poll': {
      applyPoll(message.id, message.votes, message.left)
      return
    }
    case 'chat': {
      addChat(message)
      if (message.from === sessionStore.get().selfId || !countsUnread(message)) return
      const color = colorOf(message.from)
      pushNotice('chat', `${message.name}: ${chatPreview(message)}`, color)
      if (!isChatAttended()) {
        cue('chat')
        announce('chat', message.name)
      }
      return
    }
    case 'sound': {
      onSound(message.from, message.sound)
      return
    }
    case 'squad': {
      const { t: _t, ...squad } = message
      void _t
      sessionStore.patch({ squad })
      registerSquadTitle(roomOfSquad(squad.id), squad.name)
      return
    }
    case 'kicked': {
      backToLobby(null)
      pushNotice('error', 'You are no longer in that squad.')
      void refreshSquads()
      navigate('/')
      return
    }
  }
}

/** Host actions in a squad room. The server checks the role again. */
export function kickFromRoom(peerId: string) {
  signaling?.send({ t: 'kick', to: peerId })
}

function onSpaceSnapshot(channels: ChannelInfo[]) {
  const state = sessionStore.get()
  // The voices follow the server's channel, never a move still on its way.
  const mine = channels.find((c) => c.id === confirmedChannel)
  const others = othersIn(channels, confirmedChannel, state.selfId)
  const iAmThere = mine?.peers.some((p) => p.id === state.selfId) ?? false

  const nextIds = new Set(others.map((p) => p.id))
  for (const peer of state.peers) {
    if (!nextIds.has(peer.id)) mesh?.remove(peer.id)
  }

  // Cues for people entering or leaving my channel (not for the initial crowd after a move).
  if (hasWelcomed && !pendingEnter) {
    const before = new Set(state.peers.map((p) => p.id))
    const arrived = others.filter((p) => !before.has(p.id))
    const gone = state.peers.filter((p) => !nextIds.has(p.id))
    if (arrived.length) cue('join')
    if (gone.length) cue('leave')
    for (const p of arrived) announce('joined', p.name)
    for (const p of gone) announce('left', p.name)
  }
  // Notices for people entering or leaving the whole space.
  if (hasWelcomed) {
    const known = new Map(state.channels.flatMap((c) => c.members).map((m) => [m.id, m]))
    const now = new Map(channels.flatMap((c) => c.peers).map((m) => [m.id, m]))
    for (const [id, who] of now) if (id !== state.selfId && !known.has(id)) pushNotice('join', `${who.name} joined`, who.color)
    for (const [id, who] of known) if (id !== state.selfId && !now.has(id)) pushNotice('leave', `${who.name} left`, who.color)
  }

  sessionStore.set((s) => ({
    ...s,
    channels: shownChannels(toChannelViews(channels), s.selfId, movingTo),
    peers: mergePeers(s.peers, others),
  }))

  if (pendingEnter && iAmThere) {
    pendingEnter = false
    for (const peer of others) mesh?.connectTo(peer.id)
  }
  applyGains()
}

// Voice positions switched on or off, a voice dragged somewhere else, a side tapped, or the seat finder found the row.
let placing = featureStore.get()
featureStore.subscribe(() => {
  const next = featureStore.get()
  const changed = next.positions !== placing.positions || next.positionMap !== placing.positionMap || next.sides !== placing.sides
  placing = next
  if (changed && sessionStore.get().phase === 'room') applyGains()
})
let seatRow = seatStore.get().row
seatStore.subscribe(() => {
  const next = seatStore.get().row
  if (next === seatRow) return
  seatRow = next
  if (sessionStore.get().phase === 'room') applyGains()
})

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
  if (next.volumes !== before.volumes || next.outputVolume !== before.outputVolume || next.localMutes !== before.localMutes || next.priority !== before.priority) {
    applyGains()
  }
  if (next.outputId !== before.outputId) {
    mesh?.setOutputDevice(next.outputId)
    void engine.setOutputDevice(next.outputId).catch(() => pushNotice('error', 'Could not switch the output device.'))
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
        pushNotice('error', 'Could not switch the microphone. Keeping the previous one.')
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
      pushNotice('error', 'Could not switch noise suppression. Keeping the previous one.')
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
