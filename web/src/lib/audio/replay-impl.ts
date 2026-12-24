// Replay's audio side. One worklet (public/worklets/replay.js) is the whole recorder: every remote voice in the channel
// and your own sent voice are connected to its one input, the audio graph sums them, and it stores the sum in a ring.
//
// The taps sit beside the playback path and never inside it: each remote voice is read with a MediaStreamAudioSourceNode
// while the <audio> element in playback.ts keeps playing it natively. Replay's own sound is played through the sounds'
// path, which is not connected to the recorder, so it cannot be recorded.
import type { AudioEngine } from './audio'
import { createFxNode, type FxNode } from './fx-wasm'
import { pushNotice } from '@/lib/app/notices'
import { MIN_TALK_MS, REPLAY_MS, replayStore } from './replay'
import { t } from '@/lib/i18n'
import { getEngine, sendFun, sendSound, sessionStore } from '@/lib/call/session'
import { isLocalMuted, isSoundMuted, settingsStore } from '@/lib/app/settings'
import { logSound, playBuffer } from './soundboard'

interface Tap {
  stream: MediaStream
  source: MediaStreamAudioSourceNode | null
  muted: boolean
}

interface Recorder {
  engine: AudioEngine
  fx: FxNode
  own: MediaStreamAudioSourceNode
  /** Keeps the worklet pulled by the graph (a node with no path to the output may not be run). Silent. */
  pull: GainNode
}

const taps = new Map<string, Tap>()
let rec: Recorder | null = null
let starting: Promise<void> | null = null
let asked = 0
const waiting = new Map<number, (r: { talkMs: number; rate: number; pcm: Float32Array }) => void>()

/** The last replay that was played, for the tests and the debug hook. */
export let lastReplay: { from: string; rate: number; pcm: Float32Array; talkMs: number } | null = null

function connectTap(tap: Tap) {
  if (!rec || tap.source || tap.muted) return
  try {
    tap.source = rec.engine.ctx.createMediaStreamSource(tap.stream)
    tap.source.connect(rec.fx.node)
  } catch {
    tap.source = null // a stream without audio yet; the next track event retries
  }
}

function disconnectTap(tap: Tap) {
  tap.source?.disconnect()
  tap.source = null
}

/** Test switch: `localStorage['callout.replay.off'] = '1'` keeps the recorder off, to compare delay and CPU with it on. */
function switchedOff(): boolean {
  try {
    return localStorage.getItem('callout.replay.off') === '1'
  } catch {
    return false
  }
}

async function start() {
  const engine = getEngine()
  if (!engine || switchedOff()) return
  const fx = await createFxNode(engine.ctx, 'callout-replay', '/worklets/replay.js', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
  })
  if (getEngine() !== engine || taps.size === 0) {
    fx.destroy()
    return
  }
  const pull = engine.ctx.createGain()
  pull.gain.value = 0
  fx.node.connect(pull).connect(engine.ctx.destination)
  const own = engine.ctx.createMediaStreamSource(engine.stream) // what is sent: mute and voice changer included
  own.connect(fx.node)
  rec = { engine, fx, own, pull }
  fx.node.port.onmessage = (event: MessageEvent<{ talk?: number; id?: number; talkMs?: number; rate?: number; pcm?: Float32Array }>) => {
    const d = event.data
    if (typeof d.talk === 'number') {
      replayStore.patch({ talkMs: d.talk, ready: d.talk >= MIN_TALK_MS })
    } else if (typeof d.id === 'number') {
      waiting.get(d.id)?.({ talkMs: d.talkMs ?? 0, rate: d.rate ?? 24000, pcm: d.pcm ?? new Float32Array(0) })
      waiting.delete(d.id)
    }
  }
  fx.node.onprocessorerror = () => stopRecorder()
  for (const tap of taps.values()) connectTap(tap)
  replayStore.patch({ active: true })
}

function stopRecorder() {
  const r = rec
  rec = null
  if (r) {
    for (const tap of taps.values()) disconnectTap(tap)
    r.own.disconnect()
    r.pull.disconnect()
    r.fx.destroy()
  }
  for (const done of waiting.values()) done({ talkMs: 0, rate: 24000, pcm: new Float32Array(0) })
  waiting.clear()
  replayStore.patch({ active: false, ready: false, talkMs: 0 })
}

export function tapVoice(id: string, stream: MediaStream) {
  const old = taps.get(id)
  if (old) {
    if (old.stream === stream) return
    disconnectTap(old)
  }
  const name = sessionStore.get().peers.find((p) => p.id === id)?.name
  const tap: Tap = { stream, source: null, muted: old?.muted ?? (name !== undefined && isLocalMuted(name)) }
  taps.set(id, tap)
  if (rec) connectTap(tap)
  else if (!starting) {
    starting = start()
      .catch((err: unknown) => console.warn('[callout] Replay could not start', err))
      .finally(() => {
        starting = null
      })
  }
}

export function dropVoice(id: string) {
  const tap = taps.get(id)
  if (!tap) return
  disconnectTap(tap)
  taps.delete(id)
  if (taps.size === 0) stopRecorder()
}

export function muteVoice(id: string, muted: boolean) {
  const tap = taps.get(id)
  if (!tap || tap.muted === muted) return
  tap.muted = muted
  if (muted) disconnectTap(tap)
  else connectTap(tap)
}

export function stop() {
  for (const tap of taps.values()) disconnectTap(tap)
  taps.clear()
  stopRecorder()
  lastReplay = null
  replayStore.patch({ playing: false, startedAt: 0, duration: 0 })
}

function ask(message: { take?: number; peek?: boolean }): Promise<{ talkMs: number; rate: number; pcm: Float32Array }> {
  const r = rec
  if (!r) return Promise.resolve({ talkMs: 0, rate: 24000, pcm: new Float32Array(0) })
  const id = ++asked
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      resolve({ talkMs: 0, rate: 24000, pcm: new Float32Array(0) })
    }, 1500)
    waiting.set(id, (reply) => {
      clearTimeout(timer)
      resolve(reply)
    })
    r.fx.node.port.postMessage(message.take !== undefined ? { take: message.take, id } : { peek: id })
  })
}

export async function requestReplay() {
  if (sessionStore.get().phase !== 'room') return
  // The tile's own figure is an estimate; the ring has the last word.
  const have = replayStore.get().ready ? (await ask({ peek: true })).talkMs : 0
  if (have < MIN_TALK_MS) {
    pushNotice('info', 'Nothing to replay yet')
    return
  }
  // And one line in the chat, for everyone, saying who did it.
  if (sendSound('replay')) {
    const secs = Math.max(1, Math.min(8, Math.round(have / 1000)))
    sendFun('replay', t('replayed that {secs} s, for everyone', { secs }), { secs })
  }
}

export async function onReplaySound(from: string, who: { name: string; color?: number }, self: boolean) {
  const engine = getEngine()
  const skipped = sessionStore.get().deafened || isSoundMuted(who.name) || !engine
  let played = false
  if (!skipped && engine) {
    const take = await ask({ take: REPLAY_MS })
    if (take.talkMs >= MIN_TALK_MS && take.pcm.length > 0 && getEngine() === engine) {
      const volume = settingsStore.get().soundVolume
      if (volume > 0) {
        const data = engine.ctx.createBuffer(1, take.pcm.length, take.rate)
        data.copyToChannel(take.pcm as Float32Array<ArrayBuffer>, 0)
        const source = playBuffer(engine.ctx, 'replay', data, volume)
        lastReplay = { from, rate: take.rate, pcm: take.pcm, talkMs: take.talkMs }
        const started = performance.now()
        replayStore.patch({ playing: true, startedAt: started, duration: data.duration * 1000 })
        source.addEventListener('ended', () => {
          // A newer replay may already have taken over.
          if (replayStore.get().startedAt === started) replayStore.patch({ playing: false })
        })
        played = true
      }
    }
  }
  logSound({ from, name: who.name, sound: 'replay', played })
  if (played) pushNotice('sound', `${self ? 'You' : who.name} replayed that`, who.color)
}

/** Energy of the last replay at each frequency (Goertzel), for the end-to-end test. */
export function replayEnergies(freqs: number[]): number[] {
  const r = lastReplay
  if (!r) return freqs.map(() => 0)
  return freqs.map((f) => {
    const w = (2 * Math.PI * f) / r.rate
    const k = 2 * Math.cos(w)
    let s1 = 0
    let s2 = 0
    for (let i = 0; i < r.pcm.length; i++) {
      const s0 = r.pcm[i] + k * s1 - s2
      s2 = s1
      s1 = s0
    }
    return (s1 * s1 + s2 * s2 - k * s1 * s2) / (r.pcm.length * r.pcm.length)
  })
}
