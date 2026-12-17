// Loads the Rust/WebAssembly module (public/worklets/fx.wasm, source in web/fx) and starts a worklet that runs it.
// Used by the voice changer and by Replay; nothing here runs until one of them is first used.
import { addModuleOnce } from './audio'

export const FX_WASM_URL = '/worklets/fx.wasm'
const READY_MS = 2500

interface Wasm {
  bytes: ArrayBuffer
  /** Compiled here so the worklet can skip compiling; null if the browser would not compile it on this thread. */
  module: WebAssembly.Module | null
}

let loading: Promise<Wasm> | null = null

export function loadFxWasm(): Promise<Wasm> {
  loading ??= (async () => {
    const response = await fetch(FX_WASM_URL)
    if (!response.ok) throw new Error(`fx.wasm: HTTP ${response.status}`)
    const bytes = await response.arrayBuffer()
    const module = await WebAssembly.compile(bytes).catch(() => null)
    return { bytes, module }
  })()
  loading.catch(() => {
    loading = null
  })
  return loading
}

export interface FxNode {
  node: AudioWorkletNode
  /** What the worklet reported when it started. */
  info: { via: 'module' | 'bytes'; [key: string]: unknown }
  destroy: () => void
}

/**
 * One of our wasm worklets, running. Throws if the browser cannot run WebAssembly in a worklet, so the caller can turn
 * the feature off and leave everything else alone. A WebAssembly.Module goes through `processorOptions` where the
 * browser allows it; otherwise the bytes do and the worklet compiles them itself.
 */
export async function createFxNode(
  ctx: BaseAudioContext,
  name: 'callout-fx' | 'callout-replay',
  url: string,
  options: AudioWorkletNodeOptions,
  extra: Record<string, unknown> = {},
): Promise<FxNode> {
  const wasm = await loadFxWasm()
  await addModuleOnce(ctx, url)
  const make = (module: WebAssembly.Module | null) =>
    new AudioWorkletNode(ctx, name, { ...options, processorOptions: { ...extra, bytes: wasm.bytes.slice(0), module } })
  let node: AudioWorkletNode
  try {
    node = make(wasm.module)
  } catch {
    node = make(null) // the module could not be cloned: the bytes go instead
  }
  const destroy = () => {
    node.onprocessorerror = null
    node.port.onmessage = null
    node.port.postMessage('destroy')
    node.port.close()
    node.disconnect()
  }
  const info = await new Promise<FxNode['info']>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('worklet did not start')), READY_MS)
    node.port.onmessage = (event: MessageEvent<{ ready?: boolean; error?: string; via?: 'module' | 'bytes' }>) => {
      if (event.data?.ready) {
        clearTimeout(timer)
        resolve({ ...event.data, via: event.data.via ?? 'bytes' })
      } else if (event.data?.error) {
        clearTimeout(timer)
        reject(new Error(event.data.error))
      }
    }
  }).catch((err: unknown) => {
    destroy()
    throw err
  })
  node.port.onmessage = null
  return { node, info, destroy }
}
