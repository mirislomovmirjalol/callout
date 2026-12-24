// How the deck page talks to the PC: a WebSocket to the Space object (the phone), or a BroadcastChannel to the PC's
// own tab (the "deck in another tab" mode, /deck-tab). Both carry the same JSON strings; client.ts does not care which.
import { DECK_CHANNEL, HB_MS, HELLO_MS, SILENT_MS, localId, type ToDeck, type ToPc } from '@/lib/phone/deck-local-core'

export interface Transport {
  send(data: string): boolean
  /** closed is final: a new link needs a new transport. */
  readonly state: 'connecting' | 'open' | 'closed'
  close(): void
}

export interface TransportEvents {
  open(): void
  message(data: string): void
  /** Fires once, also after close() by hand. */
  close(): void
}

export function wsTransport(url: string, ev: TransportEvents): Transport {
  const sock = new WebSocket(url)
  sock.onopen = () => ev.open()
  sock.onmessage = (e) => typeof e.data === 'string' && ev.message(e.data)
  sock.onclose = () => ev.close()
  return {
    get state() {
      return sock.readyState === WebSocket.CONNECTING ? 'connecting' : sock.readyState === WebSocket.OPEN ? 'open' : 'closed'
    },
    send(data) {
      if (sock.readyState !== WebSocket.OPEN) return false
      sock.send(data)
      return true
    },
    close: () => sock.close(),
  }
}

/**
 * The link to the PC tab. "Open" means the PC tab answered. When it stops answering (tab closed or frozen) the link
 * says `deck_bye` (reason pc) and closes, which is what makes the deck show "Waiting for your PC" and knock again.
 */
export function localTransport(ev: TransportEvents): Transport {
  const id = localId()
  const ch = new BroadcastChannel(DECK_CHANNEL)
  let state: Transport['state'] = 'connecting'
  let lastHeard = Date.now()
  const post = (m: ToPc) => ch.postMessage(m)
  const hello = () => post({ k: 'hello', id })
  let timer = 0

  const finish = (byPc: boolean) => {
    if (state === 'closed') return
    window.clearInterval(timer)
    window.clearTimeout(timer)
    if (!byPc) post({ k: 'bye', id })
    state = 'closed'
    ch.close()
    if (byPc) ev.message('{"t":"deck_bye","reason":"pc"}')
    ev.close()
  }

  ch.onmessage = (e: MessageEvent<ToDeck>) => {
    const m = e.data
    if (state === 'closed' || !m) return
    if (m.k === 'up') {
      // The PC tab (re)loaded: it has not heard our hello (and no longer lists us if we were connected).
      hello()
      return
    }
    if (m.k === 'pc_bye') return finish(true)
    // Broadcasts only count once connected, so a snapshot never arrives before `deck_hello`.
    if (m.to ? m.to !== id : state !== 'open') return
    lastHeard = Date.now()
    if (m.k !== 'msg') return
    if (state === 'connecting') {
      state = 'open'
      window.clearTimeout(timer)
      timer = window.setInterval(() => {
        if (Date.now() - lastHeard > SILENT_MS) finish(true)
        else post({ k: 'hb', id })
      }, HB_MS)
      ev.open()
    }
    ev.message(m.d)
  }

  hello()
  timer = window.setTimeout(() => finish(true), HELLO_MS)
  return {
    get state() {
      return state
    },
    send(data) {
      if (state !== 'open') return false
      post({ k: 'msg', id, d: data })
      return true
    },
    close: () => finish(false),
  }
}
