/**
 * The fast lane: inside one local network a voice also travels as plain sound over a data channel of the same peer
 * connection, in 5 ms packets, past Opus and Chrome's own receive buffer (20-37 ms). The normal path keeps running
 * underneath, so it can take over at any moment. lane-core.ts decides which one is heard.
 *
 *   sent voice -> lane.js (send) -> lane-worker.js -> data channel -> lane-worker.js -> lane.js (receive) -> playback.ts
 */
import { settingsStore } from '@/lib/app/settings'
import { addModuleOnce } from '@/lib/audio/audio'
import { LANE_FRAME_MS, LaneJudge, type LaneReport } from './lane-core'

export { LANE_FRAME_MS }

export const LANE_LABEL = 'callout-lane-1'

/** Chrome and Edge only: on an iPhone the lane is untested, and its Wi-Fi gains the least. */
const supported = () => 'userAgentData' in navigator && typeof RTCDataChannel !== 'undefined'

type FromWorklet = Partial<LaneReport> & { playing?: boolean; stalled?: boolean }

/** My sending side: one per call. */
export class Lane {
  readonly ctx: AudioContext
  readonly ready: Promise<void>
  private readonly worker: Worker
  private readonly from: AudioNode
  private readonly mic = new MessageChannel()
  private node: AudioWorkletNode | null = null
  private readonly silent: GainNode
  private closed = false
  private nextId = 1

  constructor(ctx: AudioContext, from: AudioNode) {
    this.ctx = ctx
    this.from = from
    this.worker = new Worker('/worklets/lane-worker.js')
    this.worker.postMessage({ t: 'mic', port: this.mic.port2 }, [this.mic.port2])
    // A worklet with no way to the speakers may not be run: this one is silent.
    this.silent = ctx.createGain()
    this.silent.gain.value = 0
    this.silent.connect(ctx.destination)
    this.ready = addModuleOnce(ctx, '/worklets/lane.js').then(() => {
      if (this.closed) return
      const node = new AudioWorkletNode(ctx, 'callout-lane-send', { channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1] })
      node.port.postMessage({ port: this.mic.port1 }, [this.mic.port1])
      from.connect(node).connect(this.silent)
      this.node = node
    })
    this.ready.catch(() => undefined)
  }

  /** Hands a fresh channel to the worker (a channel can only move right after it was made). Null when it cannot move. */
  open(channel: RTCDataChannel, onPlay: (node: AudioNode | null) => void): LaneLink | null {
    const id = this.nextId++
    const pipe = new MessageChannel()
    try {
      this.worker.postMessage({ t: 'add', id, channel, port: pipe.port1 }, [channel as unknown as Transferable, pipe.port1])
    } catch {
      channel.close()
      return null
    }
    return new LaneLink(this, pipe.port2, this.silent, onPlay, (message) => this.worker.postMessage({ ...message, id }))
  }

  close() {
    this.closed = true
    if (this.node) {
      this.node.port.postMessage({ stop: true })
      this.from.disconnect(this.node)
      this.node.disconnect()
    }
    this.silent.disconnect()
    this.worker.terminate()
  }
}

/** One friend's side of the lane. */
export class LaneLink {
  private readonly judge = new LaneJudge()
  private readonly onPlay: (node: AudioNode | null) => void
  private readonly tell: (message: { t: 'send'; on: boolean } | { t: 'remove' }) => void
  private readonly ctx: AudioContext
  private node: AudioWorkletNode | null = null
  private sending = false
  private closed = false
  private playing = false
  private depthMs: number | null = null
  /** The normal path's delay on this PC, ms (stats.ts). */
  normalMs: number | null = null

  constructor(lane: Lane, port: MessagePort, silent: AudioNode, onPlay: (node: AudioNode | null) => void, tell: LaneLink['tell']) {
    this.onPlay = onPlay
    this.tell = tell
    this.ctx = lane.ctx
    lane.ready
      .then(() => {
        if (this.closed) return
        const node = new AudioWorkletNode(lane.ctx, 'callout-lane-recv', { numberOfInputs: 0, outputChannelCount: [1] })
        node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => this.heard(data)
        node.onprocessorerror = () => this.close()
        node.port.postMessage({ port }, [port])
        node.connect(silent)
        this.node = node
      })
      .catch(() => this.close())
  }

  /** Send my voice this way: only inside one local network, as plain sound is about 0.8 Mbit/s for each friend. */
  setLocal(on: boolean) {
    if (this.closed || on === this.sending) return
    this.sending = on
    this.tell({ t: 'send', on })
  }

  /** Sound waiting on this path in ms while it is the one being heard, else null. */
  bufferMs(): number | null {
    return this.playing ? this.depthMs : null
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.stopPlaying()
    this.tell({ t: 'remove' })
    this.node?.port.postMessage({ stop: true })
    this.node?.disconnect()
    this.node = null
  }

  private stopPlaying() {
    this.node?.port.postMessage({ play: false })
    if (!this.playing) return
    this.playing = false
    this.onPlay(null)
  }

  private heard(data: FromWorklet) {
    if (this.closed) return
    if (data.playing && this.judge.using) {
      this.playing = true
      this.onPlay(this.node)
    } else if (data.stalled) {
      this.judge.fail(performance.now())
      this.stopPlaying()
    } else if (typeof data.depthMs === 'number') {
      this.depthMs = Math.round(data.depthMs * 10) / 10
      const out = (this.ctx.baseLatency + this.ctx.outputLatency) * 1000
      const verdict = this.judge.report(data as LaneReport, data.depthMs + LANE_FRAME_MS + out, this.normalMs, performance.now())
      if (verdict) this.node?.port.postMessage({ play: true })
      else if (verdict === false) this.stopPlaying()
    }
  }
}

/** Null when this browser or the setting says no: calls then work as they always did. */
export function createLane(ctx: AudioContext, from: AudioNode): Lane | null {
  if (!settingsStore.get().fastLane || !supported() || ctx.sampleRate !== 48000) return null
  try {
    return new Lane(ctx, from)
  } catch {
    return null
  }
}
