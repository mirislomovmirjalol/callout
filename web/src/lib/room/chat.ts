import { confirmPending, failAll, failOne, oldestSending, reconcile, SEND_TIMEOUT_MS, type Pending } from './chat-core'
import { addPop, resetFun, startPick } from './fun'
import { t } from '@/lib/i18n'
import type { ChatMessage, PollVotes } from '@/lib/call/protocol'
import { createStore, useStore } from '@/lib/app/store'

/** Messages kept in memory; the server only sends the last 50 on join. */
const CHAT_LIMIT = 200
export const CHAT_MAX_CHARS = 500

interface ChatState {
  messages: ChatMessage[]
  /** Mine, sent but not confirmed: shown after the messages. */
  outbox: Pending[]
  /** My vote per poll until the server's count includes it. */
  myVotes: Record<number, number>
  unread: number
  /** The chat panel is on screen. */
  visible: boolean
  /** Set while the server said "slow down"; cleared by a timer. */
  slowDown: boolean
}

export const chatStore = createStore<ChatState>({ messages: [], outbox: [], myVotes: {}, unread: 0, visible: false, slowDown: false })

let selfId: string | null = null
let myName = ''
/** Every connection id that was me in this call: my lines stay mine after a reconnect. */
const mineIds = new Set<string>()
let slowTimer = 0
/** The server's clock minus ours, from the last live message. */
let skew = 0
/** A server that echoes `cid` also names the message in its `slow_down`. */
let echoes = false
const timers = new Map<string, number>()

const attending = (s: ChatState) => s.visible && !document.hidden

export const isMine = (from: string) => mineIds.has(from)
export const myId = () => selfId
const serverNow = () => Date.now() + skew

/** A poll's time left turned into a moment on this device's own clock. */
function stamp(m: ChatMessage): ChatMessage {
  return m.kind === 'poll' && m.d ? { ...m, d: { ...m.d, endsAt: performance.now() + (m.d.left ?? 0) } } : m
}

/** A message in one line, in the reader's language (the peek pill, notices). */
export function chatPreview(m: Pick<ChatMessage, 'kind' | 'd' | 'text'>): string {
  const d = m.d
  switch (m.kind) {
    case 'word':
      return t('to {name}: {word}', { name: d?.toName ?? '', word: d?.word ?? '' })
    case 'pick':
      return t('Who entries? {name}', { name: d?.toName ?? '' })
    case 'coin':
      return t('Coin flip: {side}', { side: d?.side === 'CT' ? t('CT side') : t('T side') })
    case 'replay':
      return t('replayed that {secs} s, for everyone', { secs: d?.secs ?? 8 })
    case 'poll':
      return t('Eco or force?')
    default:
      return m.text
  }
}

/** Quick words, picks and replays are seen over the people or heard: they do not count as unread. */
export const countsUnread = (m: ChatMessage) => !m.kind || m.kind === 'poll' || m.kind === 'coin'

/** The server repeats the history after every (re)connect, so it replaces what we have. */
export function setChatHistory(messages: ChatMessage[], me: string, name: string) {
  selfId = me
  myName = name
  mineIds.add(me)
  const history = messages.slice(-CHAT_LIMIT)
  const sent = new Set(chatStore.get().outbox.map((p) => p.cid))
  for (const m of history) if (m.cid && sent.has(m.cid)) mineIds.add(m.from)
  chatStore.set((s) => ({ ...s, messages: history.map(stamp), outbox: reconcile(s.outbox, history, myName), myVotes: {}, unread: 0 }))
}

export function addChat(message: ChatMessage) {
  skew = message.at - Date.now()
  if (message.cid) echoes = true
  const s = chatStore.get()
  const outbox = confirmPending(s.outbox, message, message.from === selfId)
  if (s.messages.some((m) => m.id === message.id)) {
    if (outbox !== s.outbox) chatStore.patch({ outbox })
    return
  }
  chatStore.patch({
    outbox,
    messages: [...s.messages, stamp(message)].slice(-CHAT_LIMIT),
    unread: isMine(message.from) || attending(s) || !countsUnread(message) ? s.unread : s.unread + 1,
  })
  const d = message.d
  if (message.kind === 'word' && d?.to && d.word) addPop({ key: message.id, from: message.from, fromName: message.name, to: d.to, word: d.word })
  if (message.kind === 'pick' && d?.to) startPick(message.id, d.to)
}

function arm(cid: string) {
  window.clearTimeout(timers.get(cid))
  timers.set(
    cid,
    window.setTimeout(() => {
      timers.delete(cid)
      chatStore.set((s) => ({ ...s, outbox: failOne(s.outbox, cid) }))
    }, SEND_TIMEOUT_MS),
  )
}

/** My line shows at once, waiting. */
export function addPending(cid: string, text: string) {
  arm(cid)
  chatStore.set((s) => ({ ...s, outbox: [...s.outbox, { cid, text, at: serverNow(), state: 'sending' as const }].slice(-30) }))
}

/** A retry: the same line, waiting again. */
export function retryPending(cid: string): string | null {
  const found = chatStore.get().outbox.find((p) => p.cid === cid)
  if (!found) return null
  arm(cid)
  chatStore.set((s) => ({ ...s, outbox: s.outbox.map((p) => (p.cid === cid ? { ...p, state: 'sending' as const } : p)) }))
  return found.text
}

export const failPending = (cid: string) => chatStore.set((s) => ({ ...s, outbox: failOne(s.outbox, cid) }))

/** The socket dropped: nothing still waiting can be counted on. The next history says what did arrive. */
export function failAllPending() {
  const s = chatStore.get()
  const outbox = failAll(s.outbox)
  if (outbox !== s.outbox) chatStore.patch({ outbox })
}

export function setMyVote(poll: number, option: number) {
  chatStore.set((s) => ({ ...s, myVotes: { ...s.myVotes, [poll]: option } }))
  // Never confirmed (too fast, or the line dropped): show the server's count again.
  window.setTimeout(() => clearMyVote(poll, option), 3000)
}

function clearMyVote(poll: number, option: number) {
  chatStore.set((s) => {
    if (s.myVotes[poll] !== option) return s
    const myVotes = { ...s.myVotes }
    delete myVotes[poll]
    return { ...s, myVotes }
  })
}

export function applyPoll(id: number, votes: PollVotes, left: number) {
  chatStore.set((s) => ({
    ...s,
    messages: s.messages.map((m) => (m.id === id && m.d ? { ...m, d: { ...m.d, votes, endsAt: performance.now() + left } } : m)),
  }))
  const mine = chatStore.get().myVotes[id]
  if (mine !== undefined && votes[mine]?.some((v) => v.id === selfId)) clearMyVote(id, mine)
}

export function setChatVisible(visible: boolean) {
  chatStore.patch({ visible, ...(visible && !document.hidden ? { unread: 0 } : {}) })
}

export function showSlowDown(cid?: string) {
  const refused = cid ?? (echoes ? null : oldestSending(chatStore.get().outbox))
  if (refused) failPending(refused)
  chatStore.patch({ slowDown: true })
  window.clearTimeout(slowTimer)
  slowTimer = window.setTimeout(() => chatStore.patch({ slowDown: false }), 3500)
}

export function resetChat() {
  selfId = null
  mineIds.clear()
  echoes = false
  timers.forEach((id) => window.clearTimeout(id))
  timers.clear()
  resetFun()
  chatStore.set({ messages: [], outbox: [], myVotes: {}, unread: 0, visible: chatStore.get().visible, slowDown: false })
}

document.addEventListener('visibilitychange', () => {
  if (attending(chatStore.get())) chatStore.patch({ unread: 0 })
})

export const isChatAttended = () => attending(chatStore.get())

export function useUnread(): number {
  return useStore(chatStore, (s) => s.unread)
}
