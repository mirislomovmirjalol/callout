// The phones on this PC's deck and the one way out to them. Everything the PC sends a phone goes through `out`.
import { createStore, useStore } from '@/lib/app/store'
import { sendDeck } from '@/lib/call/session'

interface DeckPhone {
  id: string
  at: number
  /** A deck tab of this browser (lib/phone/deck-local.ts), not a phone: it does not count towards the two phones. */
  local?: boolean
}

export interface DeckHostState {
  /** off: nothing asked for. opening: asked, no code yet. ready: the server holds this deck for us. */
  phase: 'off' | 'opening' | 'ready'
  /** The single-use pairing code in the QR. Null once a phone used it or it ran out. */
  code: string | null
  /** What the QR holds. */
  url: string | null
  /** When the code stops working (this PC's clock). */
  expiresAt: number
  /** Phones connected right now. */
  phones: DeckPhone[]
}

export const IDLE: DeckHostState = { phase: 'off', code: null, url: null, expiresAt: 0, phones: [] }
export const deckStore = createStore<DeckHostState>(IDLE)

export const useDeck = () => useStore(deckStore, (s) => s)

// ---- local decks (other tabs of this browser) -------------------------------------------------------------

/** Where messages for local decks go (set by deck-local.ts): `to` empty means every local deck. */
let localSink: ((to: string | undefined, msg: Record<string, unknown>) => void) | null = null
export function setLocalSink(fn: typeof localSink) {
  localSink = fn
}
export const hasLocal = () => deckStore.get().phones.some((p) => p.local)
const hasRemote = () => deckStore.get().phones.some((p) => !p.local)
export const isLocalPhone = (id: string) => deckStore.get().phones.some((p) => p.local && p.id === id)

/** To every deck tab of this browser. */
export function toLocalDecks(msg: Record<string, unknown>) {
  if (hasLocal()) localSink?.(undefined, msg)
}

/**
 * One way out for everything a deck should see: local decks get it over the BroadcastChannel (no 64 KiB frame limit,
 * no server), phones through the room socket. A message for one deck (`to`) goes only the way that deck is reached.
 */
export function out(msg: Record<string, unknown> & { to?: string }): boolean {
  if (msg.to !== undefined) {
    if (isLocalPhone(msg.to)) {
      localSink?.(msg.to, msg)
      return true
    }
    return sendDeck(msg as never)
  }
  toLocalDecks(msg)
  return hasRemote() ? sendDeck(msg as never) : hasLocal()
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
