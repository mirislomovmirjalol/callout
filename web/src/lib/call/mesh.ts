import { PeerLink, type LinkEnv, type PeerRuntime } from './peer'
import type { Lane } from './lane'
import type { SignalData } from './protocol'

export type { PeerRuntime } from './peer'

export interface MeshOptions {
  ctx: AudioContext
  stream: MediaStream
  track: MediaStreamTrack
  /** The fast lane for friends on my local network, or null when it is off. */
  lane: Lane | null
  send(to: string, data: SignalData): void
  update(id: string, patch: Partial<PeerRuntime>): void
  gain(id: string): number
  boosted(id: string): boolean
  pan(id: string): number | null
}

// Fast enough that priority ducking reacts within ~100 ms; stats still refresh every 2 s.
const POLL_INTERVAL_MS = 100

/** Full P2P mesh: one PeerLink per remote peer. */
export class Mesh {
  private readonly links = new Map<string, PeerLink>()
  private readonly env: LinkEnv
  private iceServers: RTCIceServer[] = []
  private timer: number | undefined

  constructor(options: MeshOptions) {
    this.env = {
      ctx: options.ctx,
      stream: options.stream,
      track: options.track,
      lane: options.lane,
      iceServers: () => this.iceServers,
      send: options.send,
      update: options.update,
      gain: options.gain,
      boosted: options.boosted,
      pan: options.pan,
    }
    // UI-only polling; throttling of this timer in a background tab is harmless.
    this.timer = window.setInterval(() => {
      const now = performance.now()
      this.links.forEach((link) => link.poll(now))
    }, POLL_INTERVAL_MS)
  }

  setIceServers(servers: RTCIceServer[]) {
    this.iceServers = servers
  }

  /** We just entered the channel (join or move): offer to a peer that was already in it. */
  connectTo(id: string) {
    this.remove(id)
    const link = new PeerLink(id, true, this.env)
    this.links.set(id, link)
    link.start()
  }

  handleSignal(from: string, data: SignalData) {
    let link = this.links.get(from)
    if (!link) {
      // Peers who were here first create their connection lazily when the newcomer's offer arrives.
      if (!('sdp' in data) || data.sdp.type !== 'offer') return
      link = new PeerLink(from, false, this.env)
      this.links.set(from, link)
    }
    link.handleSignal(data)
  }

  setGain(id: string, gain: number, boost: boolean, fadeMs?: number, pan: number | null = null) {
    this.links.get(id)?.setGain(gain, boost, fadeMs, pan)
  }

  setOutputDevice(deviceId: string) {
    this.links.forEach((link) => link.setOutputDevice(deviceId))
  }

  /** One peer's received voice, null before it arrives. */
  streamOf(id: string): MediaStream | null {
    return this.links.get(id)?.stream() ?? null
  }

  /** Where each connected voice sits right now (-1..1), null when it plays untouched. */
  placements(): Record<string, number | null> {
    const out: Record<string, number | null> = {}
    this.links.forEach((link, id) => (out[id] = link.placement()))
    return out
  }

  /** Linear 0..1 level of every connected voice, by peer id. */
  levels(): Record<string, number> {
    const out: Record<string, number> = {}
    this.links.forEach((link, id) => (out[id] = link.voiceLevel()))
    return out
  }

  remove(id: string) {
    this.links.get(id)?.close()
    this.links.delete(id)
  }

  closeAll() {
    this.links.forEach((link) => link.close())
    this.links.clear()
  }

  destroy() {
    window.clearInterval(this.timer)
    this.closeAll()
  }
}
