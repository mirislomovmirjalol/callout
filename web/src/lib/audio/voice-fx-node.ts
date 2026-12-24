// The voice changer's audio side: one worklet that sits between the soft clipper and the output track only while a
// voice other than Normal is chosen. With Normal it is not in the graph at all, so the chain is the one the app always had.
//
//   ... -> makeup gain -> soft clipper -> [voice changer] -> MediaStreamAudioDestinationNode -> peers
//
// The speaking light, auto mic level, the gate and the mic doctor all read before this point, so they judge the
// natural voice. Mic changes, noise filter changes and reconnects rebuild only the part in front of the clipper.
import type { AudioEngine } from './audio'
import { createFxNode, type FxNode } from './fx-wasm'
import { pushNotice } from '@/lib/app/notices'
import { getEngine } from '@/lib/call/session'
import { VOICE_FX, voiceFxStore, type VoiceFxId } from './voice-fx'

interface Slot {
  fx: FxNode | null
  /** Is the node between the clipper and the destination right now? */
  inGraph: boolean
  /** Which voice the worklet was last told to play. */
  told: number
  failed: boolean
  queue: Promise<void>
}

const slots = new WeakMap<AudioEngine, Slot>()
const SETTLE_MS = 120

function slotOf(engine: AudioEngine): Slot {
  let slot = slots.get(engine)
  if (!slot) slots.set(engine, (slot = { fx: null, inGraph: false, told: 0, failed: false, queue: Promise.resolve() }))
  return slot
}

/** Called by the leave path: the engine is closed with its context, which drops the node. Nothing else to undo. */
export function forget() {}

function insert(engine: AudioEngine, slot: Slot) {
  if (!slot.fx || slot.inGraph) return
  const { from, to } = engine.tail
  slot.fx.node.connect(to)
  from.disconnect(to)
  from.connect(slot.fx.node)
  slot.inGraph = true
}

function remove(engine: AudioEngine, slot: Slot) {
  if (!slot.fx || !slot.inGraph) return
  const { from, to } = engine.tail
  from.disconnect(slot.fx.node)
  from.connect(to)
  slot.fx.node.disconnect()
  slot.inGraph = false
}

function settled(fx: FxNode, voice: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, SETTLE_MS)
    function done() {
      clearTimeout(timer)
      fx.node.port.onmessage = null
      resolve()
    }
    fx.node.port.onmessage = (event: MessageEvent<{ settled?: number }>) => {
      if (event.data?.settled === voice) done()
    }
  })
}

async function run(engine: AudioEngine, slot: Slot, id: VoiceFxId) {
  const index = VOICE_FX.find((v) => v.id === id)?.index ?? 0
  if (slot.failed) throw new Error('voice changer unavailable')
  if (index === 0 && !slot.inGraph) {
    slot.told = 0
    return
  }
  if (!slot.fx) {
    slot.fx = await createFxNode(engine.ctx, 'callout-fx', '/worklets/fx.js', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
    })
    slot.fx.node.onprocessorerror = () => {
      // A worklet that died must not take the microphone with it.
      remove(engine, slot)
      slot.failed = true
      slot.fx = null
      voiceFxStore.patch({ voice: 'normal', busy: false, ok: false })
      pushNotice('error', 'The voice changer stopped. You are back to your own voice.')
    }
  }
  const fx = slot.fx
  if (!fx) return
  if (index === 0) {
    // Back to normal: fade out inside the worklet, then take it out of the graph.
    const done = settled(fx, 0)
    fx.node.port.postMessage({ voice: 0 })
    slot.told = 0
    await done
    remove(engine, slot)
    return
  }
  // The node joins the chain passing audio through exactly, then fades to the new voice.
  insert(engine, slot)
  fx.node.port.postMessage({ voice: index })
  slot.told = index
}

/** Applies the voice that voice-fx.ts has just recorded in the store. Calls are queued, so rapid clicks never overlap. */
export function applyVoice(id: VoiceFxId): Promise<void> {
  const engine = getEngine()
  if (!engine) return Promise.resolve()
  const slot = slotOf(engine)
  voiceFxStore.patch({ busy: true })
  const next = slot.queue.then(() => run(engine, slot, id))
  slot.queue = next
    .catch((err: unknown) => {
      console.warn('[callout] voice changer failed', err)
      const first = !slot.failed
      slot.failed = true
      voiceFxStore.patch({ voice: 'normal', busy: false, ok: false })
      if (first) pushNotice('error', 'The voice changer does not work in this browser. Your own voice is unchanged.')
    })
    .then(() => {
      // Only the latest request decides when we are no longer busy.
      if (voiceFxStore.get().voice === id) voiceFxStore.patch({ busy: false })
    })
  return slot.queue
}
