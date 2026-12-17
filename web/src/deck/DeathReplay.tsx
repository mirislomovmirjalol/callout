// "How I died", full screen, once, half speed: the death clip when it arrives in time, else the map replay. A tap anywhere closes it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { clips, deck } from './client'
import { gameOf } from './game-core'
import { SquadMap } from './SquadMap'
import type { SquadMember } from '@/lib/game-types'
import { createStore, useStore } from '@/lib/store'

/** How long to wait for the clip before showing the map instead. */
export const CLIP_WAIT_MS = 4500
const KEY = 'callout.deck.showDeath'

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}

/** The "Show my death" setting, on by default, kept on this phone. */
export const showDeath = createStore<{ on: boolean }>({ on: read() })
export function setShowDeath(on: boolean) {
  showDeath.set({ on })
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // not saved, still applied
  }
}

interface View {
  at: number
  round: number
  map: string
  squad: SquadMember[]
  mode: 'wait' | 'clip' | 'map'
  url?: string
}

export function DeathReplay() {
  const game = gameOf(useStore(deck, (s) => s.state))
  const rec = useStore(deck, (s) => !!s.state?.rec)
  const items = useStore(clips, (s) => s.items)
  // Set in the PC's Moments settings.
  const on = useStore(deck, (s) => s.state?.deathReplay !== false)
  const [view, setView] = useState<View | null>(null)
  const prev = useRef<boolean | undefined>(undefined)
  const alive = game?.me.alive
  const round = game?.me.round

  // Alive to dead: start. Alive again or a new round: stop.
  useEffect(() => {
    const was = prev.current
    prev.current = alive
    if (alive === undefined) return
    if (alive) setView(null)
    else if (was === true && on && game && game.ago <= 10) {
      setView({ at: Date.now(), round: game.me.round, map: game.me.map, squad: game.squad, mode: rec ? 'wait' : 'map' })
    }
  }, [alive]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setView((v) => (v && round !== undefined && round !== v.round ? null : v)), [round])
  useEffect(() => {
    if (!on) setView(null)
  }, [on])

  // Waiting for the clip: take it when it comes, give up after a few seconds.
  useEffect(() => {
    if (view?.mode !== 'wait') return
    const c = items.find((x) => x.death && x.arrived >= view.at - 500)
    if (c) {
      setView({ ...view, mode: 'clip', url: c.url })
      return
    }
    const t = window.setTimeout(() => setView((v) => (v && v.mode === 'wait' ? { ...v, mode: 'map' } : v)), CLIP_WAIT_MS - (Date.now() - view.at))
    return () => clearTimeout(t)
  }, [view, items])

  const close = useCallback(() => setView(null), [])
  if (!view) return null
  return (
    <div className="dr" role="dialog" aria-label="How you died" onClick={close}>
      {view.mode === 'clip' && (
        <video
          src={view.url}
          autoPlay
          muted
          playsInline
          controls={false}
          onLoadedMetadata={(e) => (e.currentTarget.playbackRate = 0.5)}
          onPlay={(e) => (e.currentTarget.playbackRate = 0.5)}
          onEnded={close}
          onError={close}
        />
      )}
      {view.mode === 'map' && (
        <div className="dr-map">
          <SquadMap map={view.map} squad={view.squad} meAlive={false} replay={{ speed: 0.5, onDone: close }} />
        </div>
      )}
      {view.mode === 'wait' && <span className="dr-wait">Getting your death…</span>}
      <span className="dr-skip">Tap to skip</span>
    </div>
  )
}
