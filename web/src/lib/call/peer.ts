import { RemoteAudio, type Playout } from '@/lib/audio/playback'
import { dropVoice, tapVoice } from '@/lib/audio/replay'
import { LANE_FRAME_MS, LANE_LABEL, type Lane, type LaneLink } from './lane'
import type { SignalData } from './protocol'
import { mungeOpusSdp } from './sdp'
import { collectStats, type LinkStats } from './stats'

export interface PeerRuntime extends LinkStats {
  connectionState: RTCPeerConnectionState
  speaking: boolean
  /** Smoothed-for-display input level, 0..1 in steps of 0.1. */
  level: number
  // Filled by collectStats (stats.ts); declared here so views can initialise them.
  delayMs: number | null
  jitterBufferMs: number | null
  frameMs: number | null
  bitrateKbps: number | null
  /** Which path plays this person: native <audio>, the fast lane, the WebAudio boost path, or the placed one. */
  playout: Playout | null
}

export interface LinkEnv {
  ctx: AudioContext
  stream: MediaStream
  track: MediaStreamTrack
  lane: Lane | null
  iceServers(): RTCIceServer[]
  send(to: string, data: SignalData): void
  update(id: string, patch: Partial<PeerRuntime>): void
  gain(id: string): number
  /** The person's volume setting is above 100 %, so they play through the WebAudio boost path. */
  boosted(id: string): boolean
  /** Where the voice sits (-1..1) while voice positions are active, else null. */
  pan(id: string): number | null
}

const MAX_RESTARTS = 3
const DISCONNECT_GRACE_MS = 4_000
const RECOVERY_RETRY_MS = 10_000
const OFFER_PATIENCE_MS = 5_000
const SPEAKING_LEVEL = 0.02
const SPEAKING_HOLD_MS = 300
const STATS_INTERVAL_MS = 2_000

/** One RTCPeerConnection to one remote peer, including restart and rebuild logic. */
export class PeerLink {
  readonly id: string
  /** True when we entered the channel after the peer and so send the offers on this link. */
  readonly offerer: boolean

  private readonly env: LinkEnv
  private pc: RTCPeerConnection | null = null
  private gen = 0
  private sender: RTCRtpSender | null = null
  private audio: RemoteAudio | null = null
  private lane: LaneLink | null = null

  private pendingIce: RTCIceCandidateInit[] = []
  private outbox: SignalData[] = []
  private sdpSent = false
  private chain: Promise<void> = Promise.resolve()

  private restarts = 0
  private disconnectTimer: number | undefined
  private retryTimer: number | undefined
  private lastVoiceAt = 0
  private rawLevel = 0
  private lastStatsAt = 0
  private offerSentAt = 0
  private statsBusy = false
  private closed = false

  constructor(id: string, offerer: boolean, env: LinkEnv) {
    this.id = id
    this.offerer = offerer
    this.env = env
  }

  /** Newcomer side: build the connection and send the first offer. */
  start() {
    const pc = this.createPc(1)
    this.enqueue(() => this.negotiate(pc, false))
  }

  handleSignal(data: SignalData) {
    this.enqueue(async () => {
      if ('sdp' in data) {
        if (data.sdp.type === 'offer' && !this.offerer) await this.onOffer(data.sdp, data.gen)
        else if (data.sdp.type === 'answer' && this.offerer) await this.onAnswer(data.sdp, data.gen)
      } else if ('candidate' in data) {
        await this.onCandidate(data.candidate, data.gen)
      } else if (this.offerer && data.gen === this.gen && this.pc) {
        this.onRestartRequest(this.pc)
      }
    })
  }

  setGain(gain: number, boost: boolean, fadeMs?: number, pan: number | null = null) {
    this.audio?.setLevel(gain, boost, fadeMs, pan)
  }

  /** The received voice, null before it arrives (the seat finder listens to a copy). */
  stream(): MediaStream | null {
    return this.audio?.media ?? null
  }

  placement(): number | null {
    return this.audio?.placement() ?? null
  }

  setOutputDevice(deviceId: string) {
    void this.audio?.setOutputDevice(deviceId)
  }

  /** The decoded voice's level right now, 0..1 linear (the mic watch compares it with the mic to find echo). */
  voiceLevel(): number {
    return this.rawLevel
  }

  /** Called every 100 ms: speaking detection, plus stats every 2 s. */
  poll(now: number) {
    const pc = this.pc
    if (!pc || this.closed) return

    let level = 0
    for (const receiver of pc.getReceivers()) {
      if (receiver.track.kind !== 'audio' || typeof receiver.getSynchronizationSources !== 'function') continue
      level = Math.max(level, receiver.getSynchronizationSources()[0]?.audioLevel ?? 0)
    }
    this.rawLevel = level
    if (level > SPEAKING_LEVEL) this.lastVoiceAt = now
    const speaking = now - this.lastVoiceAt < SPEAKING_HOLD_MS
    this.env.update(this.id, {
      speaking,
      level: speaking ? Math.round(Math.min(1, level * 4) * 10) / 10 : 0,
    })

    if (!this.statsBusy && now - this.lastStatsAt >= STATS_INTERVAL_MS) {
      this.lastStatsAt = now
      this.statsBusy = true
      const waiting = this.lane?.bufferMs() ?? null
      collectStats(pc, this.audio?.outputLatencyMs() ?? null, waiting === null ? null : { bufferMs: waiting, frameMs: LANE_FRAME_MS })
        .then((stats) => {
          if (this.pc !== pc || this.closed) return
          if (this.lane) {
            this.lane.normalMs = stats.normalMs
            this.lane.setLocal(stats.type === 'lan')
          }
          this.env.update(this.id, { ...stats, playout: this.audio?.playout ?? null })
        })
        .catch(() => undefined)
        .finally(() => {
          this.statsBusy = false
        })
    }
  }

  close() {
    this.closed = true
    this.teardownPc()
  }

  // ---- connection lifecycle -------------------------------------------

  private createPc(gen: number): RTCPeerConnection {
    this.gen = gen
    this.pendingIce = []
    this.outbox = []
    this.sdpSent = false
    this.lastStatsAt = 0

    const pc = new RTCPeerConnection({
      iceServers: this.env.iceServers(),
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      // Never filter host candidates: they are the LAN path.
      iceTransportPolicy: 'all',
      // iceCandidatePoolSize stays 0: measured no gain (the offer is created in the same tick as the connection), see README.
    })
    this.pc = pc
    this.sender = pc.addTrack(this.env.track, this.env.stream)
    void this.tuneSender()
    // Unordered and never sent again: a late packet is worth nothing. An older app just leaves the channel alone.
    if (this.offerer && this.env.lane) this.openLane(pc, pc.createDataChannel(LANE_LABEL, { ordered: false, maxRetransmits: 0 }))
    pc.ondatachannel = ({ channel }) => {
      if (this.pc === pc && this.env.lane && !this.lane && channel.label === LANE_LABEL) this.openLane(pc, channel)
      else channel.close()
    }

    pc.ontrack = (event) => {
      if (this.pc !== pc) return
      const receiver = event.receiver
      // Minimum-delay hint; the browser still adapts upward when the network needs it.
      if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0
      const stream = event.streams[0] ?? new MediaStream([event.track])
      this.audio?.destroy()
      this.audio = new RemoteAudio(this.env.ctx, stream, this.env.gain(this.id), this.env.boosted(this.id), this.env.pan(this.id))
      // Replay listens to a copy of the stream beside the playback above; it never sits inside it.
      tapVoice(this.id, stream)
    }
    pc.onicecandidate = (event) => {
      if (this.pc !== pc || !event.candidate) return
      this.sendSignal({ candidate: event.candidate.toJSON(), gen: this.gen })
    }
    pc.onconnectionstatechange = () => this.onConnectionState(pc)
    this.env.update(this.id, { connectionState: pc.connectionState })
    return pc
  }

  private openLane(pc: RTCPeerConnection, channel: RTCDataChannel) {
    this.lane = this.env.lane?.open(channel, (node) => {
      if (this.pc === pc) this.audio?.setLane(node)
    }) ?? null
  }

  private teardownPc() {
    window.clearTimeout(this.disconnectTimer)
    window.clearTimeout(this.retryTimer)
    this.lane?.close()
    this.lane = null
    this.audio?.destroy()
    this.audio = null
    dropVoice(this.id)
    const pc = this.pc
    this.pc = null
    this.sender = null
    if (pc) {
      pc.ontrack = pc.ondatachannel = pc.onicecandidate = pc.onconnectionstatechange = null
      pc.close()
    }
  }

  private onConnectionState(pc: RTCPeerConnection) {
    if (this.pc !== pc) return
    const state = pc.connectionState
    this.env.update(this.id, { connectionState: state })
    window.clearTimeout(this.disconnectTimer)

    if (state === 'connected') {
      window.clearTimeout(this.retryTimer)
      this.restarts = 0
      this.lastStatsAt = 0 // know the route at once: the fast lane waits for it
    } else if (state === 'disconnected') {
      this.disconnectTimer = window.setTimeout(() => this.recover(pc), DISCONNECT_GRACE_MS)
    } else if (state === 'failed') {
      this.recover(pc)
    }
  }

  /** The offerer restarts ICE (or rebuilds); the answerer asks the offerer to. */
  private recover(pc: RTCPeerConnection) {
    if (this.closed || this.pc !== pc) return
    if (pc.connectionState === 'connected' || pc.connectionState === 'closed') return

    window.clearTimeout(this.retryTimer)
    // Keep trying even if the browser emits no further state change.
    this.retryTimer = window.setTimeout(() => this.recover(pc), RECOVERY_RETRY_MS)

    if (!this.offerer) {
      this.sendRaw({ restart: true, gen: this.gen })
      return
    }
    if (this.restarts >= MAX_RESTARTS) {
      this.rebuild()
      return
    }
    this.restarts += 1
    this.enqueue(() => this.negotiate(pc, true))
  }

  /**
   * The answerer saw the link die. We may still look connected (it notices first
   * more often than not), so a request restarts ICE regardless of our own state.
   */
  private onRestartRequest(pc: RTCPeerConnection) {
    if (this.closed || this.pc !== pc) return
    // Our previous offer is still waiting for its answer; let it finish.
    if (pc.signalingState === 'have-local-offer' && performance.now() - this.offerSentAt < OFFER_PATIENCE_MS) return
    if (pc.connectionState === 'connected') {
      // Not a failure on our side, so it does not count toward the rebuild limit.
      this.enqueue(() => this.negotiate(pc, true))
    } else {
      this.recover(pc)
    }
  }

  private rebuild() {
    const gen = this.gen + 1
    this.teardownPc()
    this.restarts = 0
    const pc = this.createPc(gen)
    this.enqueue(() => this.negotiate(pc, false))
  }

  // ---- negotiation ------------------------------------------------------

  private async negotiate(pc: RTCPeerConnection, iceRestart: boolean) {
    if (this.pc !== pc || this.closed) return
    if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' })
    if (iceRestart) pc.restartIce()
    this.sdpSent = false
    const offer = await pc.createOffer({ iceRestart })
    if (this.pc !== pc) return
    const sdp = mungeOpusSdp(offer.sdp ?? '')
    await pc.setLocalDescription({ type: 'offer', sdp })
    this.sendSdp({ type: 'offer', sdp })
    void this.tuneSender()
  }

  private async onOffer(desc: RTCSessionDescriptionInit, gen: number) {
    if (gen < this.gen) return
    if (gen > this.gen || !this.pc) {
      this.teardownPc()
      this.createPc(gen)
    }
    const pc = this.pc
    if (!pc) return
    this.sdpSent = false
    await pc.setRemoteDescription(desc)
    await this.flushIce(pc)
    const answer = await pc.createAnswer()
    if (this.pc !== pc) return
    const sdp = mungeOpusSdp(answer.sdp ?? '')
    await pc.setLocalDescription({ type: 'answer', sdp })
    this.sendSdp({ type: 'answer', sdp })
    void this.tuneSender()
  }

  private async onAnswer(desc: RTCSessionDescriptionInit, gen: number) {
    const pc = this.pc
    if (!pc || gen !== this.gen || pc.signalingState !== 'have-local-offer') return
    await pc.setRemoteDescription(desc)
    await this.flushIce(pc)
  }

  private async onCandidate(candidate: RTCIceCandidateInit, gen: number) {
    const pc = this.pc
    if (!pc || gen !== this.gen) return
    if (!pc.remoteDescription) {
      this.pendingIce.push(candidate)
      return
    }
    await pc.addIceCandidate(candidate).catch(() => undefined)
  }

  private async flushIce(pc: RTCPeerConnection) {
    const queued = this.pendingIce
    this.pendingIce = []
    for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => undefined)
  }

  // ---- helpers ----------------------------------------------------------

  /** Candidates are held back until the SDP they belong to has gone out. */
  private sendSdp(sdp: RTCSessionDescriptionInit) {
    if (sdp.type === 'offer') this.offerSentAt = performance.now()
    this.sendRaw({ sdp, gen: this.gen })
    this.sdpSent = true
    const held = this.outbox
    this.outbox = []
    for (const data of held) this.sendRaw(data)
  }

  private sendSignal(data: SignalData) {
    if (this.sdpSent) this.sendRaw(data)
    else this.outbox.push(data)
  }

  private sendRaw(data: SignalData) {
    this.env.send(this.id, data)
  }

  private enqueue(task: () => Promise<void>) {
    this.chain = this.chain.then(task).catch((err: unknown) => {
      console.warn(`[callout] negotiation with ${this.id} failed`, err)
    })
  }

  private async tuneSender() {
    const sender = this.sender
    if (!sender) return
    try {
      const params = sender.getParameters()
      const encoding = params.encodings?.[0]
      if (!encoding) return // not negotiated yet; retried after setLocalDescription
      encoding.priority = 'high'
      encoding.networkPriority = 'high'
      encoding.maxBitrate = 48000
      await sender.setParameters(params)
    } catch {
      // best effort
    }
  }
}
