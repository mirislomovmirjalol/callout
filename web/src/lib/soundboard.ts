// The soundboard: eight short clips. The server only relays the clip's id; each browser plays its own copy
// through the engine's AudioContext, so deafen, the output device and the volume apply here.
import list from '@shared/sounds/sounds.json'
import airhorn from '@shared/sounds/web/airhorn.m4a?url'
import boing from '@shared/sounds/web/boing.m4a?url'
import buzzer from '@shared/sounds/web/buzzer.m4a?url'
import crickets from '@shared/sounds/web/crickets.m4a?url'
import ding from '@shared/sounds/web/ding.m4a?url'
import fanfare from '@shared/sounds/web/fanfare.m4a?url'
import rimshot from '@shared/sounds/web/rimshot.m4a?url'
import sadTrombone from '@shared/sounds/web/sad-trombone.m4a?url'

const URLS: Record<string, string> = {
  airhorn,
  rimshot,
  'sad-trombone': sadTrombone,
  ding,
  buzzer,
  crickets,
  fanfare,
  boing,
}

/** The one list of clips: shared/sounds/sounds.json (ids, names and order), also read by the phone page and the desktop app. */
export const SOUNDS = list.map(({ id, label, color }) => ({ id: id as SoundId, label, color, url: URLS[id] }))

export type SoundId = 'airhorn' | 'rimshot' | 'sad-trombone' | 'ding' | 'buzzer' | 'crickets' | 'fanfare' | 'boing'

export const soundLabel = (id: string) => SOUNDS.find((s) => s.id === id)?.label

const raw = new Map<string, Promise<ArrayBuffer>>()
const decoded = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer>>>()
const playing = new Map<string, AudioBufferSourceNode>()

function fetchClip(id: string): Promise<ArrayBuffer> {
  let hit = raw.get(id)
  if (!hit) {
    const url = SOUNDS.find((s) => s.id === id)?.url
    hit = url ? fetch(url).then((r) => r.arrayBuffer()) : Promise.reject(new Error('unknown sound'))
    hit.catch(() => raw.delete(id))
    raw.set(id, hit)
  }
  return hit
}

/** Fetch the files once the user is in a space, so the first clip plays without a wait. */
export function preloadSounds() {
  for (const { id } of SOUNDS) fetchClip(id).catch(() => undefined)
}

function buffer(ctx: BaseAudioContext, id: string): Promise<AudioBuffer> {
  let perContext = decoded.get(ctx)
  if (!perContext) decoded.set(ctx, (perContext = new Map()))
  let hit = perContext.get(id)
  if (!hit) {
    // decodeAudioData detaches its input, so give it a copy.
    hit = fetchClip(id).then((data) => ctx.decodeAudioData(data.slice(0)))
    perContext.set(id, hit)
  }
  return hit
}

/** Plays a clip. A second copy of the same clip replaces the first instead of stacking on it. */
export async function playClip(ctx: AudioContext, id: string, volume: number): Promise<void> {
  if (volume <= 0) return
  playBuffer(ctx, id, await buffer(ctx, id), volume)
}

/** The path every sound takes (clips, and Replay's own audio): one source, one gain, the context's output. */
export function playBuffer(ctx: AudioContext, id: string, data: AudioBuffer, volume: number): AudioBufferSourceNode {
  if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
  try {
    playing.get(id)?.stop()
  } catch {
    // already ended
  }
  const source = ctx.createBufferSource()
  source.buffer = data
  const gain = ctx.createGain()
  gain.gain.value = volume * volume
  source.connect(gain).connect(ctx.destination)
  source.onended = () => {
    if (playing.get(id) === source) playing.delete(id)
    gain.disconnect()
  }
  playing.set(id, source)
  source.start()
  return source
}

export function stopClips() {
  for (const source of playing.values()) {
    try {
      source.stop()
    } catch {
      // already ended
    }
  }
  playing.clear()
}

// ---- test hook -------------------------------------------------------------------------------------------

export interface SoundEvent {
  from: string
  name: string
  sound: string
  /** False when it was skipped (deafened, or their sounds are muted). */
  played: boolean
}

export const soundLog: SoundEvent[] = []

export function logSound(event: SoundEvent) {
  soundLog.push(event)
  if (soundLog.length > 50) soundLog.shift()
}
