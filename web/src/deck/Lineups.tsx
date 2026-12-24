// Freeze time on the Game tab: my saved lineups for this map and side, for the grenades I hold. Tap one to watch it.
// The list comes from the PC's Moments (kind "lineup"); a video is fetched only when opened.
import { useEffect, useMemo } from 'react'
import type { DeckGameState } from '@/lib/game/game-types'
import { closeMoment, moments, openMoment, opened, requestMoments } from './client'
import { select } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { useStore } from '@/lib/app/store'
import type { LineupNade } from '@/lib/phone/deck-protocol'

const NADE_OF: Record<string, LineupNade> = { smokegrenade: 'smoke', flashbang: 'flash', molotov: 'molotov', incgrenade: 'molotov', hegrenade: 'he', decoy: 'decoy' }

export function Lineups({ game }: { game: DeckGameState }) {
  const list = useStore(moments, (s) => s.list)
  const open = useStore(opened, (s) => s)
  const me = game.me
  useEffect(() => {
    requestMoments()
    return closeMoment
  }, [me.round])
  const held = useMemo(() => new Set(me.grenades.map((g) => NADE_OF[g]).filter(Boolean)), [me.grenades])
  const mine = list.filter((c) => c.kind === 'lineup' && c.map === me.map && c.side === me.team && (!c.nade || held.has(c.nade)))
  if (mine.length === 0) return null
  const shown = mine.find((c) => c.id === open.id)
  return (
    <section className="g-card g-lineups" aria-label={t('Lineups')}>
      <header>{t('Your lineups')}</header>
      <div className="chips" role="group">
        {mine.map((c) => (
          <button key={c.id} type="button" className="chip" aria-pressed={open.id === c.id} onClick={() => { select(); open.id === c.id ? closeMoment() : openMoment(c.id) }}>
            {c.title.split(' · ')[0]}
            {c.round ? <small> · {t('Round {n}', { n: c.round })}</small> : null}
          </button>
        ))}
      </div>
      {shown && (open.url ? <video key={open.url} src={open.url} autoPlay muted loop playsInline controls /> : <div className="mo-load">{t('Loading…')}</div>)}
    </section>
  )
}
