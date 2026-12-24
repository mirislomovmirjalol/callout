// The lines the chat tools leave: a quick word, a pick, a coin, the replay moment and the poll.
import './fun.css'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/Icon'
import { PersonCircle } from '@/components/PersonCircle'
import { chatPreview, chatStore, isMine, myId } from '@/lib/room/chat'
import { winners } from '@/lib/room/chat-core'
import { funStore } from '@/lib/room/fun'
import { t } from '@/lib/i18n'
import type { ChatMessage, PollVotes } from '@/lib/call/protocol'
import { sendVote, sessionStore } from '@/lib/call/session'
import { useStore } from '@/lib/app/store'
import { Sq } from '@/ui/kit'

interface LineProps {
  m: ChatMessage
  /** It arrived while the chat was open: it animates in. */
  fresh: boolean
}

const colorOf = (id: string | undefined, fallback = 0) => sessionStore.get().channels.flatMap((c) => c.members).find((p) => p.id === id)?.color ?? fallback

function Word({ m, fresh }: LineProps) {
  const d = m.d!
  // "{a} to {b}", with the two names in bold wherever the language puts them.
  const parts = t('{a} to {b}').split(/(\{a\}|\{b\})/)
  return (
    <p className="fun-sys" data-new={fresh || undefined}>
      <PersonCircle name={m.name} color={colorOf(m.from)} size={18} />
      {parts.map((part, i) =>
        part === '{a}' ? (
          <b key={i}>{isMine(m.from) ? t('You') : m.name}</b>
        ) : part === '{b}' ? (
          <b key={i}>{d.to && isMine(d.to) ? t('you') : d.toName}</b>
        ) : (
          <Fragment key={i}>{part.trim()}</Fragment>
        ),
      )}
      <span className="w">{d.word}</span>
    </p>
  )
}

function Pick({ m, fresh }: LineProps) {
  const d = m.d!
  // Not before the ring has stopped.
  const spinning = useStore(funStore, (s) => s.pick?.key === m.id && !s.pick.landed)
  return (
    <p className="fun-sys" data-new={fresh || undefined}>
      <Icon name="pick" size={16} stroke={2} />
      {t('Who entries?')}
      {spinning ? (
        <b aria-hidden="true">…</b>
      ) : (
        <>
          <PersonCircle name={d.toName ?? ''} color={colorOf(d.to, d.toColor)} size={18} />
          <b>{d.to && isMine(d.to) ? t('You') : d.toName}</b>
        </>
      )}
    </p>
  )
}

function Coin({ m, fresh }: LineProps) {
  return (
    <p className="fun-sys" data-new={fresh || undefined}>
      <Icon name="coin" size={16} stroke={2} />
      {t('Coin flip:')}
      <b>{m.d?.side === 'CT' ? t('CT side') : t('T side')}</b>
    </p>
  )
}

function Moment({ m, fresh }: LineProps) {
  return (
    <div className="fun-moment" data-new={fresh || undefined}>
      <Sq color="var(--indigo)" size="lg">
        <Icon name="replay" size={20} stroke={2} />
      </Sq>
      <p>
        {isMine(m.from) ? t('You replayed that') : t('{name} replayed that', { name: m.name })} <span>{t('{secs} s, for everyone', { secs: m.d?.secs ?? 8 })}</span>
      </p>
      <svg className="wv" viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 10C20 10 24 10 30 9S40 3 46 10S56 17 62 10S70 5 76 10S88 14 94 10S104 2 112 10S124 16 132 10S142 7 150 10S170 10 200 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </div>
  )
}

const RING = 2 * Math.PI * 11
const POLL_S = 15

function Poll({ m, fresh }: LineProps) {
  const endsAt = m.d?.endsAt ?? 0
  const [now, setNow] = useState(() => performance.now())
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000))
  const closed = endsAt <= now
  // To the next whole second left, until it closes by itself.
  useEffect(() => {
    if (closed) return
    const id = window.setTimeout(() => setNow(performance.now()), (endsAt - performance.now()) % 1000 || 1000)
    return () => window.clearTimeout(id)
  }, [endsAt, now, closed])

  const pending = useStore(chatStore, (s) => s.myVotes[m.id])
  const me = myId()
  let votes: PollVotes = m.d?.votes ?? [[], []]
  // My vote shows at once.
  if (pending !== undefined && me) {
    const s = sessionStore.get()
    votes = votes.map((side) => side.filter((v) => v.id !== me))
    votes[pending] = [...votes[pending], { id: me, name: s.name, color: colorOf(me) }]
  }
  const lit = closed ? winners(votes) : votes.map((side) => side.some((v) => isMine(v.id)))
  // Who was already in when this line was first drawn does not pop.
  const seen = useRef<Set<string> | null>(null)
  seen.current ??= new Set(votes.flatMap((side, i) => side.map((v) => `${i}${v.id}`)))
  const labels = [t('Eco'), t('Force')]

  return (
    <div className="fun-poll" role="group" aria-label={t('Eco or force?')} data-new={fresh || undefined} data-closed={closed || undefined}>
      <div className="fun-poll-h">
        <PersonCircle name={m.name} color={colorOf(m.from)} size={22} />
        <span className="by">{isMine(m.from) ? t('You ask') : t('{name} asks', { name: m.name })}</span>
        <span className="fun-timer" role="timer" aria-label={closed ? t('Closed') : t('{n} seconds left', { n: left })}>
          <svg viewBox="0 0 28 28" aria-hidden="true">
            <circle cx="14" cy="14" r="11" stroke="var(--tile-3)" />
            <circle className="t" cx="14" cy="14" r="11" stroke="var(--fg)" strokeLinecap="round" strokeDasharray={RING} strokeDashoffset={RING * (1 - Math.min(1, left / POLL_S))} opacity={closed ? 0 : 1} />
          </svg>
          {closed ? <Icon name="check" size={14} stroke={2.4} /> : left}
        </span>
      </div>
      <p className="fun-poll-q">{t('Eco or force?')}</p>
      {votes.map((side, i) => (
        <button key={i} type="button" className="fun-opt" aria-pressed={lit[i]} disabled={closed} onClick={() => sendVote(m.id, i)}>
          <span className="lb">{labels[i]}</span>
          <span className="vs">
            {side.map((v) => (
              <PersonCircle key={v.id} name={v.name} color={v.color} size={20} className={seen.current!.has(`${i}${v.id}`) ? undefined : 'new'} />
            ))}
          </span>
          <span className="n">{side.length}</span>
        </button>
      ))}
    </div>
  )
}

/** A kind this version does not know, or one without its data: the readable text. */
export default function FunLine({ m, fresh }: LineProps) {
  if (m.kind === 'poll') return <Poll m={m} fresh={fresh} />
  if (m.kind === 'coin') return <Coin m={m} fresh={fresh} />
  if (m.kind === 'replay') return <Moment m={m} fresh={fresh} />
  if (m.kind === 'word' && m.d) return <Word m={m} fresh={fresh} />
  if (m.kind === 'pick' && m.d) return <Pick m={m} fresh={fresh} />
  return <p className="fun-sys">{chatPreview(m)}</p>
}
