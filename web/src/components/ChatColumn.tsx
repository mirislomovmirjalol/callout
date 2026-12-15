import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChatBody, CHAT_INPUT_ID } from '@/components/ChatPanel'
import { tray, trayState } from '@/components/tray/tray-store'
import { setChatVisible } from '@/lib/chat'
import { clamp, lerp, OPEN, reducedMotion, Spring } from '@/lib/spring'
import { CHAT_INSET, insetStage } from '@/lib/stage'
import { peekTravel } from '@/lib/travel'
import { createStore, useStore } from '@/lib/store'

/** 1200 and up: the chat column is always there. 900 to 1199: it comes and goes. Below: a tray. */
export type ChatMode = 'fixed' | 'toggle' | 'tray'
export const chatMode = (): ChatMode => (window.innerWidth >= 1200 ? 'fixed' : window.innerWidth >= 900 ? 'toggle' : 'tray')

const chatUi = createStore({ open: false })

export function toggleChat() {
  const mode = chatMode()
  if (mode === 'tray') tray.toggle('chat')
  else if (mode === 'fixed') focusChat()
  else chatUi.patch({ open: !chatUi.get().open })
}

/** T and Enter: open the chat wherever it lives and put the cursor in the message field. */
export function focusChat() {
  const mode = chatMode()
  if (mode === 'tray') {
    if (!trayState.get().open) tray.open('chat')
    return
  }
  if (mode === 'toggle') chatUi.patch({ open: true })
  window.requestAnimationFrame(() => document.getElementById(CHAT_INPUT_ID)?.focus())
}

/** The chat at the right edge of the room. No scrim: the room stays usable, and steps aside with a spring. */
export function ChatColumn() {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const open = useStore(chatUi, (s) => s.open)
  const fixed = width >= 1200
  const show = width >= 900 && (fixed || open)
  const [mounted, setMounted] = useState(show)
  const el = useRef<HTMLElement>(null)
  const xs = useRef<Spring | null>(null)
  const first = useRef(true)
  const arrived = useRef(peekTravel() !== null)
  const exit = useRef(0)
  if (!xs.current) xs.current = new Spring(show ? 0 : CHAT_INSET + 20, { ...OPEN, eps: 0.05 })

  useLayoutEffect(() => {
    const spring = xs.current!
    window.cancelAnimationFrame(exit.current)
    const paint = (x: number) => {
      const e = el.current
      if (!e) return
      if (reducedMotion()) {
        e.style.transform = ''
        e.style.opacity = String(clamp(1 - x / CHAT_INSET, 0, 1))
      } else e.style.transform = `translateX(${x}px)`
    }
    spring.on = paint
    if (show) {
      setMounted(true)
      if (first.current && arrived.current && !reducedMotion()) {
        // Arriving from Home: the card flies to a header whose place already counts the column, so the stage steps aside at once and the column slides in.
        spring.x = CHAT_INSET + 20
        void spring.to(0)
        insetStage(CHAT_INSET, true)
      } else if (first.current) {
        spring.set(0)
        insetStage(CHAT_INSET, true)
      } else {
        // The element mounts on the next render; start from off screen.
        spring.x = CHAT_INSET + 20
        void spring.to(0)
        insetStage(CHAT_INSET)
      }
    } else {
      insetStage(0, first.current)
      if (!mounted) {
        spring.set(CHAT_INSET + 20)
      } else if (reducedMotion()) {
        setMounted(false)
      } else {
        spring.stop()
        const x0 = spring.x
        const t0 = performance.now()
        const run = (now: number) => {
          const t = clamp((now - t0) / 140, 0, 1)
          paint(lerp(x0, CHAT_INSET + 20, t * t)) // leaving the screen: the one ease-in
          if (t < 1) exit.current = requestAnimationFrame(run)
          else setMounted(false)
        }
        exit.current = requestAnimationFrame(run)
      }
    }
    first.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show])

  // Put a freshly mounted column at the spring's position before it is painted.
  useLayoutEffect(() => {
    if (mounted) xs.current?.on?.(xs.current.x)
  }, [mounted])

  useEffect(() => {
    if (!show) return
    setChatVisible(true)
    return () => setChatVisible(false)
  }, [show])

  useEffect(() => () => insetStage(0, true), [])

  if (!mounted) return null
  return (
    <aside id="chat" ref={el} className={`show${fixed ? ' always' : ''}`} aria-label="Chat">
      <div className="t-head">
        <div className="t-title">Chat</div>
        <button className="close" type="button" aria-label="Close chat" onClick={() => chatUi.patch({ open: false })}>
          <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
            <path d="M10.5 10.5l9 9M19.5 10.5l-9 9" />
          </svg>
        </button>
      </div>
      <ChatBody inTray={false} onEscape={() => document.querySelector<HTMLElement>('.dbtn')?.focus()} />
    </aside>
  )
}
