// Plans on the Game tab: my PC's plans for this map as big chips, one tap puts a plan on everybody's screen. Under them,
// my job in the plan on screen. PlanBoard is that plan over the Game tab when somebody shows it, my role bright; it goes
// away when the round starts.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Board } from '@/components/tactics/Board'
import { JobLines } from '@/components/tactics/Job'
import { NadeIcon } from '@/components/tactics/NadeIcon'
import { showPlan, useMapPlans, usePlanMap, useShownPlan } from '@/components/tactics/plan-state'
import { select } from '@/lib/app/haptics'
import type { DeckGameState } from '@/lib/game/game-types'
import { num, t } from '@/lib/i18n'
import { buyTotal, roleOf, ROLE_COLORS, type Role, type Who } from '@/lib/game/playbook-core'
import type { DeckState } from '@/lib/phone/deck-protocol'
import { useStore } from '@/lib/app/store'
import { plans } from '@/lib/game/tactics'
import { IconButton } from '@/ui/kit'
import { deck } from './client'
import { gameOf } from './game-core'
import { Icon } from './icons'
import { mapFor } from './maps'

export const isFreeze = (game: DeckGameState) => game.clock?.phase === 'freeze' || game.me.roundPhase === 'freezetime'

/** The people in the room, from the PC's snapshot: who plays what in a shown plan. */
function deckPeople(st: DeckState | null): Who[] {
  const seen = new Set<string>()
  return (st?.channels ?? []).flatMap((c) => c.people).filter((p) => !seen.has(p.id) && seen.add(p.id)).map((p) => ({ id: p.id, n: p.name }))
}
export function useDeckPeople(): Who[] {
  const channels = useStore(deck, (s) => s.state?.channels)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => deckPeople(deck.get().state), [channels])
}

/** How long "my role" stays on the Game tab after a plan was shown. */
const ROLE_MS = 120_000
/** A plan shown in the middle of a round covers the game only this long. */
const LIVE_MS = 15_000

const Side = ({ ct }: { ct: boolean }) => (
  <span className="pl-side" data-ct={ct || undefined}>
    {ct ? 'CT' : 'T'}
  </span>
)

/** My role in one look: its colour and name, what I throw, what I buy. */
function RoleLine({ role }: { role: Role }) {
  const total = buyTotal(role)
  return (
    <>
      <span className="g-role-h">
        <i style={{ '--rc': ROLE_COLORS[role.c % ROLE_COLORS.length] } as CSSProperties} />
        <b>{role.n}</b>
        {total > 0 && (
          <span className="num">
            {t('Buy')} ${num(total)}
          </span>
        )}
      </span>
      {role.g.length > 0 && (
        <span className="g-role-n">
          {role.g.map((n, i) => (
            <span key={i}>
              <NadeIcon k={n.k} size={18} />
              {n.t}
            </span>
          ))}
        </span>
      )}
    </>
  )
}

/** `side`: mine in a live game (0 T, 1 CT): those plans come first. */
export const PlanStrip = memo(function PlanStrip({ gameMap, side, freeze, onOpen }: { gameMap: string; side: 0 | 1 | null; freeze: boolean; onOpen: () => void }) {
  const solo = useStore(deck, (s) => !!s.state?.solo)
  const selfId = useStore(deck, (s) => s.state?.selfId ?? null)
  const map = usePlanMap(gameMap)
  const list = useMapPlans(map, !solo)
  const last = useStore(plans, (s) => s.shown)
  const people = useDeckPeople()
  const recent = useShownPlan(ROLE_MS, window, people)
  if (solo || !list) return null
  if (list.length === 0) {
    return (
      <button type="button" className="chip g-noplans" onClick={() => { select(); onOpen() }}>
        {t('Add plans for {map}', { map: mapFor(map).name })}
      </button>
    )
  }
  const mine = side === null ? list : [...list].sort((a, b) => +(a.s !== side) - +(b.s !== side))
  // In freeze time: the plan shown last on this map, else the first one of my side that has a place for me.
  const role =
    roleOf(recent?.plan, selfId) ??
    (freeze ? mine.filter((p) => side === null || p.s === side).sort((a, b) => +(b.id === last?.id) - +(a.id === last?.id)).map((p) => roleOf(p, selfId)).find(Boolean) : undefined)
  return (
    <section className="g-plans" aria-label={t('Plans')}>
      <header>
        <span>{t('Show to team')}</span>
        <span>{mapFor(map).name}</span>
      </header>
      <div className="g-pchips">
        {mine.map((p) => (
          <button key={p.id} type="button" className="g-pchip" aria-pressed={recent?.plan.id === p.id} aria-label={t('Show {name} to team', { name: p.n })} onClick={() => { select(); showPlan(map, p, selfId ?? '') }}>
            <span>{p.n}</span>
            <Side ct={p.s === 1} />
          </button>
        ))}
      </div>
      {role && (
        <button type="button" className="g-role" onClick={() => { select(); onOpen() }}>
          <RoleLine role={role} />
        </button>
      )}
    </section>
  )
})

/** The shown plan over the Game tab. A tap anywhere closes it; the start of the round does too. */
export function PlanBoard({ onClose }: { onClose: () => void }) {
  const people = useDeckPeople()
  const shown = useShownPlan(Infinity, window, people)
  const selfId = useStore(deck, (s) => s.state?.selfId ?? null)
  const phase = useStore(deck, (s) => {
    const g = gameOf(s.state)
    return !g || g.ago > 10 ? 'none' : isFreeze(g) ? 'freeze' : g.me.roundPhase
  })
  const [out, setOut] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOut(true), [])
  useEffect(() => {
    if (!out) return
    const timer = window.setTimeout(onClose, 160)
    return () => clearTimeout(timer)
  }, [out, onClose])

  // Freeze time just ended: back to the game. Shown while the round runs: it leaves after a moment instead.
  const was = useRef(phase)
  useEffect(() => {
    const before = was.current
    was.current = phase
    if (before === 'freeze' && phase === 'live') return close()
    if (phase !== 'live') return
    const timer = window.setTimeout(close, LIVE_MS)
    return () => clearTimeout(timer)
  }, [phase, shown?.at, close])

  const ready = !!shown
  useEffect(() => {
    if (ready) root.current?.focus({ preventScroll: true })
  }, [ready])
  if (!shown) return null
  const { plan, map } = shown
  const role = roleOf(plan, selfId)
  return (
    <div
      ref={root}
      className={`g-board${out ? ' out' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={plan.n}
      tabIndex={-1}
      onKeyDown={(e) => e.key === 'Escape' && close()}
      onClick={(e) => {
        // Upper and lower floor stay usable.
        if (!(e.target as Element).closest('.pl-floor')) close()
      }}
    >
      <header>
        <Side ct={plan.s === 1} />
        <h2 className="ui-h3">{plan.n}</h2>
        <IconButton label={t('Close')} onClick={close}>
          <Icon name="x" size={18} sw={2.2} />
        </IconButton>
      </header>
      <div className="g-board-sq">
        {/* Everybody's drawing, each in their role's colour: mine bright, the rest faded. */}
        <Board key={map + plan.id} mapId={map} plan={plan} focus={role?.id ?? null} />
      </div>
      {role && (
        <div className="g-role g-job" style={{ '--rc': ROLE_COLORS[role.c % ROLE_COLORS.length] } as CSSProperties}>
          <span className="g-role-h">
            <i />
            <b>{role.n}</b>
          </span>
          <JobLines role={role} side={plan.s} small />
        </div>
      )}
    </div>
  )
}
