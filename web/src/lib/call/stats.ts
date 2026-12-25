/**
 * How the selected candidate pair reaches the other person.
 *  lan    both ends are host/prflx candidates on private, link-local or mDNS addresses: the voice stays inside the local network
 *  direct peer to peer over the internet (srflx, a public address, or a hairpin through the router)
 *  relay  through a TURN server
 */
export type LinkType = 'lan' | 'direct' | 'relay'

export const ROUTE_LABEL: Record<LinkType, string> = { lan: 'LAN', direct: 'Direct', relay: 'Relay' }

export interface LinkStats {
  /** Round-trip time of the selected candidate pair in ms. */
  ping: number | null
  type: LinkType | null
  packetsReceived: number
  packetsLost: number
  /** Inbound audio jitter in ms. */
  jitter: number | null
  /**
   * Estimated mouth-to-ear delay for this peer in ms:
   * rtt/2 + jitter buffer + remote packet frame + local output latency + local suppression/gate latency.
   * (The sender's own capture/suppression delay is unknown and ignored.)
   */
  delayMs: number | null
  /** Average time packets wait in the receive jitter buffer, ms (recent window when possible). */
  jitterBufferMs: number | null
  /** Opus packet duration measured from inbound packets/s: ~100/s => 10, ~50/s => 20. */
  frameMs: number | null
  /** Inbound audio bitrate in kbit/s (payload, measured between two polls). */
  bitrateKbps: number | null
  /**
   * Output latency used in `delayMs`, ms. On the native <audio> path this is Chrome's `media-playout` figure, or an
   * ASSUMED constant without one (NATIVE_OUTPUT_MS in playback.ts); on the WebAudio paths it is the context's figure.
   */
  outputMs: number | null
  /** The normal path's delay on this PC (receive buffer + packet + Chrome's own output), also while the fast lane plays. */
  normalMs: number | null
}

/** Latency of OUR OWN capture chain, added to every delay estimate. AudioEngine registers itself here. */
export interface LocalLatency {
  /** ctx.baseLatency + ctx.outputLatency, ms */
  outputMs: number
  /** noise suppressor + gate look-ahead, ms */
  suppressionMs: number
}

let localLatencyProvider: (() => LocalLatency) | null = null

export function setLocalLatencyProvider(provider: (() => LocalLatency) | null): void {
  localLatencyProvider = provider
}

interface Sample {
  timestamp: number
  packets: number
  bytes: number
  jbDelay: number | null
  jbCount: number | null
  playout: number | null
  playoutCount: number | null
  /** Chrome's own output delay, ms, as last measured (it is only counted while something plays). */
  playoutMs: number | null
}

const previous = new WeakMap<RTCPeerConnection, Sample>()

function snapFrame(ms: number): number {
  if (ms >= 7 && ms < 14) return 10
  if (ms >= 14 && ms < 28) return 20
  if (ms >= 28 && ms < 50) return 40
  return Math.round(ms)
}

type Stat = Record<string, unknown> & { id: string; type: string }

function ipv4(addr: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr)
  return m ? m.slice(1).map(Number) : null
}

/** Eight 16-bit groups of an IPv6 address, or null. Handles `::`, a zone id and a trailing dotted quad. */
function ipv6(addr: string): number[] | null {
  let a = addr.split('%')[0].toLowerCase()
  const tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(a)
  if (tail) {
    const v4 = ipv4(tail[1])
    if (!v4) return null
    a = a.slice(0, a.length - tail[1].length) + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16)
  }
  const halves = a.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = 8 - head.length - rest.length
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null
  const groups = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest].map((g) => parseInt(g, 16))
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null
}

/**
 * Is this address inside a private network: RFC 1918, link-local, loopback, unique-local or an mDNS name?
 * CGNAT space (100.64.0.0/10, also used by Tailscale) is deliberately NOT private: it is shared carrier space.
 */
function isPrivateAddress(raw: string): boolean {
  const addr = raw.replace(/^\[|\]$/g, '').trim()
  if (addr.toLowerCase().endsWith('.local')) return true
  const v4 = ipv4(addr)
  if (v4) {
    const [a, b] = v4
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  const v6 = ipv6(addr)
  if (!v6) return false
  if (v6.slice(0, 7).every((g) => g === 0) && v6[7] === 1) return true // ::1
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff) {
    return isPrivateAddress(`${v6[6] >> 8}.${v6[6] & 255}.${v6[7] >> 8}.${v6[7] & 255}`)
  }
  return (v6[0] & 0xfe00) === 0xfc00 || (v6[0] & 0xffc0) === 0xfe80 // fc00::/7 unique-local, fe80::/10 link-local
}

function sameV6Subnet(a: string, b: string): boolean {
  const x = ipv6(a)
  const y = ipv6(b)
  return !!x && !!y && x.slice(0, 4).every((g, i) => g === y[i])
}

const LAN_RTT_MS = 3

interface Cand {
  type: string | null
  address: string | null
}

/**
 * Route of the selected pair. Order: relay, then lan, then direct.
 * LAN needs host/prflx on both ends and either two private addresses, an mDNS name, or two global IPv6
 * addresses in the same /64 (one LAN with IPv6 and no NAT). When Chrome gives no address at all, host/host
 * is taken as LAN: an address-less host pair cannot be a public one in any browser we know of.
 */
function classifyRoute(local: Cand, remote: Cand, rttMs: number | null = null): LinkType {
  if (local.type === 'relay' || remote.type === 'relay') return 'relay'
  // Sub-3 ms round trip: no path over the internet is that fast, so this is one local network even when the
  // candidates look public (a club that hands out public IPs, or two srflx candidates hairpinned by the router).
  if (rttMs !== null && rttMs < LAN_RTT_MS) return 'lan'
  const direct = (t: string | null) => t === 'host' || t === 'prflx'
  if (!direct(local.type) || !direct(remote.type)) return 'direct'
  if (!local.address || !remote.address) return local.type === 'host' && remote.type === 'host' ? 'lan' : 'direct'
  const la = local.address.replace(/^\[|\]$/g, '')
  const ra = remote.address.replace(/^\[|\]$/g, '')
  // A resolved-mDNS pair can show the other side as a bare .local name: it was found by multicast, so it is local.
  if (isPrivateAddress(la) && isPrivateAddress(ra)) return 'lan'
  if (sameV6Subnet(la, ra)) return 'lan'
  return 'direct'
}

function num(stat: Stat | undefined, key: string): number | null {
  const value = stat?.[key]
  return typeof value === 'number' ? value : null
}

function str(stat: Stat | undefined, key: string): string | null {
  const value = stat?.[key]
  return typeof value === 'string' ? value : null
}

/**
 * `outputMs` overrides the output latency in the delay estimate (the native playout path has its own);
 * null falls back to the AudioContext figure registered by the audio engine. `lane` is set while the fast lane is heard:
 * its buffer and packet then count instead of the normal ones.
 */
export async function collectStats(pc: RTCPeerConnection, outputMs: number | null = null, lane: { bufferMs: number; frameMs: number } | null = null): Promise<LinkStats> {
  const report = await pc.getStats()
  const byId = new Map<string, Stat>()
  report.forEach((value: unknown) => {
    const stat = value as Stat
    byId.set(stat.id, stat)
  })
  const all = [...byId.values()]

  const transport = all.find((s) => s.type === 'transport' && str(s, 'selectedCandidatePairId'))
  const selectedId = str(transport, 'selectedCandidatePairId')
  const pairs = all.filter((s) => s.type === 'candidate-pair')
  const pair =
    (selectedId ? byId.get(selectedId) : undefined) ??
    pairs.find((s) => s.nominated === true && str(s, 'state') === 'succeeded') ??
    pairs.find((s) => str(s, 'state') === 'succeeded')

  const rtt = num(pair, 'currentRoundTripTime')
  const local = byId.get(str(pair, 'localCandidateId') ?? '')
  const remote = byId.get(str(pair, 'remoteCandidateId') ?? '')
  let type: LinkType | null = null
  if (pair) {
    const cand = (c: Stat | undefined): Cand => ({ type: str(c, 'candidateType'), address: str(c, 'address') ?? str(c, 'ip') })
    type = classifyRoute(cand(local), cand(remote), rtt === null ? null : rtt * 1000)
  }

  const inbound = all.find((s) => s.type === 'inbound-rtp' && (str(s, 'kind') ?? str(s, 'mediaType')) === 'audio')
  const jitter = num(inbound, 'jitter')

  // Rates need two samples: keep the previous one per connection.
  const now = num(inbound, 'timestamp')
  const packets = num(inbound, 'packetsReceived') ?? 0
  const bytes = num(inbound, 'bytesReceived') ?? 0
  const jbDelay = num(inbound, 'jitterBufferDelay')
  const jbCount = num(inbound, 'jitterBufferEmittedCount')
  const prev = previous.get(pc)
  const device = all.find((s) => s.type === 'media-playout')
  const playout = num(device, 'totalPlayoutDelay')
  const playoutCount = num(device, 'totalSamplesCount')
  let playoutMs = prev?.playoutMs ?? null
  if (playout !== null && playoutCount !== null && prev && prev.playout !== null && prev.playoutCount !== null && playoutCount > prev.playoutCount) {
    playoutMs = ((playout - prev.playout) / (playoutCount - prev.playoutCount)) * 1000
  }
  if (now !== null) previous.set(pc, { timestamp: now, packets, bytes, jbDelay, jbCount, playout, playoutCount, playoutMs })

  let frameMs: number | null = null
  let bitrateKbps: number | null = null
  let jitterBufferMs: number | null = null
  if (now !== null && prev && now > prev.timestamp) {
    const dt = (now - prev.timestamp) / 1000
    const dPackets = packets - prev.packets
    if (dPackets > 0) frameMs = snapFrame((dt * 1000) / dPackets)
    if (bytes >= prev.bytes) bitrateKbps = Math.round(((bytes - prev.bytes) * 8) / dt / 100) / 10
    if (jbDelay !== null && jbCount !== null && prev.jbDelay !== null && prev.jbCount !== null && jbCount > prev.jbCount) {
      jitterBufferMs = ((jbDelay - prev.jbDelay) / (jbCount - prev.jbCount)) * 1000
    }
  }
  if (frameMs === null) {
    // First sample: fall back to samples per packet (Opus runs at 48 kHz).
    const samples = num(inbound, 'totalSamplesReceived')
    if (samples !== null && packets > 0) frameMs = snapFrame(samples / packets / 48)
  }
  if (jitterBufferMs === null && jbDelay !== null && jbCount !== null && jbCount > 0) {
    jitterBufferMs = (jbDelay / jbCount) * 1000
  }
  if (jitterBufferMs !== null) jitterBufferMs = Math.round(jitterBufferMs * 10) / 10

  const normalMs = jitterBufferMs === null || playoutMs === null ? null : jitterBufferMs + (frameMs ?? 20) + playoutMs
  if (lane) {
    jitterBufferMs = lane.bufferMs
    frameMs = lane.frameMs
  }

  let delayMs: number | null = null
  const localLatency = localLatencyProvider?.()
  // The direct path: Chrome's own measured figure, or the assumed one until it is there.
  const output = outputMs !== null ? (playoutMs ?? outputMs) : (localLatency?.outputMs ?? null)
  if (rtt !== null && jitterBufferMs !== null) {
    delayMs = Math.round((rtt * 1000) / 2 + jitterBufferMs + (frameMs ?? 20) + (output ?? 0) + (localLatency?.suppressionMs ?? 0))
  }

  return {
    ping: rtt === null ? null : Math.round(rtt * 1000),
    type,
    packetsReceived: num(inbound, 'packetsReceived') ?? 0,
    packetsLost: num(inbound, 'packetsLost') ?? 0,
    jitter: jitter === null ? null : Math.round(jitter * 1000),
    delayMs,
    jitterBufferMs,
    frameMs,
    bitrateKbps,
    outputMs: output,
    normalMs,
  }
}
