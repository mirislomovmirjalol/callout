import { ArrowDown, MessageSquare, SendHorizontal, X } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { CHAT_MAX_CHARS, chatStore } from '@/lib/chat'
import type { ChatMessage } from '@/lib/protocol'
import { personColor } from '@/lib/person'
import { sendChat, sessionStore } from '@/lib/session'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

export const CHAT_INPUT_ID = 'chat-input'

const GROUP_MS = 5 * 60_000
const AT_BOTTOM_PX = 48
const URL_RE = /https?:\/\/[^\s<>"']+/gi

/** Text with http(s) links made clickable. Nothing is ever parsed as markup. */
function Linked({ text }: { text: string }) {
  const parts: Array<string | { href: string; label: string }> = []
  let last = 0
  for (const match of text.matchAll(URL_RE)) {
    const raw = match[0].replace(/[.,;:!?)\]]+$/, '')
    let url: URL | null = null
    try {
      url = new URL(raw)
    } catch {
      // not a link after all
    }
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) continue
    if (match.index > last) parts.push(text.slice(last, match.index))
    parts.push({ href: url.href, label: raw })
    last = match.index + raw.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return (
    <>
      {parts.map((part, i) =>
        typeof part === 'string' ? (
          <Fragment key={i}>{part}</Fragment>
        ) : (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
            {part.label}
          </a>
        ),
      )}
    </>
  )
}

interface Group {
  key: number
  from: string
  name: string
  color: number
  messages: ChatMessage[]
}

function group(messages: ChatMessage[], colorOf: (id: string) => number): Group[] {
  const out: Group[] = []
  for (const m of messages) {
    const last = out.at(-1)
    const prev = last?.messages.at(-1)
    if (last && prev && last.from === m.from && m.at - prev.at < GROUP_MS) last.messages.push(m)
    else out.push({ key: m.id, from: m.from, name: m.name, color: colorOf(m.from), messages: [m] })
  }
  return out
}

const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

interface ChatPanelProps {
  /** Esc in the input hands focus back to the page, and closes the panel where it is a drawer. */
  onEscape: () => void
  onClose?: () => void
  className?: string
}

export function ChatPanel({ onEscape, onClose, className }: ChatPanelProps) {
  const messages = useStore(chatStore, (s) => s.messages)
  const slowDown = useStore(chatStore, (s) => s.slowDown)
  const members = useStore(sessionStore, (s) => s.channels)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const [draft, setDraft] = useState('')
  const [missed, setMissed] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const seen = useRef(0)

  const colors = useMemo(() => new Map(members.flatMap((c) => c.members).map((m) => [m.id, m.color])), [members])
  const groups = useMemo(() => group(messages, (id) => colors.get(id) ?? 0), [messages, colors])

  const toBottom = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    atBottom.current = true
    setMissed(0)
  }

  useLayoutEffect(() => {
    const added = messages.length - seen.current
    seen.current = messages.length
    if (added <= 0) return
    const mine = messages.at(-1)?.from === selfId
    if (atBottom.current || mine) toBottom()
    else setMissed((n) => n + added)
  }, [messages, selfId])

  useEffect(toBottom, [])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_PX
    if (atBottom.current) setMissed(0)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    // The input keeps focus: sending is not the end of the conversation.
    if (sendChat(draft)) setDraft('')
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    event.currentTarget.blur()
    onEscape()
  }

  return (
    <section aria-label="Chat" className={cn('flex min-h-0 flex-col bg-surface', className)}>
      <header className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <h2 className="text-sm font-semibold">Chat</h2>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          Whole space
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="ml-1 grid size-8 cursor-pointer place-items-center rounded-control hover:bg-raised hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </span>
      </header>

      <div className="relative min-h-0 flex-1">
        <div ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-label="Messages" tabIndex={0} className="h-full overflow-y-auto px-4 py-3">
          {groups.length === 0 ? (
            <div className="grid h-full place-content-center justify-items-center gap-2 text-center">
              <MessageSquare className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium">No messages yet</p>
              <p className="max-w-[16rem] text-[13px] leading-snug text-muted-foreground">
                Type below and press Enter. Everyone in the space can read it, in every channel. Press T to jump here.
              </p>
            </div>
          ) : (
            <ul className="grid gap-3">
              {groups.map((g) => (
                <li key={g.key} className="grid gap-0.5" style={{ '--c': personColor(g.color) } as React.CSSProperties}>
                  <p className="flex items-center gap-2 text-[13px] font-semibold">
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: 'var(--c)' }} />
                    <span className="person-name truncate">{g.name}</span>
                    {g.from === selfId && <span className="font-normal text-muted-foreground">you</span>}
                    <time dateTime={new Date(g.messages[0].at).toISOString()} className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
                      {time(g.messages[0].at)}
                    </time>
                  </p>
                  {g.messages.map((m) => (
                    <p key={m.id} title={time(m.at)} className="group/msg relative pl-[18px] text-[14px] leading-snug break-words [overflow-wrap:anywhere] whitespace-pre-wrap">
                      <Linked text={m.text} />
                      <time dateTime={new Date(m.at).toISOString()} className="pointer-events-none absolute top-0 right-0 hidden rounded-sm bg-raised px-1 text-[11px] text-muted-foreground tabular-nums group-hover/msg:block">
                        {time(m.at)}
                      </time>
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </div>
        {missed > 0 && (
          <button
            type="button"
            onClick={toBottom}
            className="absolute bottom-2 left-1/2 inline-flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-control bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm"
          >
            <ArrowDown className="size-3.5" aria-hidden="true" />
            {missed === 1 ? 'New message' : `${missed} new messages`}
          </button>
        )}
      </div>

      <form onSubmit={submit} className="shrink-0 border-t p-3">
        <p role="status" className={cn('mb-2 text-xs text-warn', !slowDown && 'sr-only')}>
          {slowDown ? 'You are sending too fast. Wait a moment.' : ''}
        </p>
        <div className="flex gap-2">
          <input
            id={CHAT_INPUT_ID}
            value={draft}
            maxLength={CHAT_MAX_CHARS}
            autoComplete="off"
            enterKeyHint="send"
            aria-label="Message"
            placeholder="Message the space"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            className="h-11 min-w-0 flex-1 rounded-control border border-input bg-transparent px-3 text-base placeholder:text-muted-foreground hover:border-foreground/30 focus-visible:border-foreground focus-visible:outline-none md:text-sm"
          />
          <button
            type="submit"
            disabled={draft.trim() === ''}
            aria-label="Send"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-control bg-primary text-primary-foreground transition-opacity hover:opacity-85 disabled:cursor-default disabled:opacity-40"
          >
            <SendHorizontal className="size-4" />
          </button>
        </div>
        {draft.length > CHAT_MAX_CHARS - 80 && (
          <p className="mt-1.5 text-right text-xs text-muted-foreground tabular-nums">
            {draft.length}/{CHAT_MAX_CHARS}
          </p>
        )}
      </form>
    </section>
  )
}
