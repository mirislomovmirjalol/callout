// Voice assistant: the part that talks. Off by default. Hears about events from the session, hands them to the
// pure planner (assistant-core.ts) and plays one notice at a time: a recorded clip when there is one, else the
// browser's speech voice, else a soft tone. It plays on its own volume and never touches the voices' levels.
import { Batcher, planSpeech, STALE_MS, SWITCH_OF, type Announcement, type AssistantEvent, type Lang, type VoiceInfo } from './assistant-core'
import { featureStore } from './features-settings'
import { sessionStore } from '@/lib/call/session-state'
import { settingsStore } from '@/lib/app/settings'
import { cueContext, playCue, type CueKind } from './sounds'

// shared/sounds/voice/<lang>/<event>.wav, when somebody recorded them (see shared/sounds/voice/README.md).
const CLIP_URLS = import.meta.glob('../../../../shared/sounds/voice/*/*.wav', { query: '?url', import: 'default', eager: true }) as Record<string, string>
const clipUrl = new Map<string, string>()
for (const [path, url] of Object.entries(CLIP_URLS)) {
  const m = /voice\/([a-z]{2})\/([a-z]+)\.wav$/.exec(path)
  if (m) clipUrl.set(`${m[1]}/${m[2]}`, url)
}
const clipBuffer = new Map<string, Promise<AudioBuffer | null>>()

const EARCON: Record<AssistantEvent, CueKind> = {
  joined: 'join',
  left: 'leave',
  muted: 'mute',
  unmuted: 'unmute',
  deafened: 'deafen',
  undeafened: 'undeafen',
  moved: 'move',
  lost: 'disconnect',
  back: 'join',
  chat: 'chat',
}

const batcher = new Batcher()
let busy = false
let timer: number | undefined
let current: { stop: () => void } | null = null
const nativeVoices = new Map<string, SpeechSynthesisVoice>()

function speechOf(): SpeechSynthesis | null {
  return typeof speechSynthesis === 'undefined' ? null : speechSynthesis
}

function listVoices(): VoiceInfo[] {
  const synth = speechOf()
  if (!synth) return []
  const out: VoiceInfo[] = []
  for (const v of synth.getVoices()) {
    nativeVoices.set(v.voiceURI || v.name, v)
    out.push({ name: v.name, lang: v.lang, uri: v.voiceURI || v.name })
  }
  return out
}

const now = () => performance.now()

/** Something happened that the assistant may say. Cheap when it is off. */
export function announce(kind: AssistantEvent, name?: string) {
  const f = featureStore.get()
  if (!f.assistant || !f.assistantEvents[SWITCH_OF[kind]]) return
  if (sessionStore.get().phase !== 'room') return
  batcher.add({ kind, name, at: now() })
  schedule()
}

function schedule() {
  window.clearTimeout(timer)
  if (busy) return
  const at = batcher.readyAt()
  if (at === null) return
  timer = window.setTimeout(pump, Math.max(0, at - now()))
}

function pump() {
  if (busy) return
  const first = batcher.oldest(now()) ?? now()
  const batch = batcher.take(now(), busy)
  if (!batch) return schedule()
  busy = true
  void (async () => {
    for (const item of batch) {
      // A notice that waited behind another one for too long is no longer news.
      if (now() - first > STALE_MS) continue
      if (!featureStore.get().assistant) break
      await say(item)
    }
    busy = false
    schedule()
  })()
}

/** The phrase said aloud, then the next one. Never rejects. */
async function say(a: Announcement): Promise<void> {
  const f = featureStore.get()
  const pref = f.assistantLang
  try {
    const voices = listVoices()
    const plan = planSpeech(a, pref, voices)
    const wantedName = a.names.length > 0
    // A name is only said by a voice that can read it.
    if (plan.named && plan.text) return await speak(plan.text, plan.voice, plan.lang, f.assistantVolume)
    if (wantedName) await earcon(a.kind, f.assistantVolume)
    const clip = await loadClip(a.kind, pref)
    if (clip) return await playClip(clip, f.assistantVolume)
    if (plan.text) return await speak(plan.text, plan.voice, plan.lang, f.assistantVolume)
    if (!wantedName) await earcon(a.kind, f.assistantVolume, true)
  } catch {
    // an announcement must never break the call
  }
}

/** The soft tone. The session already plays its own cue for most events, so the tone steps aside while those are on. */
async function earcon(kind: AssistantEvent, volume: number, force = false) {
  if (settingsStore.get().cues && !force) return
  playCue(EARCON[kind], volume * 0.8)
  await sleep(260)
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))

function speak(text: string, voice: VoiceInfo | null, lang: string, volume: number): Promise<void> {
  const synth = speechOf()
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return Promise.resolve()
  return new Promise<void>((resolve) => {
    const u = new SpeechSynthesisUtterance(text)
    if (voice) {
      const native = nativeVoices.get(voice.uri ?? voice.name)
      if (native) u.voice = native
    }
    u.lang = lang || u.lang
    // Quiet: well below speech, on top of the engine's own cue level.
    u.volume = Math.min(1, Math.max(0, volume))
    u.rate = 1.05
    let done = false
    const finish = () => {
      if (done) return
      done = true
      window.clearTimeout(guard)
      if (current === handle) current = null
      resolve()
    }
    const handle = {
      stop: () => {
        synth.cancel()
        finish()
      },
    }
    // Some engines never report the end.
    const guard = window.setTimeout(handle.stop, 2500 + text.length * 140)
    u.onend = finish
    u.onerror = finish
    current = handle
    synth.speak(u)
  })
}

function loadClip(kind: AssistantEvent, pref: Lang): Promise<AudioBuffer | null> {
  const ctx = cueContext()
  if (!ctx) return Promise.resolve(null)
  const order: Lang[] = [pref, ...(['uz', 'ru', 'en'] as const).filter((l) => l !== pref)]
  for (const lang of order) {
    const key = `${lang}/${kind}`
    const url = clipUrl.get(key)
    if (!url) continue
    let p = clipBuffer.get(key)
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('clip'))))
        .then((b) => ctx.decodeAudioData(b))
        .catch(() => null)
      clipBuffer.set(key, p)
    }
    return p
  }
  return Promise.resolve(null)
}

function playClip(buffer: AudioBuffer, volume: number): Promise<void> {
  const ctx = cueContext()
  if (!ctx) return Promise.resolve()
  if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
  return new Promise<void>((resolve) => {
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = Math.min(1, Math.max(0, volume)) * 0.8
    src.connect(gain)
    gain.connect(ctx.destination)
    const end = () => {
      window.clearTimeout(guard)
      src.disconnect()
      gain.disconnect()
      resolve()
    }
    const guard = window.setTimeout(end, buffer.duration * 1000 + 600)
    src.onended = end
    src.start()
  })
}

/** What the assistant would use right now, for the Settings page. */
export function assistantVoiceName(): string | null {
  const plan = planSpeech({ kind: 'muted', names: [], count: 0 }, featureStore.get().assistantLang, listVoices())
  return plan.voice ? `${plan.voice.name} (${plan.voice.lang})` : null
}

/** The Settings "Hear it" button: one sample through the same path, even while the assistant is off. */
export function previewAssistant() {
  if (busy) return
  busy = true
  void say({ kind: 'joined', names: ['Ali'], count: 0 }).then(() => say({ kind: 'muted', names: [], count: 0 })).finally(() => {
    busy = false
    schedule()
  })
}

function stopAll() {
  batcher.clear()
  window.clearTimeout(timer)
  current?.stop()
}

// ---- what the session tells us without being asked ----------------------------------------------------

let last = sessionStore.get()
sessionStore.subscribe(() => {
  const s = sessionStore.get()
  const prev = last
  last = s
  if (s.phase !== 'room') {
    if (prev.phase === 'room') stopAll()
    return
  }
  if (prev.phase !== 'room') return
  // Deafening silences the mic too, and un-deafening can switch mute off with it: one notice, the deafen one.
  if (s.deafened !== prev.deafened) announce(s.deafened ? 'deafened' : 'undeafened')
  else if (s.muted !== prev.muted) announce(s.muted ? 'muted' : 'unmuted')
  if (s.socket !== prev.socket) {
    if (prev.socket === 'open' && s.socket === 'reconnecting') announce('lost')
    else if (prev.socket === 'reconnecting' && s.socket === 'open') announce('back')
  }
})

featureStore.subscribe(() => {
  if (!featureStore.get().assistant) stopAll()
})
