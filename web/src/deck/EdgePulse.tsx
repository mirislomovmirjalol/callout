// A soft glow around the screen edge that warns without a sound or a buzz: bomb, fire, smoke, round clock.
// Only opacity animates. Mounted once in DeckApp so it shows on every tab.
import { useEffect, useState } from 'react'
import { edgeCue, gameOf, type EdgeCue } from './game-core'
import { deck } from './client'
import { useStore } from '@/lib/store'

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
  if (cue.kind === 'none') return null
  return (
    <div className={`edge ${cue.kind}`} style={{ ['--p' as string]: `${cue.period}ms` } as React.CSSProperties} aria-hidden="true">
      <i className="glow" />
      {cue.hard && <i className="hard" />}
    </div>
  )
}
