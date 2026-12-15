/**
 * Runs between the network and the browser's jitter buffer, one per remote person.
 *
 * The browser's buffer tolerates anything from about 20 to 40 ms before it speeds playback up, so a call that
 * starts with a burst of packets stays 20 ms late for good. On a {trim} message we drop one SILENT packet and
 * pull every later timestamp back by its length: the buffer plays on without a gap and is one packet shorter.
 */
interface EncodedFrame {
  data: ArrayBuffer
  getMetadata(): { rtpTimestamp?: number }
  setMetadata?(metadata: object): void
}
interface Transformer {
  readable: ReadableStream<EncodedFrame>
  writable: WritableStream<EncodedFrame>
  options: { port: MessagePort }
}

/** Opus spends a handful of bytes on silence; speech at 40 kbit/s takes about 50 per 10 ms. */
const SILENT_BYTES = 12

const scope = self as unknown as { onrtctransform: (event: { transformer: Transformer }) => void }

scope.onrtctransform = ({ transformer }) => {
  const { port } = transformer.options
  let wanted = 0
  let shift = 0
  let last: number | null = null
  let broken = false
  port.onmessage = (event: MessageEvent<{ trim: number }>) => {
    wanted = broken ? 0 : event.data.trim
  }
  void transformer.readable
    .pipeThrough(
      new TransformStream<EncodedFrame, EncodedFrame>({
        transform(frame, controller) {
          const meta = frame.getMetadata()
          const at = meta.rtpTimestamp
          if (at === undefined || broken) return controller.enqueue(frame)
          const length = last === null ? 0 : (at - last) >>> 0
          last = at
          // 2.5 to 60 ms: anything else is a gap or a reordered packet, not a frame length.
          if (wanted > 0 && frame.data.byteLength <= SILENT_BYTES && length >= 120 && length <= 2880) {
            wanted -= 1
            shift = (shift + length) >>> 0
            port.postMessage({ trimmed: length / 48 })
            return
          }
          if (shift !== 0) {
            try {
              frame.setMetadata!({ ...meta, rtpTimestamp: (at - shift) >>> 0 })
            } catch (err) {
              // This browser does not let us move timestamps: the dropped packet becomes a 10 ms gap, once.
              broken = true
              port.postMessage({ error: String(err) })
            }
          }
          controller.enqueue(frame)
        },
      }),
    )
    .pipeTo(transformer.writable)
    .catch(() => undefined)
}
