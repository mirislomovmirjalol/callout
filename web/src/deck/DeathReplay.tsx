// "How I died", full screen, once, half speed: the death clip when it arrives in time, else the map replay. A tap anywhere closes it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { clips, deck } from './client'
import { buildDeathClip, hasLive, startDeathBuffer } from './death-buffer'
import { gameOf } from './game-core'
import { SquadMap } from './SquadMap'
import type { SquadMember } from '@/lib/game-types'
import { createStore, useStore } from '@/lib/store'

/** How long to wait for the clip before showing the map instead. */
/** Without a path to replay, how long the death video may take to arrive before nothing is shown. */
export const CLIP_WAIT_MS = 15_000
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

/** The longest the overlay stays: an 8 s clip at half speed, and a little more. */
const MAX_MS = 25_000

/** My own path has at least two points: there is something to replay. */
function hasPath(squad: { me: boolean; trail: unknown[] }[]): boolean {
  return (squad.find((m) => m.me)?.trail.length ?? 0) > 1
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
  // The clip this phone cut from its own live stream; revoked when the next one is made.
  const ownUrl = useRef<string | null>(null)
  useEffect(() => startDeathBuffer(), [])

  // Alive to dead: start. Alive again or a new round: stop.
  useEffect(() => {
    const was = prev.current
    prev.current = alive
    if (alive === undefined) return
    if (alive) setView(null)
    // Only with something to show: my own path in the last few seconds (else the map replay would be an empty black screen).
    else if (was === true && on && game && game.ago <= 10 && (rec || hasPath(game.squad))) {
      // The map replay starts at once; the video takes the screen if it arrives while this is open.
      const at = Date.now()
      setView({ at, round: game.me.round, map: game.me.map, squad: game.squad, mode: hasPath(game.squad) ? 'map' : 'wait' })
      // With the live stream here, the clip is cut on this phone half a second from now: nothing to wait for.
      if (hasLive()) {
        void buildDeathClip().then((url) => {
          if (!url) return
          if (ownUrl.current) URL.revokeObjectURL(ownUrl.current)
          ownUrl.current = url
          setView((v) => (v && v.at === at && v.mode !== 'clip' ? { ...v, mode: 'clip', url } : v))
        })
      }
    }
  }, [alive]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setView((v) => (v && round !== undefined && round !== v.round ? null : v)), [round])
  useEffect(() => {
    if (!on) setView(null)
  }, [on])

  // The death video, when it arrives while this is open, replaces the map replay (or the hidden wait).
  useEffect(() => {
    if (!view || view.mode === 'clip' || !rec) return
    const c = items.find((x) => x.death && x.arrived >= view.at - 500)
    if (c) setView({ ...view, mode: 'clip', url: c.url })
  }, [view, items, rec])
  // Nothing to replay and no video in time: give up quietly (it will be in Moments).
  useEffect(() => {
    if (view?.mode !== 'wait') return
    const t = window.setTimeout(() => setView((v) => (v && v.mode === 'wait' ? null : v)), Math.max(0, CLIP_WAIT_MS - (Date.now() - view.at)))
    return () => clearTimeout(t)
  }, [view?.mode, view?.at]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => setView(null), [])
  // Never stuck: whatever happens (a video that will not play, a replay with nothing in it), it goes away.
  useEffect(() => {
    if (!view) return
    const t = window.setTimeout(close, MAX_MS)
    return () => clearTimeout(t)
  }, [view?.at]) // eslint-disable-line react-hooks/exhaustive-deps
  // A clip that has not started playing after 2 s (iPhone can refuse): the map replay instead, or nothing.
  useEffect(() => {
    if (view?.mode !== 'clip') return
    const t = window.setTimeout(() => {
      const v = document.querySelector<HTMLVideoElement>('.dr video')
      if (v && (v.paused || v.readyState < 2)) setView((x) => (x ? (hasPath(x.squad) ? { ...x, mode: 'map' } : null) : x))
    }, 2000)
    return () => clearTimeout(t)
  }, [view?.mode]) // eslint-disable-line react-hooks/exhaustive-deps
  // On the way out the last view stays for the fade.
  const [exit, setExit] = useState<View | null>(null)
  const last = useRef<View | null>(null)
  useEffect(() => {
    if (view) {
      last.current = view
      return
    }
    if (!last.current) return
    setExit(last.current)
    last.current = null
    const t = window.setTimeout(() => setExit(null), 220)
    return () => clearTimeout(t)
  }, [view])
  const shown = view ?? exit
  if (!shown) return null
  // While waiting with nothing to show, show nothing: never a black screen.
  if (shown.mode === 'wait' || (shown.mode === 'map' && !hasPath(shown.squad))) return null
  return (
    <div className={`dr${view ? '' : ' out'}`} role="dialog" aria-label="How you died" onClick={close}>
      {shown.mode === 'clip' && (
        <video
          src={shown.url}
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
      {shown.mode === 'map' && (
        <div className="dr-map">
          <SquadMap map={shown.map} squad={shown.squad} meAlive={false} replay={{ speed: 0.5, onDone: close }} />
        </div>
      )}
      <button type="button" className="dr-x" aria-label="Skip" onClick={(e) => { e.stopPropagation(); close() }}>
        Skip
      </button>
      <span className="dr-skip">Tap anywhere to skip</span>
    </div>
  )
}
