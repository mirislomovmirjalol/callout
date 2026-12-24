import '@/ui/screens/chat.css'
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { CHAT_MAX_CHARS, chatPreview, chatStore, isMine, setChatVisible } from '@/lib/room/chat'
import type { Pending } from '@/lib/room/chat-core'
import type { ChatMessage } from '@/lib/call/protocol'
import { retryChat, sendChat, sessionStore } from '@/lib/call/session'
import { createStore, useStore } from '@/lib/app/store'
import { success } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { CHAT_INPUT_ID } from '@/lib/room/panel'
import { cn } from '@/lib/app/utils'
import { Sq } from '@/ui/kit'

// The chat tools are loaded when there is something of theirs to show.
const FunLine = lazy(() => import('@/components/fun/FunLine'))
const FunMenu = lazy(() => import('@/components/fun/FunMenu'))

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

/** A message, or one of mine the server has not shown back yet (`id` 0, with a state). */
type Line = ChatMessage & { state?: Pending['state'] }

interface Group {
  key: string | number
  mine: boolean
  lines: Line[]
}

/** The same line keeps its key from "sending" to sent, so it turns solid in place. */
const keyOf = (m: Line) => m.cid ?? m.id

/** Typed text groups by sender; a chat tool's line stands alone. */
function group(lines: Line[]): Group[] {
  const out: Group[] = []
  for (const m of lines) {
    const mine = isMine(m.from)
    const last = out.at(-1)
    const prev = last?.lines.at(-1)
    if (last && prev && !prev.kind && !m.kind && (mine ? last.mine : prev.from === m.from) && m.at - prev.at < GROUP_MS) last.lines.push(m)
    else out.push({ key: keyOf(m), mine, lines: [m] })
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
  const outbox = useStore(chatStore, (s) => s.outbox)
  const slowDown = useStore(chatStore, (s) => s.slowDown)
  const members = useStore(sessionStore, (s) => s.channels)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const draft = useStore(draftStore, (s) => s.text)
  const setDraft = (text: string) => draftStore.patch({ text })
  const [missed, setMissed] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const seen = useRef({ lines: 0, last: 0, waiting: 0 })
  const [menu, setMenu] = useState<{ open: boolean; byKey: boolean } | null>(null)
  const plus = useRef<HTMLButtonElement>(null)
  // Only messages that arrive while this is open animate in; the history that was already there does not.
  const baseline = useRef(messages.at(-1)?.id ?? 0)

  // In the tray the chat is on screen for as long as this body is mounted.
  useEffect(() => {
    if (!inTray) return
    setChatVisible(true)
    return () => setChatVisible(false)
  }, [inTray])

  const colors = useMemo(() => new Map(members.flatMap((c) => c.members).map((m) => [m.id, m.color])), [members])
  const name = useStore(sessionStore, (s) => s.name)
  const lines = useMemo<Line[]>(
    () => [...messages, ...outbox.map((p) => ({ id: 0, from: selfId ?? '', name, text: p.text, at: p.at, cid: p.cid, state: p.state }))],
    [messages, outbox, selfId, name],
  )
  const groups = useMemo(() => group(lines), [lines])
  const isNew = (m: Line) => m.id === 0 || m.id > baseline.current

  const toBottom = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    atBottom.current = true
    setMissed(0)
  }

  useLayoutEffect(() => {
    const before = seen.current
    const last = messages.at(-1)
    seen.current = { lines: lines.length, last: last?.id ?? 0, waiting: outbox.length }
    const added = lines.length - before.lines
    const mine = outbox.length > before.waiting || (!!last && last.id !== before.last && isMine(last.from))
    // Nothing new, but a line may have grown ("Not sent"): stay at the end if that is where you were.
    if (added <= 0) {
      if (atBottom.current) toBottom()
    } else if (atBottom.current || mine) toBottom()
    else setMissed((n) => n + added)
  }, [lines, messages, outbox])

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

  const closeMenu = useCallback((refocus: boolean) => {
    setMenu((m) => (m ? { ...m, open: false } : m))
    if (refocus) plus.current?.focus()
  }, [])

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
  const toggleMenu = (e: MouseEvent) => {
    // Opened with a key: at once, and the focus goes into it.
    const byKey = e.detail === 0
    setMenu((m) => ({ open: !m?.open, byKey }))
  }

  const bubble = (m: Line) => (
    <Fragment key={keyOf(m)}>
      <div
        className="rm-bubble ui-text"
        data-new={isNew(m) || undefined}
        data-state={m.state ?? 'sent'}
        title={time(m.at)}
        onClick={m.state === 'failed' ? () => retryChat(m.cid!) : undefined}
      >
        {m.cid && (
          <span className="st" aria-hidden="true">
            <Icon name={m.state === 'failed' ? 'info' : 'crickets'} size={m.state === 'failed' ? 16 : 14} stroke={2} />
          </span>
        )}
        <Linked text={m.text} />
        {m.state === 'sending' && <span className="ui-sr">{t('Sending')}</span>}
      </div>
      {m.state === 'failed' && (
        <button type="button" className="rm-retry" onClick={() => retryChat(m.cid!)}>
          {t('Not sent. Tap to retry')}
        </button>
      )}
    </Fragment>
  )

  const draw = (g: Group) => {
    const m = g.lines[0]
    if (m.kind) {
      return (
        <Suspense key={g.key} fallback={<p className="fun-sys">{chatPreview(m)}</p>}>
          <FunLine m={m} fresh={isNew(m)} />
        </Suspense>
      )
    }
    if (g.mine) {
      return (
        <div key={g.key} className="rm-mg" data-mine="">
          {g.lines.map(bubble)}
        </div>
      )
    }
    return (
      <div key={g.key} className="rm-mg" data-new={isNew(m) || undefined}>
        <PersonCircle name={m.name} color={colors.get(m.from) ?? 0} size={28} />
        <p className="rm-mg-head">
          <span>{m.name}</span>
          <time dateTime={new Date(m.at).toISOString()}>{time(m.at)}</time>
        </p>
        {g.lines.map((line) => (
          <div key={keyOf(line)} className="rm-bubble ui-text" data-new={(isNew(line) && !isNew(m)) || undefined} title={time(line.at)}>
            <Linked text={line.text} />
          </div>
        ))}
      </div>
    )
  }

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
            groups.map(draw)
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
        {menu && (
          <Suspense fallback={null}>
            <FunMenu open={menu.open} byKey={menu.byKey} inTray={inTray} onClose={closeMenu} />
          </Suspense>
        )}
        <button ref={plus} type="button" className="rm-plus" aria-label={t('Poll, pick a player, flip a coin')} aria-haspopup="menu" aria-expanded={menu?.open ?? false} onClick={toggleMenu}>
          <Icon name="plus" size={22} stroke={2} />
        </button>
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
