import { parseServerMessage, type ClientMessage, type ServerMessage } from './protocol'

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface SignalingHandlers {
  onOpen(): void
  onMessage(message: ServerMessage): void
  onStatus(status: SocketStatus): void
  onLatency(ms: number): void
}

const PING_INTERVAL_MS = 10_000
const DEAD_AFTER_MS = 25_000
const BACKOFF_MIN_MS = 500
const BACKOFF_MAX_MS = 8_000

/** WebSocket wrapper with app-level keepalive and exponential-backoff reconnect. */
export class Signaling {
  private readonly handlers: SignalingHandlers
  private readonly space: string
  private ws: WebSocket | null = null
  private attempt = 0
  private retryTimer: number | undefined
  private pingTimer: number | undefined
  private pingSentAt = 0
  /** Date.now() of the oldest ping still waiting for its pong, or null. */
  private pingOutstandingSince: number | null = null
  private closedByUs = false

  /** `space` is sent as `?space=` so a server that shards by space (the Cloudflare Worker) can route the socket. */
  constructor(handlers: SignalingHandlers, space = '') {
    this.handlers = handlers
    this.space = space
  }

  connect() {
    this.closedByUs = false
    this.open(this.attempt === 0 ? 'connecting' : 'reconnecting')
  }

  /** Call once the server accepted us (welcome) so the next outage starts at the minimum delay. */
  resetBackoff() {
    this.attempt = 0
  }

  /** Bytes still waiting to leave the socket. */
  buffered(): number {
    return this.ws?.bufferedAmount ?? 0
  }

  send(message: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(message))
    return true
  }

  /** Intentional shutdown: no reconnect afterwards. */
  close() {
    this.closedByUs = true
    window.clearTimeout(this.retryTimer)
    this.stopPing()
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      ws.close()
    }
    this.handlers.onStatus('closed')
  }

  private open(status: SocketStatus) {
    this.handlers.onStatus(status)
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${location.host}/ws${this.space ? `?space=${encodeURIComponent(this.space)}` : ''}`)
    this.ws = ws
    ws.onopen = () => {
      this.pingOutstandingSince = null
      this.handlers.onStatus('open')
      this.startPing()
      this.handlers.onOpen()
    }
    ws.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string') return
      const message = parseServerMessage(event.data)
      if (!message) return
      if (message.t === 'pong') {
        this.pingOutstandingSince = null
        this.handlers.onLatency(Math.round(performance.now() - this.pingSentAt))
        return
      }
      this.handlers.onMessage(message)
    }
    ws.onclose = () => {
      if (this.ws !== ws || this.closedByUs) return
      this.ws = null
      this.stopPing()
      this.scheduleReconnect()
    }
    ws.onerror = () => {
      // onclose follows; nothing to do here
    }
  }

  private scheduleReconnect() {
    this.handlers.onStatus('reconnecting')
    const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempt)
    this.attempt += 1
    this.retryTimer = window.setTimeout(() => {
      if (!this.closedByUs) this.open('reconnecting')
    }, delay)
  }

  private startPing() {
    this.stopPing()
    const tick = () => {
      // Judge by the age of an unanswered ping, not by tick timing: background
      // tabs run this timer late, and that must not look like a dead socket.
      if (this.pingOutstandingSince !== null && Date.now() - this.pingOutstandingSince > DEAD_AFTER_MS) {
        // Half-open socket: force the close handler to run so we reconnect.
        this.ws?.close()
        return
      }
      this.pingSentAt = performance.now()
      if (this.send({ t: 'ping' }) && this.pingOutstandingSince === null) this.pingOutstandingSince = Date.now()
    }
    tick()
    this.pingTimer = window.setInterval(tick, PING_INTERVAL_MS)
  }

  private stopPing() {
    window.clearInterval(this.pingTimer)
  }
}
