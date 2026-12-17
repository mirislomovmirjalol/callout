import { saveClip, type Clip } from './clips'
import { gameStore } from './game'
import { clipRange, windowRange, fitSize, nextProfile, shouldDrop, trimCount, wantKeyframe, PROFILES, RING_SECONDS, type Piece } from './recorder-core'
import { createStore, useStore } from './store'

/**
 * Keeps the last ~32 s of the screen as encoded video, nothing more. Frames go from the capture track straight into
 * a hardware VideoEncoder (no canvas, no copy), each frame is closed at once, and frames are dropped when the encoder
 * is behind. A clip is muxed to MP4 only when asked for.
 */

interface RecorderState {
  state: 'off' | 'asking' | 'on' | 'error'
  error?: string
  /** Recording with the game's sound (the share included system audio). */
  sound?: boolean
}
export const recorderStore = createStore<RecorderState>({ state: 'off' })
export const useRecorder = <T>(select: (s: RecorderState) => T) => useStore(recorderStore, select)

/* Types the DOM lib may not have yet. */
interface TrackProcessorCtor<T> {
  new (init: { track: MediaStreamTrack; maxBufferSize?: number }): { readable: ReadableStream<T> }
}
const Processor = () => (globalThis as unknown as { MediaStreamTrackProcessor?: TrackProcessorCtor<VideoFrame & AudioData> }).MediaStreamTrackProcessor

interface VPiece extends Piece {
  data: Uint8Array
}
interface APiece {
  ts: number
  dur: number
  data: Uint8Array
}
interface Cfg {
  w: number
  h: number
  meta: EncodedVideoChunkMetadata | null
}

const CODECS = ['avc1.4d0028', 'avc1.4d0020', 'avc1.42001f', 'avc1.640028']

let stream: MediaStream | null = null
let venc: VideoEncoder | null = null
let aenc: AudioEncoder | null = null
let readers: ReadableStreamDefaultReader<unknown>[] = []
let video: VPiece[] = []
let audio: APiece[] = []
let cfgs = new Map<number, Cfg>()
let cfgId = 0
let audioMeta: EncodedAudioChunkMetadata | null = null
let audioInfo = { channels: 2, rate: 48000 }
let lastKey: number | null = null
let curW = 0
let curH = 0
let codec = ''
let running = 0
let profile = 0
let releaseLock: (() => void) | null = null

async function pickCodec(w: number, h: number): Promise<string> {
  const p = PROFILES[profile]
  for (const c of CODECS) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec: c, width: w, height: h, bitrate: p.bitrate, framerate: p.fps, hardwareAcceleration: p.hw, latencyMode: 'realtime' })
      if (r.supported) return c
    } catch {
      // try the next one
    }
  }
  return CODECS[0]
}

function configure(w: number, h: number) {
  const p = PROFILES[profile]
  const size = fitSize(w, h, p.maxW, p.maxH)
  venc?.configure({
    codec,
    width: size.w,
    height: size.h,
    bitrate: p.bitrate,
    framerate: p.fps,
    hardwareAcceleration: p.hw,
    latencyMode: 'realtime',
    bitrateMode: 'constant',
    avc: { format: 'avc' },
  })
  curW = w
  curH = h
  cfgs.set(++cfgId, { w: size.w, h: size.h, meta: null })
  lastKey = null
}

function onVideo(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) {
  const data = new Uint8Array(chunk.byteLength)
  chunk.copyTo(data)
  const cfg = cfgs.get(cfgId)
  if (cfg && meta?.decoderConfig && !cfg.meta) cfg.meta = meta
  video.push({ ts: chunk.timestamp, dur: chunk.duration ?? 33_333, key: chunk.type === 'key', cfg: cfgId, data })
  const cut = trimCount(video, chunk.timestamp)
  if (cut > 0) {
    video = video.slice(cut)
    const first = video[0].ts
    let a = 0
    while (a < audio.length && audio[a].ts < first) a++
    if (a) audio = audio.slice(a)
    const live = new Set(video.map((p) => p.cfg))
    for (const id of [...cfgs.keys()]) if (!live.has(id) && id !== cfgId) cfgs.delete(id)
  }
}

function onAudio(chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) {
  const data = new Uint8Array(chunk.byteLength)
  chunk.copyTo(data)
  if (meta?.decoderConfig && !audioMeta) audioMeta = meta
  audio.push({ ts: chunk.timestamp, dur: chunk.duration ?? 20_000, data })
}

async function pumpVideo(track: MediaStreamTrack, run: number) {
  const reader = new (Processor()!)({ track, maxBufferSize: 2 }).readable.getReader()
  readers.push(reader)
  while (run === running) {
    const { value: frame, done } = await reader.read()
    if (done || !frame) break
    try {
      if (!venc || run !== running) continue
      if (shouldDrop(venc.encodeQueueSize)) continue
      const w = frame.displayWidth
      const h = frame.displayHeight
      if (w !== curW || h !== curH) configure(w, h)
      const keyFrame = wantKeyframe(frame.timestamp, lastKey)
      if (keyFrame) lastKey = frame.timestamp
      venc.encode(frame, { keyFrame })
    } catch {
      // A frame that cannot be encoded is a dropped frame, but a closed or unconfigurable encoder is not: fall back.
      if (run === running && (!venc || venc.state !== 'configured')) fallback(run, 'The encoder could not start.')
    } finally {
      frame.close()
    }
  }
}

async function pumpAudio(track: MediaStreamTrack, run: number) {
  const reader = new (Processor()!)({ track }).readable.getReader()
  readers.push(reader)
  while (run === running) {
    const { value: data, done } = await reader.read()
    if (done || !data) break
    try {
      if (run !== running) continue
      if (!aenc) {
        audioInfo = { channels: Math.min(2, data.numberOfChannels), rate: data.sampleRate }
        aenc = new AudioEncoder({ output: onAudio, error: () => undefined })
        aenc.configure({ codec: 'opus', sampleRate: data.sampleRate, numberOfChannels: audioInfo.channels, bitrate: 96_000 })
      }
      if (aenc.state === 'configured' && aenc.encodeQueueSize < 8) aenc.encode(data)
    } catch {
      // drop this audio block
    } finally {
      data.close()
    }
  }
}

function teardown() {
  running++
  releaseLock?.()
  releaseLock = null
  for (const r of readers) r.cancel().catch(() => undefined)
  readers = []
  stream?.getTracks().forEach((t) => {
    t.onended = null
    t.stop()
  })
  stream = null
  for (const e of [venc, aenc]) if (e && e.state !== 'closed') try { e.close() } catch { /* already closed */ }
  venc = aenc = null
  profile = 0
  video = []
  audio = []
  cfgs = new Map()
  audioMeta = null
  lastKey = null
  curW = curH = 0
}

export function stopRecording() {
  teardown()
  recorderStore.set({ state: 'off' })
}

function makeEncoder(run: number) {
  // An old encoder's late error must not trigger a second fallback.
  const enc: VideoEncoder = new VideoEncoder({ output: onVideo, error: (e) => run === running && venc === enc && fallback(run, e.message || 'The encoder stopped.') })
  venc = enc
  curW = curH = 0
  lastKey = null
}

/** The encoder broke: once, try software at 720p30 with a lower bitrate; after that show the error. */
function fallback(run: number, message: string) {
  if (run !== running) return
  const next = nextProfile(profile)
  if (next < 0) return fail(message)
  profile = next
  try {
    if (venc && venc.state !== 'closed') venc.close()
  } catch {
    // already closed
  }
  codec = CODECS[0]
  void pickCodec(1280, 720).then((c) => {
    if (run !== running) return
    codec = c
    try {
      makeEncoder(run)
    } catch {
      fail(message)
    }
  })
  venc = null
}

function fail(message: string) {
  teardown()
  recorderStore.set({ state: 'error', error: message })
}

/** Asks which screen to share, then starts keeping the last 32 s. */
export async function startRecording(): Promise<void> {
  if (recorderStore.get().state === 'on' || recorderStore.get().state === 'asking') return
  if (typeof VideoEncoder === 'undefined' || !Processor() || !navigator.mediaDevices?.getDisplayMedia) {
    recorderStore.set({ state: 'error', error: 'This browser cannot record the screen. Use Chrome or Edge.' })
    return
  }
  recorderStore.set({ state: 'asking' })
  let s: MediaStream
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, width: 1280, height: 720 },
      audio: true,
      // Chrome: offer "Share system audio" (on by default) so the game's sound is in the clips. Only Entire screen has it on Windows.
      systemAudio: 'include',
      preferCurrentTab: false,
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    } as DisplayMediaStreamOptions)
  } catch (e) {
    const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')
    recorderStore.set(denied ? { state: 'off' } : { state: 'error', error: 'Could not start the screen share.' })
    return
  }
  const track = s.getVideoTracks()[0]
  if (!track) {
    s.getTracks().forEach((t) => t.stop())
    recorderStore.set({ state: 'error', error: 'No video in the share.' })
    return
  }
  const run = ++running
  stream = s
  const st = track.getSettings()
  codec = await pickCodec(st.width ?? 1280, st.height ?? 720)
  if (run !== running) return
  try {
    makeEncoder(run)
  } catch {
    fail('The encoder could not start.')
    return
  }
  // The user stopped sharing from the browser bar.
  track.onended = () => run === running && stopRecording()
  recorderStore.set({ state: 'on', sound: s.getAudioTracks().length > 0 })
  // A held lock keeps Chrome from freezing this tab while it is hidden behind the game.
  void navigator.locks?.request('callout-recording', () => new Promise<void>((r) => (releaseLock = r))).catch(() => undefined)
  void pumpVideo(track, run)
  const a = s.getAudioTracks()[0]
  if (a) void pumpAudio(a, run)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** What to mux: the clip's pieces, taken now (the encoded bytes are shared, not copied). */
function snapshot(seconds: number, window?: { endAgoMs: number; ms: number }) {
  const range = window ? windowRange(video, window.endAgoMs, window.ms) : clipRange(video, seconds)
  if (!range) return null
  const v = video.slice(range.start, range.end)
  const cfg = cfgs.get(v[0].cfg)
  if (!cfg?.meta) return null
  const t0 = v[0].ts
  const end = v[v.length - 1].ts + v[v.length - 1].dur
  const a = audioMeta ? audio.filter((p) => p.ts >= t0 && p.ts < end) : []
  return { v, a, cfg, t0, ms: Math.round((end - t0) / 1000), audioMeta, audioInfo }
}

/** Waits `afterSeconds`, then cuts the last `seconds` (from the keyframe before them) into an MP4. Null when not recording. */
export async function cut(seconds: number, afterSeconds = 0): Promise<{ blob: Blob; ms: number } | null> {
  if (recorderStore.get().state !== 'on') return null
  if (afterSeconds > 0) await sleep(afterSeconds * 1000)
  return mux(snapshot(seconds))
}

/** Cuts a past window from the ring: it ended `endAgoMs` ago and was `ms` long. Null when not recording or already gone. */
export async function cutWindow(endAgoMs: number, ms: number): Promise<{ blob: Blob; ms: number } | null> {
  if (recorderStore.get().state !== 'on') return null
  return mux(snapshot(0, { endAgoMs, ms }))
}

async function mux(snap: ReturnType<typeof snapshot>): Promise<{ blob: Blob; ms: number } | null> {
  if (!snap) return null
  const { ArrayBufferTarget, Muxer } = await import('mp4-muxer')
  const target = new ArrayBufferTarget()
  const withAudio = snap.a.length > 0 && snap.audioMeta
  const muxer = new Muxer({
    target,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
    video: { codec: 'avc', width: snap.cfg.w, height: snap.cfg.h, frameRate: 30 },
    audio: withAudio ? { codec: 'opus', numberOfChannels: snap.audioInfo.channels, sampleRate: snap.audioInfo.rate } : undefined,
  })
  snap.v.forEach((p, i) => muxer.addVideoChunkRaw(p.data, p.key ? 'key' : 'delta', p.ts - snap.t0, p.dur, i === 0 ? snap.cfg.meta! : undefined))
  if (withAudio) snap.a.forEach((p, i) => muxer.addAudioChunkRaw(p.data, 'key', p.ts - snap.t0, p.dur, i === 0 ? snap.audioMeta! : undefined))
  muxer.finalize()
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), ms: snap.ms }
}

/** The MP4 of the last `seconds`, after waiting `afterSeconds` more. Null when not recording or nothing is kept yet. */
export async function clip(seconds: number, afterSeconds = 0): Promise<Blob | null> {
  return (await cut(seconds, afterSeconds))?.blob ?? null
}

/** Cuts the last 30 s, saves it as a manual clip, and returns it. */
export async function clipNow(): Promise<Clip | null> {
  const c = await cut(Math.min(30, RING_SECONDS))
  if (!c) return null
  const g = gameStore.get()
  const round = g.live?.round ?? 0
  return saveClip({ kind: 'manual', blob: c.blob, at: Date.now(), map: g.map, round, title: round ? `Clip, round ${round}` : 'Clip', ms: c.ms })
}
