// The chat's plain rules (no browser APIs), shared by the app and the tests: what happens to a message of mine between
// pressing Send and the server's echo, how a poll is counted, and the path of the pick ring.

/** The parts of a chat message these rules read (lib/call/protocol.ts has the whole). */
interface Line {
  cid?: string
  kind?: string
  name: string
  text: string
  at: number
}

export const CHAT_WORDS = ['ns', 'nt', 'gg', 'wp', 'ty', 'clutch'] as const
export type ChatWord = (typeof CHAT_WORDS)[number]

/** "A few seconds": no echo by then and the line says it was not sent. */
export const SEND_TIMEOUT_MS = 5000

/** A message of mine the server has not confirmed. */
export interface Pending {
  cid: string
  text: string
  /** Unix ms, by the server's clock as well as we can tell (only for grouping and the time shown). */
  at: number
  state: 'sending' | 'failed'
}

/** 24 random hex characters. Not `randomUUID`: a LAN server over plain http has none. */
export function newCid(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The server showed a message: the line of mine it confirms is no longer pending. A server that does not echo `cid`
 * (an older one) is matched by the text of my own message.
 */
export function confirmPending(outbox: Pending[], message: Line, mine: boolean): Pending[] {
  const i = message.cid
    ? outbox.findIndex((p) => p.cid === message.cid)
    : mine && !message.kind
      ? outbox.findIndex((p) => p.text === message.text)
      : -1
  return i < 0 ? outbox : [...outbox.slice(0, i), ...outbox.slice(i + 1)]
}

/**
 * The history after a (re)connect: what the server has is dropped from the outbox (it is in the history), the rest
 * stays on screen as not sent. Lines without `cid` are matched by my name, the text and the time.
 */
export function reconcile(outbox: Pending[], history: Line[], myName: string): Pending[] {
  return outbox
    .filter((p) => !history.some((m) => (m.cid ? m.cid === p.cid : !m.kind && m.name === myName && m.text === p.text && Math.abs(m.at - p.at) < 60_000)))
    .map((p) => ({ ...p, state: 'failed' as const }))
}

export const failAll = (outbox: Pending[]): Pending[] => (outbox.some((p) => p.state === 'sending') ? outbox.map((p) => ({ ...p, state: 'failed' as const })) : outbox)

export const failOne = (outbox: Pending[], cid: string): Pending[] => outbox.map((p) => (p.cid === cid ? { ...p, state: 'failed' as const } : p))

/** `slow_down` without a `cid` (an older server): messages are handled in order, so the oldest one still waiting was refused. */
export function oldestSending(outbox: Pending[]): string | null {
  return outbox.find((p) => p.state === 'sending')?.cid ?? null
}

/** Which answers of a closed poll stay lit: the ones with the most votes, none when nobody voted. */
export function winners(votes: readonly (readonly unknown[])[]): boolean[] {
  const max = Math.max(0, ...votes.map((v) => v.length))
  return votes.map((v) => max > 0 && v.length === max)
}

/** The circles the pick ring visits: nine hops round from `start`, then on until it reaches `final`. */
export function pickHops<T>(ids: readonly T[], final: T, start: number): T[] {
  if (!ids.includes(final)) return []
  const hops: T[] = []
  let at = start
  const next = () => ids[(at = (at + 1) % ids.length)]
  for (let i = 0; i < 9; i++) hops.push(next())
  while (hops[hops.length - 1] !== final) hops.push(next())
  return hops
}

/** How long the ring rests on hop `i` of `n`: it starts quick and slows down. */
export const hopMs = (i: number, n: number) => 60 + Math.pow(i / n, 2.2) * 260
