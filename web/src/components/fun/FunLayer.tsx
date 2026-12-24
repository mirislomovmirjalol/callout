// Drawn over the people (SPEC-room-v2, Fun in the chat): the row of quick words above a circle, the word that pops
// over somebody for two seconds, and the ring that hops between circles and stops on one. It hangs off <body> in
// screen coordinates, so nothing in the room clips it or moves for it. No layout in the room changes.
import './fun.css'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { sendWord } from '@/components/fun/words'
import { PersonCircle } from '@/components/PersonCircle'
import { myId } from '@/lib/room/chat'
import { CHAT_WORDS, hopMs, pickHops } from '@/lib/room/chat-core'
import { closeWords, endPick, funStore, landPick, type Pop } from '@/lib/room/fun'
import { t } from '@/lib/i18n'
import { sessionStore } from '@/lib/call/session-state'
import { reducedMotion } from '@/lib/app/spring'
import { useStore } from '@/lib/app/store'

const circleOf = (id: string) => document.querySelector<HTMLElement>(`.people .person[data-p="${id === myId() ? 'self' : CSS.escape(id)}"]:not(.leaving) .pc`)
const colorOf = (id: string) => sessionStore.get().channels.flatMap((c) => c.members).find((m) => m.id === id)?.color ?? 0

/** Draws again when the circles may have moved. */
function useMoves() {
  const [, set] = useState(0)
  useEffect(() => {
    const again = () => set((n) => n + 1)
    window.addEventListener('resize', again)
    document.addEventListener('scroll', again, true)
    // People coming and going glide for a moment.
    const stop = sessionStore.subscribe(() => requestAnimationFrame(again))
    return () => {
      window.removeEventListener('resize', again)
      document.removeEventListener('scroll', again, true)
      stop()
    }
  }, [])
}

function Words({ id }: { id: string }) {
  const box = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = box.current
    const circle = circleOf(id)
    if (!el || !circle) return closeWords()
    const r = circle.getBoundingClientRect()
    const half = el.offsetWidth / 2
    el.style.left = `${Math.min(window.innerWidth - half - 8, Math.max(half + 8, r.left + r.width / 2))}px`
    // Above the circle; under it when there is no room above.
    const under = r.top - 10 - el.offsetHeight < 8
    el.toggleAttribute('data-under', under)
    el.style.top = `${under ? r.bottom + 10 : r.top - 10}px`
  })

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) closeWords()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      closeWords()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', closeWords)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', closeWords)
    }
  }, [])

  const name = sessionStore.get().peers.find((p) => p.id === id)?.name ?? ''
  return (
    <div ref={box} className="fun-words" role="menu" aria-label={t('Quick words for {name}', { name })}>
      {CHAT_WORDS.map((word) => (
        <button
          key={word}
          type="button"
          role="menuitem"
          onClick={() => {
            closeWords()
            sendWord(id, word)
          }}
        >
          {word}
        </button>
      ))}
    </div>
  )
}

function Popped({ pop, stack }: { pop: Pop; stack: number }) {
  const circle = circleOf(pop.to)
  if (!circle) return null
  const r = circle.getBoundingClientRect()
  return (
    <div className="fun-react" style={{ left: r.left + r.width / 2 + stack * 18, top: r.top - 6 - stack * 6 }}>
      <PersonCircle name={pop.fromName} color={colorOf(pop.from)} size={26} />
      <span>{pop.word}</span>
    </div>
  )
}

const PAD = 7

function Pick({ id, to }: { id: number; to: string }) {
  const ring = useRef<HTMLDivElement>(null)
  const [done, setDone] = useState(false)

  const spot = (target: string) => {
    const r = circleOf(target)?.getBoundingClientRect()
    return r ? { left: r.left - PAD, top: r.top - PAD, size: r.width + PAD * 2 } : null
  }

  useEffect(() => {
    const el = ring.current
    const ids = [...document.querySelectorAll<HTMLElement>('.people .person:not(.leaving)')].map((p) => (p.dataset.p === 'self' ? (myId() ?? '') : p.dataset.p!))
    let timer = 0
    const hops = reducedMotion() ? (ids.includes(to) ? [to] : []) : pickHops(ids, to, Math.floor(Math.random() * ids.length))
    // Somebody in another channel: there is no circle to stop on.
    if (!el || hops.length === 0) {
      landPick(id)
      endPick(id)
      return
    }
    const step = (i: number) => {
      const s = spot(hops[i])
      const dur = hopMs(i, hops.length)
      if (s) {
        el.style.transitionDuration = i ? `${dur}ms, ${dur}ms, 160ms` : '0ms, 0ms, 160ms'
        Object.assign(el.style, { left: `${s.left}px`, top: `${s.top}px`, width: `${s.size}px`, height: `${s.size}px` })
        el.dataset.show = ''
      }
      if (i < hops.length - 1) timer = window.setTimeout(() => step(i + 1), dur)
      else
        timer = window.setTimeout(() => {
          setDone(true)
          landPick(id)
          timer = window.setTimeout(() => {
            el.dataset.out = ''
            timer = window.setTimeout(() => endPick(id), 200)
          }, 2600)
        }, dur)
    }
    step(0)
    return () => window.clearTimeout(timer)
  }, [id, to])

  const s = done ? spot(to) : null
  return (
    <>
      <div ref={ring} className="fun-ring" aria-hidden="true" />
      {s && (
        <div className="fun-chip" role="status" style={{ left: s.left + s.size / 2, top: s.top - 6 }}>
          {to === myId() ? t('You go first') : t('Goes first')}
        </div>
      )}
    </>
  )
}

export default function FunLayer() {
  const words = useStore(funStore, (s) => s.words)
  const pops = useStore(funStore, (s) => s.pops)
  const pick = useStore(funStore, (s) => s.pick)
  useMoves()
  return createPortal(
    <div className="fun-layer">
      {pops.map((pop, i) => (
        <Popped key={pop.key} pop={pop} stack={pops.slice(0, i).filter((p) => p.to === pop.to).length} />
      ))}
      {pick && <Pick key={pick.key} id={pick.key} to={pick.to} />}
      {words && <Words key={words} id={words} />}
    </div>,
    // Inside #shift, so the layer's z-index sits under the tray and its scrim: an open chat sheet covers the circles.
    document.getElementById('shift') ?? document.body,
  )
}
