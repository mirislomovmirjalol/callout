// The phone's low-res live video (no browser APIs besides typed arrays), shared by the PC (recorder.ts, deck-rtc.ts)
// and the deck (deck/death-buffer.ts). The PC encodes a second, small H.264 stream next to the full-quality one;
// it streams to each phone over a direct WebRTC DataChannel (a BroadcastChannel for a deck tab of the same browser),
// so on a death the phone cuts the clip from its own ring with nothing left to transfer.

/** The small stream: about 75 KB/s. Baseline profile first, which every iPhone plays. */
export const LOW = { maxW: 480, maxH: 270, fps: 15, bitrate: 600_000 } as const
export const LOW_CODECS = ['avc1.42001f', 'avc1.42001e', 'avc1.4d001f', 'avc1.4d0028']
/** The PC keeps this much of the small stream (the fallback clip is ~7.3 s). */
export const LOW_RING_SECONDS = 12
/** The phone keeps this much. */
export const PHONE_RING_SECONDS = 10
/** Fallback clip pushed through the relay: the last 7 s and 0.3 s after the death. */
export const LOW_CLIP = { seconds: 7, after: 0.3 } as const
/** The phone's own clip: the last 8 s and 0.5 s after it heard of the death. */
export const PHONE_CLIP = { seconds: 8, afterMs: 500 } as const
/** A deck tab of this browser gets the stream on this BroadcastChannel. */
export const LIVE_CHANNEL = 'callout-deck-video'
/** The deck says "I am watching" this often; the PC stops after WANT_TTL_MS without it. */
export const WANT_EVERY_MS = 2000
export const WANT_TTL_MS = 5000
/** Above this much waiting in the DataChannel, drop frames until the next keyframe. */
export const MAX_DC_BUFFER = 256 * 1024
/** Bigger chunks are dropped (SCTP message size on old Safari); a 270p keyframe is far below. */
export const MAX_CHUNK_BYTES = 60_000

export interface LiveCfg {
  codec: string
  w: number
  h: number
  /** avcC, base64 on the wire. */
  desc?: Uint8Array
}
export interface LiveChunk {
  seq: number
  /** Microseconds. */
  ts: number
  dur: number
  key: boolean
  data: Uint8Array
}

const HEAD = 24

/** [u8 1][u8 key][u16 0][u32 seq][f64 ts][u32 dur][u32 0] then the H.264 bytes. */
export function packChunk(c: LiveChunk): ArrayBuffer {
  const buf = new ArrayBuffer(HEAD + c.data.byteLength)
  const v = new DataView(buf)
  v.setUint8(0, 1)
  v.setUint8(1, c.key ? 1 : 0)
  v.setUint32(4, c.seq >>> 0)
  v.setFloat64(8, c.ts)
  v.setUint32(16, Math.max(0, Math.round(c.dur)) >>> 0)
  new Uint8Array(buf, HEAD).set(c.data)
  return buf
}

export function unpackChunk(buf: ArrayBuffer): LiveChunk | null {
  if (buf.byteLength <= HEAD) return null
  const v = new DataView(buf)
  if (v.getUint8(0) !== 1) return null
  return { key: v.getUint8(1) === 1, seq: v.getUint32(4), ts: v.getFloat64(8), dur: v.getUint32(16), data: new Uint8Array(buf, HEAD) }
}

function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
function unb64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const packCfg = (c: LiveCfg) => JSON.stringify({ t: 'cfg', codec: c.codec, w: c.w, h: c.h, ...(c.desc ? { desc: b64(c.desc) } : {}) })

export function unpackCfg(m: Record<string, unknown>): LiveCfg | null {
  if (typeof m.codec !== 'string' || typeof m.w !== 'number' || typeof m.h !== 'number') return null
  try {
    return { codec: m.codec, w: m.w, h: m.h, ...(typeof m.desc === 'string' ? { desc: unb64(m.desc) } : {}) }
  } catch {
    return null
  }
}

/** Should the next frame go to the small encoder? About LOW.fps out of any capture rate (30 or 60 fps capture gives 15). */
export const lowFrameDue = (tsUs: number, lastUs: number | null) => lastUs === null || tsUs - lastUs >= 1_000_000 / LOW.fps - 8_000
