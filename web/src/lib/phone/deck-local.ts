// The PC end of "deck in another tab": the deck page at /deck-tab (same browser, same origin) talks to this tab over a
// BroadcastChannel, with no server in between. Each deck tab becomes a local "phone" in deck-host.ts, so it gets the
// same deck_state / deck_levels / deck_clip / deck_chat as a phone and its commands run the same applyCommand.
// Tactics board: the deck tab has no room credential, so its `tac` messages go out on this tab's own room socket and
// the answers (relayed by deck-host from the room) come back to it. Simpler and safer than a second socket per deck tab.
// Two PC tabs open in one browser would both answer; one Callout tab per browser is the supported setup.
import { DECK_CHANNEL, DECK_TAB_NAME, DECK_TAB_PATH, PRUNE_MS, isLocalId, type ToDeck, type ToPc } from './deck-local-core'
import { addLocalPhone, applyCommand, removeLocalPhone } from './deck-host'
import { deckStore, setLocalSink } from './deck-wire'
import { sendDeck } from '@/lib/call/session'

/** Opens the deck in its own tab (a second click focuses it). Call it from a user gesture. */
export function openDeckTab(): void {
  const w = window.open(DECK_TAB_PATH, DECK_TAB_NAME)
  w?.focus()
}

if (typeof BroadcastChannel !== 'undefined') {
  const ch = new BroadcastChannel(DECK_CHANNEL)
  const post = (m: ToDeck) => ch.postMessage(m)
  const heard = new Map<string, number>()

  const reply = (to: string, msg: object) => post({ k: 'msg', to, d: JSON.stringify(msg) })

  setLocalSink((to, msg) => post({ k: 'msg', ...(to ? { to } : {}), d: JSON.stringify(msg) }))

  const drop = (id: string) => {
    heard.delete(id)
    removeLocalPhone(id)
  }

  ch.onmessage = (e: MessageEvent<ToPc>) => {
    const m = e.data
    if (!m || typeof m.id !== 'string' || !isLocalId(m.id)) return
    heard.set(m.id, Date.now())
    switch (m.k) {
      case 'hello':
        // Answer first, so the deck is "open" before its snapshot arrives; a reloaded deck tab says hello again.
        reply(m.id, { t: 'deck_hello' })
        addLocalPhone(m.id)
        return
      case 'bye':
        drop(m.id)
        return
      case 'hb':
        // A deck we dropped for silence (frozen tab) is back: treat it as a new hello.
        if (!deckStore.get().phones.some((p) => p.id === m.id)) return
        post({ k: 'hb', to: m.id })
        return
      case 'msg': {
        if (!deckStore.get().phones.some((p) => p.id === m.id)) return
        let msg: { t?: string; action?: unknown; args?: unknown } & Record<string, unknown>
        try {
          msg = JSON.parse(m.d)
        } catch {
          return
        }
        if (msg.t === 'ping') reply(m.id, { t: 'pong' })
        else if (msg.t === 'deck_cmd' && typeof msg.action === 'string') applyCommand(msg.action, msg.args, m.id)
        else if (msg.t === 'tac') sendDeck(msg as never)
        return
      }
    }
  }

  // A deck tab that went silent (closed without saying bye, frozen) stops costing us snapshots.
  window.setInterval(() => {
    const now = Date.now()
    for (const [id, at] of heard) if (now - at > PRUNE_MS) drop(id)
  }, 4000)

  window.addEventListener('pagehide', () => post({ k: 'pc_bye' }))
  // A reloaded PC tab: deck tabs that are knocking get their answer now instead of at their next try.
  post({ k: 'up' })
}
