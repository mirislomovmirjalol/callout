// Chat sheet: read the room's messages and send one. The PC sends it, so it shows up when the PC echoes it back.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { command, deck, setChatOpen } from './client'
import { Circle } from './ui'
import { Icon } from './icons'
import { success } from '@/lib/haptics'
import { useStore } from '@/lib/store'
import type { ChatMessage } from '@/lib/protocol'

const hhmm = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

interface Group {
  key: string
  from: string
  name: string
  color: number
  at: number
  texts: Array<{ id: number; text: string }>
}

function group(msgs: ChatMessage[], colorFor: (m: ChatMessage) => number): Group[] {
  const out: Group[] = []
  for (const m of msgs) {
    const last = out[out.length - 1]
    if (last && last.from === m.from && m.at - last.at < 120_000) {
      last.texts.push({ id: m.id, text: m.text })
      last.at = m.at
    } else out.push({ key: String(m.id), from: m.from, name: m.name, color: colorFor(m), at: m.at, texts: [{ id: m.id, text: m.text }] })
  }
  return out
}

/** Mounted only while the chat sheet is open, so being mounted means being read. */
export function ChatPanel() {
  const active = true
  const chat = useStore(deck, (s) => s.chat)
  const state = useStore(deck, (s) => s.state)
  const [text, setText] = useState('')
  const [sent, setSent] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  // Only messages that arrive while the tab is open animate in.
  const baseline = useRef(chat.at(-1)?.id ?? 0)
  if (!active) baseline.current = chat.at(-1)?.id ?? 0

  useEffect(() => {
    setChatOpen(active)
    return () => setChatOpen(false)
  }, [active])

  const colors = new Map(state?.channels.flatMap((c) => c.people).map((p) => [p.id, p.color]) ?? [])
  const groups = group(chat, (m) => colors.get(m.from) ?? Math.abs([...m.name].reduce((h, c) => h * 31 + c.charCodeAt(0), 7)))

  useLayoutEffect(() => {
    const el = list.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [chat.length, active, sent])

  const send = () => {
    const t = text.trim()
    if (!t) return
    if (command({ action: 'chat', args: { text: t.slice(0, 300) } })) {
      success()
      setText('')
      stick.current = true
      setSent((n) => n + 1)
    }
  }

  return (
    <div className="chatbox">
      <div
        ref={list}
        className="msgs"
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {groups.length === 0 && <p className="empty">No messages yet. Say something to the room.</p>}
        {groups.map((g) => (
          <div key={g.key} className={`mg${Number(g.key) > baseline.current ? ' new' : ''}`}>
            <Circle color={g.color} size={28} />
            <div>
              <div className="mn">
                {g.from === state?.selfId ? 'You' : g.name}
                <span className="num">{hhmm(g.at)}</span>
              </div>
              {g.texts.map((t) => (
                <div key={t.id} className={`mt${t.id > baseline.current && Number(g.key) <= baseline.current ? ' new' : ''}`}>
                  {t.text}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <div className="chat-in">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message"
            aria-label="Message"
            maxLength={300}
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
          />
          <button type="submit" className={`send${text.trim() ? ' on' : ''}`} aria-label="Send" tabIndex={text.trim() ? 0 : -1}>
            <Icon name="send" size={20} sw={2.2} />
          </button>
        </div>
      </form>
    </div>
  )
}
