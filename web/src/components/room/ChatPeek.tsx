// A new message while the chat is closed (SPEC-room-v2, Room): a glass pill in the room card's lower band for 4
// seconds, with the sender's circle, name and text. A tap opens the chat. While the card is there the top notice for
// chat stays quiet (Notices.tsx), so a message shows once. It only reads the chat store. Styles: cards.css (.rc-peek).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { holdChatNotices } from '@/components/Notices'
import { PersonCircle } from '@/components/PersonCircle'
import { tray } from '@/components/tray/tray-store'
import { chatPreview, chatStore } from '@/lib/room/chat'
import { t } from '@/lib/i18n'
import { panelStore, panelWanted } from '@/lib/room/panel'
import { sessionStore } from '@/lib/call/session-state'
import { reducedMotion } from '@/lib/app/spring'

const SHOW_MS = 4000
const OUT = 'cubic-bezier(.23,1,.32,1)'

interface Peek {
  name: string
  color: number
  text: string
}

function openChat() {
  if (panelWanted()) panelStore.patch({ open: true, tab: 'chat' })
  else tray.open('chat')
}

export function ChatPeek() {
  const [peek, setPeek] = useState<Peek | null>(null)
  const [out, setOut] = useState(false)
  const el = useRef<HTMLButtonElement>(null)
  const shown = useRef(false)

  useEffect(() => {
    const release = holdChatNotices()
    let timer = 0
    // The unread count only grows for somebody else's new message while the chat is closed; history after a
    // reconnect resets it, so old messages never show here.
    let unread = chatStore.get().unread
    const stop = chatStore.subscribe(() => {
      const s = chatStore.get()
      const grew = s.unread > unread
      unread = s.unread
      if (s.visible) {
        window.clearTimeout(timer)
        setPeek(null)
        return
      }
      const m = grew ? s.messages.at(-1) : undefined
      if (!m) return
      setOut(false)
      setPeek({ name: m.name, color: sessionStore.get().peers.find((p) => p.id === m.from)?.color ?? 0, text: chatPreview(m) })
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setOut(true), SHOW_MS)
    })
    return () => {
      release()
      stop()
      window.clearTimeout(timer)
    }
  }, [])

  // In: it rises 8 px into the band. A second message while it shows only changes the words.
  useLayoutEffect(() => {
    const node = el.current
    if (!peek) {
      shown.current = false
      return
    }
    if (shown.current || !node) return
    shown.current = true
    node.animate(reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: reducedMotion() ? 200 : 260, easing: OUT })
  }, [peek])

  // Out: the same way down, a little faster, then it is gone.
  useEffect(() => {
    const node = el.current
    if (!out || !node) return
    const a = node.animate(reducedMotion() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(8px)' }], { duration: 200, easing: OUT, fill: 'forwards' })
    a.onfinish = () => setPeek(null)
    return () => a.cancel()
  }, [out])

  if (!peek) return null
  return (
    <button
      ref={el}
      type="button"
      className="rc-peek"
      data-out={out || undefined}
      inert={out}
      aria-label={t('New message. Open chat')}
      onClick={() => {
        setPeek(null)
        openChat()
      }}
    >
      <PersonCircle name={peek.name} color={peek.color} size={22} />
      <b>{peek.name}</b>
      <span>{peek.text}</span>
    </button>
  )
}
