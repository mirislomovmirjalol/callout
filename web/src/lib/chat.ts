import type { ChatMessage } from './protocol'
import { createStore, useStore } from './store'

/** Messages kept in memory; the server only sends the last 50 on join. */
export const CHAT_LIMIT = 200
export const CHAT_MAX_CHARS = 500

interface ChatState {
  messages: ChatMessage[]
  unread: number
  /** The chat panel is on screen. */
  visible: boolean
  /** Set while the server said "slow down"; cleared by a timer. */
  slowDown: boolean
}

export const chatStore = createStore<ChatState>({ messages: [], unread: 0, visible: false, slowDown: false })

let selfId: string | null = null
let slowTimer = 0

const attending = (s: ChatState) => s.visible && !document.hidden

/** The server repeats the history after every (re)connect, so it replaces what we have. */
export function setChatHistory(messages: ChatMessage[], me: string) {
  selfId = me
  chatStore.patch({ messages: messages.slice(-CHAT_LIMIT), unread: 0 })
}

export function addChat(message: ChatMessage) {
  chatStore.set((s) => {
    if (s.messages.some((m) => m.id === message.id)) return s
    const mine = message.from === selfId
    return {
      ...s,
      messages: [...s.messages, message].slice(-CHAT_LIMIT),
      unread: mine || attending(s) ? s.unread : s.unread + 1,
    }
  })
}

export function setChatVisible(visible: boolean) {
  chatStore.patch({ visible, ...(visible && !document.hidden ? { unread: 0 } : {}) })
}

export function showSlowDown() {
  chatStore.patch({ slowDown: true })
  window.clearTimeout(slowTimer)
  slowTimer = window.setTimeout(() => chatStore.patch({ slowDown: false }), 3500)
}

export function resetChat() {
  selfId = null
  chatStore.set({ messages: [], unread: 0, visible: chatStore.get().visible, slowDown: false })
}

document.addEventListener('visibilitychange', () => {
  if (attending(chatStore.get())) chatStore.patch({ unread: 0 })
})

export const isChatAttended = () => attending(chatStore.get())

export function useUnread(): number {
  return useStore(chatStore, (s) => s.unread)
}
