import type { LinkStats } from './stats'

/** Buffers at or under this are already as short as the browser keeps them (two 10 ms packets). */
const GOOD_BUFFER_MS = 24
const MAX_JITTER_MS = 6
/** Stop after this many trims without a shorter buffer: the network needs the room. */
const MAX_TRIES = 6

type ScriptTransform = new (worker: Worker, options: unknown, transfer: Transferable[]) => RTCRtpReceiver['transform']

let worker: Worker | null = null

/** True when the browser lets us move RTP timestamps (Chrome and Edge). Others keep their normal buffer. */
function supported(): boolean {
  const g = globalThis as unknown as { RTCRtpScriptTransform?: unknown; RTCEncodedAudioFrame?: { prototype: object } }
  return 'RTCRtpScriptTransform' in g && !!g.RTCEncodedAudioFrame && 'setMetadata' in g.RTCEncodedAudioFrame.prototype
}

/** Keeps one person's receive buffer short. See trim.worker.ts for how. */
export class BufferTrimmer {
  private readonly port: MessagePort | null = null
  private tries = 0
  private lost = 0
  private calm = 0
  /** Milliseconds removed so far. */
  trimmedMs = 0

  constructor(receiver: RTCRtpReceiver) {
    if (!supported()) return
    try {
      worker ??= new Worker(new URL('./trim.worker.ts', import.meta.url), { type: 'module' })
      const { port1, port2 } = new MessageChannel()
      const Transform = (globalThis as unknown as { RTCRtpScriptTransform: ScriptTransform }).RTCRtpScriptTransform
      receiver.transform = new Transform(worker, { port: port2 }, [port2])
      port1.onmessage = (event: MessageEvent<{ trimmed?: number; error?: string }>) => {
        if (event.data.trimmed) this.trimmedMs += event.data.trimmed
        if (event.data.error) this.tries = MAX_TRIES
      }
      this.port = port1
    } catch {
      // Unsupported in some way we did not foresee: the call works the same, just without trimming.
    }
  }

  /** Feed it every stats sample (about every 2 s). */
  update(stats: LinkStats) {
    if (!this.port || stats.jitterBufferMs === null) return
    const newLoss = stats.packetsLost > this.lost
    this.lost = stats.packetsLost
    if (newLoss || (stats.jitter ?? 0) > MAX_JITTER_MS) {
      this.calm = 0
      this.port.postMessage({ trim: 0 })
      return
    }
    if (stats.jitterBufferMs <= GOOD_BUFFER_MS) {
      this.tries = 0
      return
    }
    // Two calm samples in a row before touching anything.
    if (++this.calm < 2 || this.tries >= MAX_TRIES) return
    this.tries += 1
    this.port.postMessage({ trim: 1 })
  }

  close() {
    this.port?.close()
  }
}
