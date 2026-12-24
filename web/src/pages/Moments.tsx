// Moments: what your PC does while you play (record, phone, CS2), the live match, and the clips, on one page. Plans is
// its own place in the bar and shares this chunk. A call keeps running in both, with the chat and the mic in the bar.
import '@/ui/screens/moments.css'
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ClipsBody } from '@/components/Clips'
import { Setup } from '@/components/settings/Setup'
import { goPlace } from '@/components/shell/places'
import { tray } from '@/components/tray/tray-store'
import { Btn, IconButton, Note } from '@/ui/kit'
import { secondsLeft } from '@/lib/game/bomb-core'
import { canRecord } from '@/lib/clips/clip-actions'
import { gameStore } from '@/lib/game/game'
import { mapName } from '@/lib/clips/moments-core'
import type { MomentsTab } from '@/lib/app/router'
import { sessionStore } from '@/lib/call/session-state'
import { useStore } from '@/lib/app/store'
import { cn } from '@/lib/app/utils'
import { num, t } from '@/lib/i18n'
import { saveLineup } from '@/lib/clips/lineups'
import { recorderStore } from '@/lib/clips/recorder'
import { useInRoom, useRoomPeople } from '@/components/tactics/people'

const PlanView = lazy(() => import('@/components/tactics/PlanView').then((m) => ({ default: m.PlanView })))

/** Mounted outside a view transition (first load, older browsers): the page brings its own small entrance. */
const calm = () => !document.documentElement.dataset.vt

export default function Moments({ tab }: { tab: MomentsTab }) {
  const title = tab === 'plans' ? t('Plans') : t('Moments')
  useEffect(() => {
    document.title = `${title}, Callout`
    return () => {
      document.title = 'Callout'
    }
  }, [title])
  const enter = useMemo(calm, [tab])
  // Moments and Plans open from Settings, Game tools: Back goes to the room (Home without one).
  const back = <IconButton icon="back" iconSize={22} label={t('Back')} className="mo-back" onClick={() => goPlace('room')} />
  if (tab === 'plans') {
    return (
      <main key="plans" className={cn('view mo-page', enter && 'ui-fade')} data-tray-inert aria-label={title} data-tab={tab}>
        <div className="mo-wrap mo-plans">
          <header className="ui-topbar mo-bar ui-drag">
            {back}
            <h1 className="mo-name">{title}</h1>
          </header>
          <PlansTab />
        </div>
      </main>
    )
  }
  return (
    <main key="clips" className={cn('view mo-page', enter && 'ui-fade')} data-tray-inert aria-label={title} data-tab={tab}>
      <div className="mo-wrap">
        <header className="ui-topbar mo-bar ui-drag">
          {back}
          <h1 className="mo-name">{title}</h1>
          <span className="ui-grow" />
          {canRecord() && <IconButton icon="sliders" iconSize={22} label={t('Recording settings')} onClick={() => tray.open('moments.settings')} />}
        </header>
        <div className="mo-pane">
          <Setup className="mo-setup" />
          <Live />
          <ClipsBody />
        </div>
      </div>
    </main>
  )
}

// ---------------------------------------------------------------- live

function useNow(ms: number, on = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [ms, on])
  return now
}

const PHASES: Record<string, string> = { warmup: t('Warmup'), live: t('Live'), intermission: t('Half time'), gameover: t('Match over') }
const MODES: Record<string, string> = { competitive: t('Competitive'), premier: 'Premier', casual: t('Casual'), scrimcomp2v2: t('Wingman'), deathmatch: t('Deathmatch') }

function Card({ i, title, children, className, hot }: { i: number; title?: string; children: ReactNode; className?: string; hot?: boolean }) {
  const rise = useMemo(calm, [])
  return (
    <div className={cn('mo-panel', rise && 'ui-rise', className)} style={{ '--i': Math.min(i, 8) } as React.CSSProperties} data-hot={hot || undefined}>
      {title && <h2 className="ui-label">{title}</h2>}
      {children}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="mo-fig">
      <b className="ui-num">{value}</b>
      <small>{label}</small>
    </div>
  )
}

/** The match while it runs; nothing at all otherwise. */
function Live() {
  const live = useStore(gameStore, (s) => s.live)
  const seenAt = useStore(gameStore, (s) => s.seenAt)
  const bomb = useStore(gameStore, (s) => s.bomb)
  const rec = useStore(recorderStore, (s) => s.state === 'on')
  const now = useNow(1000, !!seenAt)
  const fresh = !!seenAt && now - seenAt < 90_000
  const planted = bomb?.state === 'planted' && bomb.blowsAt > now
  const bombNow = useNow(250, planted)
  if (!fresh || !live) return null
  return (
    <div className="mo-panels">
      <Card i={0} className="mo-match">
        <div className="mo-place">
          <b>{mapName(live.map)}</b>
          <small>{[MODES[live.mode] ?? '', PHASES[live.phase] ?? '', live.round ? t('Round {n}', { n: live.round + (live.roundPhase === 'over' ? 0 : 1) }) : ''].filter(Boolean).join(' · ')}</small>
        </div>
        <div className="mo-result" aria-label={`CT ${live.ct}, T ${live.t}`}>
          <span className="mo-side" data-s="ct" data-mine={live.team === 'CT' || undefined}>CT</span>
          <b className="ui-num">{live.ct}</b>
          <span className="dash">:</span>
          <b className="ui-num">{live.t}</b>
          <span className="mo-side" data-s="t" data-mine={live.team === 'T' || undefined}>T</span>
        </div>
        {rec && <Btn tone="quiet" small label={t('Save lineup')} disabled={!live.alive || live.roundPhase !== 'live'} onClick={() => void saveLineup()} />}
      </Card>

      {bomb && (bomb.state !== 'planted' || planted) && (
        <Card i={1} title={t('Bomb')} className="mo-bomb" hot={planted}>
          {planted ? (
            <div className="mo-fuse">
              <b className="ui-num">{secondsLeft(bomb.blowsAt, bombNow)}</b>
              <small>{t('seconds left')}</small>
            </div>
          ) : (
            <p className="mo-fuse-s">{bomb.state === 'defused' ? t('Defused') : t('Exploded')}</p>
          )}
        </Card>
      )}

      <Card i={2} className="mo-me">
        <div className="mo-figs">
          <Stat label={t('Health')} value={live.alive ? live.health : t('Dead')} />
          <Stat label={live.helmet ? t('Armor + helmet') : t('Armor')} value={live.armor} />
          <Stat label={t('Money')} value={`$${num(live.money)}`} />
          <Stat label={t('K / A / D')} value={`${live.kills} / ${live.assists} / ${live.deaths}`} />
          <Stat label={t('Round damage')} value={live.roundDamage} />
          <Stat label="MVP" value={live.mvps} />
        </div>
        {live.weapon && (
          <Note small className="mo-gear">
            {live.weapon.toUpperCase()}
            {live.ammo || live.reserve ? ` · ${live.ammo} / ${live.reserve}` : ''}
            {live.grenades.length ? ` · ${t('Grenades: {n}', { n: live.grenades.length })}` : ''}
          </Note>
        )}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- plans

/** My plans: there with or without a room. In a room, Show to team puts one on every screen. */
function PlansTab() {
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const map = useStore(gameStore, (s) => s.live?.map ?? '')
  const people = useRoomPeople()
  const inRoom = useInRoom()
  return (
    <div className="mo-planhost">
      <Suspense fallback={null}>
        <PlanView gameMap={map} selfId={inRoom ? selfId : null} people={inRoom ? people : []} canShow={inRoom} />
      </Suspense>
    </div>
  )
}
