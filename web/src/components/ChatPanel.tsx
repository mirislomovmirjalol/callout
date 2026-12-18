import '@/ui/screens/chat.css'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { CHAT_MAX_CHARS, chatStore, setChatVisible } from '@/lib/chat'
import type { ChatMessage } from '@/lib/protocol'
import { sendChat, sessionStore } from '@/lib/session'
import { createStore, useStore } from '@/lib/store'
import { success } from '@/lib/haptics'
import { t } from '@/lib/i18n'
import { CHAT_INPUT_ID } from '@/lib/panel'
import { cn } from '@/lib/utils'
import { Sq } from '@/ui/kit'

/** What you typed and where you were reading outlive the panel: a window that changes layout swaps the tray for the
 *  side panel (or back), and the new one must come up as the old one was. */
const draftStore = createStore({ text: '' })
let savedScroll: number | null = null
export const resetChatDraft = () => {
  draftStore.patch({ text: '' })
  savedScroll = null
}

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
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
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

/** The reader's own locale decides 12 or 24 hour. */
const timeFmt = new Intl.DateTimeFormat(navigator.languages?.[0] || undefined, { hour: 'numeric', minute: '2-digit' })
const time = (at: number) => timeFmt.format(at)

interface ChatBodyProps {
  /** Esc in the input hands focus back to the page. In the tray Esc is left to the tray, which closes. */
  onEscape?: () => void
  inTray?: boolean
}

/** The messages and the input. Used in the chat column and, on a phone, in the tray. */
export function ChatBody({ onEscape, inTray = true }: ChatBodyProps) {
  const messages = useStore(chatStore, (s) => s.messages)
  const slowDown = useStore(chatStore, (s) => s.slowDown)
  const members = useStore(sessionStore, (s) => s.channels)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const draft = useStore(draftStore, (s) => s.text)
  const setDraft = (text: string) => draftStore.patch({ text })
  const [missed, setMissed] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const seen = useRef(0)
  // Only messages that arrive while this is open animate in; the history that was already there does not.
  const baseline = useRef(messages.at(-1)?.id ?? 0)

  // In the tray the chat is on screen for as long as this body is mounted.
  useEffect(() => {
    if (!inTray) return
    setChatVisible(true)
    return () => setChatVisible(false)
  }, [inTray])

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

  // Back where you were reading, or at the end.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && savedScroll !== null) {
      el.scrollTop = savedScroll
      atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_PX
    } else toBottom()
  }, [])

  // The keyboard or a resized window takes height away: the newest message stays in view.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_BOTTOM_PX
    savedScroll = atBottom.current ? null : el.scrollTop
    if (atBottom.current) setMissed(0)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    // The input keeps focus: sending is not the end of the conversation.
    if (sendChat(draft)) {
      success()
      setDraft('')
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || inTray) return
    event.stopPropagation()
    event.currentTarget.blur()
    onEscape?.()
  }

  const has = draft.trim() !== ''

  return (
    <div className="chat" data-tray={inTray || undefined}>
      <div className="rm-msgs-wrap">
        <div ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-label={t('Messages')} tabIndex={0} className="rm-msgs" data-empty={groups.length === 0 || undefined}>
          {groups.length === 0 ? (
            <div className="ui-empty">
              <Sq icon="chat" color="var(--accent)" size="xl" />
              <h3>{t('No messages yet')}</h3>
              <p>{t('Everyone in the room can read it.')}</p>
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.key} className="rm-mg" data-mine={g.from === selfId || undefined} data-new={g.key > baseline.current || undefined} data-ink={g.color % 10 === 8 ? 'graphite' : undefined} style={{ '--c': `var(--person-${g.color % 10})` } as CSSProperties}>
                <PersonCircle name={g.name} color={g.color} size={28} />
                <div className="rm-mg-body">
                  <div className="rm-mg-head">
                    <span>{g.from === selfId ? t('You') : g.name}</span>
                    <time dateTime={new Date(g.messages[0].at).toISOString()}>{time(g.messages[0].at)}</time>
                  </div>
                  {g.messages.map((m) => (
                    <div key={m.id} className="rm-bubble ui-text" data-new={(m.id > baseline.current && g.key <= baseline.current) || undefined} title={time(m.at)}>
                      <Linked text={m.text} />
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
        {missed > 0 && (
          <button type="button" className="rm-missed" onClick={toBottom}>
            <Icon name="chevd" size={16} stroke={2} />
            {missed === 1 ? t('New message') : t('{n} new messages', { n: missed })}
          </button>
        )}
      </div>

      <p role="status" className={slowDown ? 'rm-chat-note' : 'ui-sr'}>
        {slowDown ? t('You are sending too fast. Wait a moment.') : ''}
      </p>
      <form onSubmit={submit} className="rm-chat-form">
        <div className="chat-in">
          <input
            id={CHAT_INPUT_ID}
            type="text"
            value={draft}
            maxLength={CHAT_MAX_CHARS}
            autoComplete="off"
            enterKeyHint="send"
            aria-label={t('Message')}
            placeholder={t('Message')}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="submit" className={cn('send', has && 'on')} aria-label={t('Send')} tabIndex={has ? 0 : -1} disabled={!has}>
            <Icon name="send" size={20} stroke={2} />
          </button>
        </div>
        {draft.length > CHAT_MAX_CHARS - 80 && (
          <p className="rm-chat-count ui-num">
            {draft.length}/{CHAT_MAX_CHARS}
          </p>
        )}
      </form>
    </div>
  )
}
