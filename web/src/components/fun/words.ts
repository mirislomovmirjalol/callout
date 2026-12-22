import type { ChatWord } from '@/lib/chat-core'
import { t } from '@/lib/i18n'
import { sendFun, sessionStore } from '@/lib/session'
import { success } from '@/lib/haptics'

/** A chat reaction to one person: it pops over their circle for everyone and lands in the chat as a quiet line. */
export function sendWord(to: string, word: ChatWord) {
  const name = sessionStore.get().peers.find((p) => p.id === to)?.name
  if (!name) return
  success()
  sendFun('word', t('to {name}: {word}', { name, word }), { to, word })
}
