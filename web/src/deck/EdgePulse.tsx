// A soft glow around the screen edge that warns without a sound or a buzz: bomb, fire, smoke, round clock.
// Only opacity animates. Mounted once in DeckApp so it shows on every tab.
import './media.css'
import { useEffect, useState, type CSSProperties } from 'react'
import { edgeCue, gameOf, type EdgeCue } from './game-core'
import { deck } from './client'
import { useStore } from '@/lib/app/store'

export function EdgePulse() {
  const st = useStore(deck, (s) => s.state)
  const game = gameOf(st)
  const fresh = !!game && game.ago <= 10
  const [cue, setCue] = useState<EdgeCue>({ kind: 'none', period: 1000, hard: false })
  useEffect(() => {
    if (!game || !fresh) {
      setCue((c) => (c.kind === 'none' ? c : { kind: 'none', period: 1000, hard: false }))
      return
    }
    const run = () => {
      const next = edgeCue(game, Date.now())
      setCue((c) => (c.kind === next.kind && c.period === next.period && c.hard === next.hard ? c : next))
    }
    run()
    const id = window.setInterval(run, 100)
    return () => clearInterval(id)
  }, [game, fresh])
  // The glow fades in and out instead of switching: the last cue stays for the fade.
  const [held, setHeld] = useState(cue)
  const off = cue.kind === 'none'
  useEffect(() => {
    if (!off) {
      setHeld(cue)
      return
    }
    const t = window.setTimeout(() => setHeld((h) => (h.kind === 'none' ? h : { ...h, kind: 'none' })), 320)
    return () => clearTimeout(t)
  }, [cue, off])
  if (held.kind === 'none') return null
  return (
    <div className={`edge ${held.kind}${off ? ' out' : ''}`} style={{ '--p': `${held.period}ms` } as CSSProperties} aria-hidden="true">
      <i className="glow" />
      {held.hard && !off && <i className="hard" />}
    </div>
  )
}
