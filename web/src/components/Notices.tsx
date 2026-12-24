import { useEffect, useRef, useState } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { chatStore } from '@/lib/room/chat'
import { noticeStore, noticeWho as whoOf, type Notice } from '@/lib/app/notices'
import { t } from '@/lib/i18n'
import { reducedMotion } from '@/lib/app/spring'
import '@/ui/screens/misc.css'

const SHOW_MS = 3000
const SHOW_ERROR_MS = 5000
const MAX_SHOWN = 3
const OUT = 'cubic-bezier(.23,1,.32,1)' // --ease-out: things arriving
const LEAVE = 'cubic-bezier(.55,0,.75,.2)' // --ease-in: things leaving

function NoticePill({ n, onGone }: { n: Notice; onGone: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = el.current
    if (!node) return
    const rm = reducedMotion()
    node.animate(rm ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateY(-12px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: rm ? 200 : 420, easing: OUT })
    const t = window.setTimeout(
      () => {
        const out = node.animate(rm ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-12px)', opacity: 0 }], {
          duration: rm ? 160 : 220,
          easing: LEAVE,
          fill: 'forwards',
        })
        out.onfinish = onGone
      },
      n.kind === 'error' ? SHOW_ERROR_MS : SHOW_MS,
    )
    return () => window.clearTimeout(t)
    // runs once per notice
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const who = whoOf(n)
  return (
    <div ref={el} className={`ms-notice${who && n.color !== undefined ? '' : ' ms-plain'}`}>
      {who && n.color !== undefined && <PersonCircle name={who} color={n.color} size={20} />}
      {!who && n.kind === 'error' && <span className="ms-dot" aria-hidden="true" />}
      <span className="ms-text">{n.kind === 'chat' ? n.text : t(n.text)}</span>
    </div>
  )
}

let peeking = 0
/** The room card shows new messages itself (ChatPeek.tsx): chat notices stay quiet while it is on screen. */
export function holdChatNotices(): () => void {
  peeking++
  return () => {
    peeking--
  }
}

/** Joined, left, message: small pills dropping from the top. Chat stays quiet while the chat (or the room card) shows it. */
export function Notices() {
  const [shown, setShown] = useState<Notice[]>([])
  useEffect(() => {
    let last = noticeStore.get().list.at(-1)?.id ?? 0
    return noticeStore.subscribe(() => {
      const fresh = noticeStore.get().list.filter((n) => n.id > last)
      if (fresh.length === 0) return
      last = fresh[fresh.length - 1].id
      const visible = fresh.filter((n) => !(n.kind === 'chat' && (chatStore.get().visible || peeking > 0) && !document.hidden))
      if (visible.length) setShown((s) => [...s, ...visible].slice(-MAX_SHOWN))
    })
  }, [])
  return (
    <div id="notices" role="status" aria-live="polite">
      {shown.map((n) => (
        <NoticePill key={n.id} n={n} onGone={() => setShown((s) => s.filter((x) => x.id !== n.id))} />
      ))}
    </div>
  )
}

/** Voice that is already connected keeps flowing. */
export function Reconnecting() {
  return (
    <div className="ms-reconnect" role="status">
      <div className="ms-reconnect-pill">
        <span className="ui-spin" aria-hidden="true" />
        <span>{t('Reconnecting…')}</span>
      </div>
    </div>
  )
}
