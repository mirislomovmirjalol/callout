import { useEffect, useRef, useState } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { chatStore } from '@/lib/chat'
import { noticeStore, type Notice } from '@/lib/notices'
import { reducedMotion } from '@/lib/spring'

const SHOW_MS = 3000
const SHOW_ERROR_MS = 5000
const MAX_SHOWN = 3
const OUT = 'cubic-bezier(.23,1,.32,1)'

/** Who a notice is about: "Malika joined", "Malika: hi", "You played Airhorn". */
function whoOf(n: Notice): string | null {
  if (n.kind === 'join') return n.text.replace(/ joined$/, '')
  if (n.kind === 'leave') return n.text.replace(/ left$/, '')
  if (n.kind === 'chat') return n.text.split(': ')[0]
  if (n.kind === 'sound') return n.text.split(' played ')[0]
  return null
}

function NoticePill({ n, onGone }: { n: Notice; onGone: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = el.current
    if (!node) return
    const rm = reducedMotion()
    node.animate(rm ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateY(-140%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: rm ? 200 : 420, easing: OUT })
    const t = window.setTimeout(
      () => {
        const out = node.animate(rm ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-140%)', opacity: 0 }], {
          duration: rm ? 160 : 220,
          easing: 'cubic-bezier(.4,0,1,1)',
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
    <div ref={el} className={`notice${who && n.color !== undefined ? '' : ' plain'}`}>
      {who && n.color !== undefined && <PersonCircle name={who} color={n.color} size={20} />}
      {!who && n.kind === 'error' && <span className="alert" aria-hidden="true" />}
      <span className="tx">{n.text}</span>
    </div>
  )
}

/** Joined, left, message: small pills dropping from the top. Chat stays quiet while the chat is on screen. */
export function Notices() {
  const [shown, setShown] = useState<Notice[]>([])
  useEffect(() => {
    let last = noticeStore.get().list.at(-1)?.id ?? 0
    return noticeStore.subscribe(() => {
      const fresh = noticeStore.get().list.filter((n) => n.id > last)
      if (fresh.length === 0) return
      last = fresh[fresh.length - 1].id
      const visible = fresh.filter((n) => !(n.kind === 'chat' && chatStore.get().visible && !document.hidden))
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
    <div className="reconnect" role="status">
      <div>
        <span className="pulse" aria-hidden="true" />
        <span>Reconnecting. Voice that is already connected keeps flowing.</span>
      </div>
    </div>
  )
}
