// The wire of the "deck in another tab" mode, shared by both ends (the PC app: lib/phone/deck-local.ts, the deck page:
// deck/transport.ts). Same origin, same browser, no server: a BroadcastChannel. The payload `d` is the very JSON
// string the server relays between PC and phone, so everything above the transport stays as it is.

export const DECK_CHANNEL = 'callout-deck-local'
/** The page the deck entry serves for this mode (Worker, vite dev and preview all map it to deck.html). */
export const DECK_TAB_PATH = '/deck-tab'
export const DECK_TAB_NAME = 'callout-deck-tab'

/** Deck tab to PC tab. */
export type ToPc = { k: 'hello'; id: string } | { k: 'msg'; id: string; d: string } | { k: 'hb'; id: string } | { k: 'bye'; id: string }
/** PC tab to deck tab. `to` empty: every deck tab that is connected. */
export type ToDeck = { k: 'msg'; to?: string; d: string } | { k: 'hb'; to: string } | { k: 'up' } | { k: 'pc_bye' }

/** A tab beats every HB_MS; silence for SILENT_MS means the PC is gone (and for PRUNE_MS the PC drops the tab). */
export const HB_MS = 2000
export const SILENT_MS = 6500
export const PRUNE_MS = 12_000
/** How long a deck tab waits for the PC tab to answer its hello. */
export const HELLO_MS = 2000

export const localId = () => `l${Math.random().toString(36).slice(2, 10)}`
export const isLocalId = (id: string) => /^l[a-z0-9]{8}$/.test(id)
