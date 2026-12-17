// Moments: the game side of Callout, a service of its own next to Comms. Clips, the live match, the squad's plans,
// and the settings for recording and CS2. Nothing here is chat: a call can keep running, shown as a small pill.
import '@/design/clips.css'
import '@/design/sound.css'
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { ClipsBody, GameBody, MomentsSettingsBody, Status } from '@/components/Clips'
import { CallPill, ServiceSwitch, rememberMomentsTab } from '@/components/shell/Services'
import { tray } from '@/components/tray/tray-store'
import { Btn } from '@/components/tray/ui'
import { useAccount } from '@/lib/account'
import { secondsLeft } from '@/lib/bomb-core'
import { openDeckTab } from '@/lib/deck-local'
import { gameStore } from '@/lib/game'
import { spaceTitle } from '@/lib/identity'
import { startJoin } from '@/lib/join'
import { mapName } from '@/lib/moments-core'
import { addRecent, useRecent } from '@/lib/recent'
import { momentsPath, navigate, type MomentsTab } from '@/lib/router'
import { sessionStore } from '@/lib/session-state'
import { settingsStore } from '@/lib/settings'
import { useStore } from '@/lib/store'
import { tap } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { num, t } from '@/lib/i18n'
import { SoloCard, TryButton } from '@/components/Solo'
import { saveLineup } from '@/lib/lineups'
import { recorderStore } from '@/lib/recorder'
import { useSolo } from '@/lib/solo'

const PlanView = lazy(() => import('@/components/tactics/PlanView').then((m) => ({ default: m.PlanView })))

const TABS: Array<{ id: MomentsTab; label: string; icon: IconName }> = [
  { id: 'clips', label: t('Clips'), icon: 'film' },
  { id: 'live', label: t('Live'), icon: 'wave' },
  { id: 'plans', label: t('Plans'), icon: 'plan' },
  { id: 'settings', label: t('Settings'), icon: 'sliders' },
]

const goTab = (tab: MomentsTab) => {
  tap()
  navigate(momentsPath(tab), true, 'tab')
}

/** Mounted outside a view transition (first load, older browsers): the page brings its own small entrance. */
const calm = () => !document.documentElement.dataset.vt

export default function Moments({ tab }: { tab: MomentsTab }) {
  useEffect(() => void rememberMomentsTab(tab), [tab])
  useEffect(() => {
    document.title = `${t('Moments')}, Callout`
    return () => {
      document.title = 'Callout'
    }
  }, [])
  const [enter] = useState(calm)
  const bodyEnter = useMemo(calm, [tab])
  const cur = TABS.find((t) => t.id === tab)!

  let body: ReactNode
  if (tab === 'clips') body = <ClipsBody onSettings={() => goTab('settings')} />
  else if (tab === 'live') body = <LiveTab />
  else if (tab === 'plans') body = <PlansTab />
  else body = <SettingsTab />

  return (
    <main className={cn('view pg-mo', enter && 'enter')} data-tray-inert aria-label="Moments" data-tab={tab}>
      <div className="mo">
        <header className="mo-top">
          <h1 className="mo-title">{t('Moments')}</h1>
          <span className="grow" />
          <CallPill />
          <ServiceSwitch className="svc-wide" />
        </header>
        <nav className="mo-tabs" aria-label="Moments">
          {TABS.map((t) => (
            <button key={t.id} type="button" className="mo-tab" aria-current={t.id === tab ? 'page' : undefined} onClick={() => t.id !== tab && goTab(t.id)}>
              {t.id === tab && <span className="mo-ind" aria-hidden="true" />}
              <Icon name={t.icon} size={18} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <section key={tab} className={cn('mo-body', bodyEnter && 'enter')} aria-label={cur.label}>
          {body}
        </section>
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

function Card({ i, title, children, className }: { i: number; title?: string; children: ReactNode; className?: string }) {
  const rise = useMemo(calm, [])
  return (
    <div className={cn('mo-card', rise && 'rise', className)} style={{ '--i': i } as React.CSSProperties}>
      {title && <h2 className="lbl">{title}</h2>}
      {children}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="mo-stat">
      <b className="num">{value}</b>
      <small>{label}</small>
    </div>
  )
}

function LiveTab() {
  const live = useStore(gameStore, (s) => s.live)
  const seenAt = useStore(gameStore, (s) => s.seenAt)
  const bomb = useStore(gameStore, (s) => s.bomb)
  const rec = useStore(recorderStore, (s) => s.state === 'on')
  const user = useAccount((s) => s.user)
  const solo = useSolo()
  const inCall = useStore(sessionStore, (s) => s.phase === 'room')
  const now = useNow(1000)
  const fresh = !!seenAt && now - seenAt < 90_000
  const planted = bomb?.state === 'planted' && bomb.blowsAt > now
  const bombNow = useNow(250, planted)
  let i = 0
  return (
    <div className="mo-grid">
      {solo && (
        <Card i={i++} title={t('Replay on my phone')} className="mo-solo">
          <SoloCard />
        </Card>
      )}

      <Card i={i++} title="CS2" className="mo-conn">
        <Status connected={!!seenAt} />
        {!fresh && <p className="note">{user ? t('Start CS2 with Callout connected and your match shows up here.') : t('Sign in and connect CS2 to see your match here.')}</p>}
        {!fresh && <Btn tone="quiet" small label={user ? t('Connect CS2') : t('Sign in')} onClick={() => (user ? goTab('settings') : tray.open('signin'))} />}
      </Card>

      {live && fresh && (
        <Card i={i++} title={t('Match')} className="mo-match">
          <div className="mo-map">
            <b>{mapName(live.map)}</b>
            <small>{[MODES[live.mode] ?? '', PHASES[live.phase] ?? '', live.round ? t('Round {n}', { n: live.round + (live.roundPhase === 'over' ? 0 : 1) }) : ''].filter(Boolean).join(' · ')}</small>
          </div>
          <div className="mo-score" aria-label={`CT ${live.ct}, T ${live.t}`}>
            <span className={cn('side ct', live.team === 'CT' && 'mine')}>CT</span>
            <b className="num">{live.ct}</b>
            <span className="dash">:</span>
            <b className="num">{live.t}</b>
            <span className={cn('side t', live.team === 'T' && 'mine')}>T</span>
          </div>
          {rec && <Btn tone="quiet" small label={t('Save lineup')} disabled={!live.alive || live.roundPhase !== 'live'} onClick={() => void saveLineup()} />}
        </Card>
      )}

      {fresh && bomb && (bomb.state !== 'planted' || planted) && (
        <Card i={i++} title={t('Bomb')} className={cn('mo-bomb', planted && 'hot')}>
          {planted ? (
            <div className="mo-bombnum">
              <b className="num">{secondsLeft(bomb.blowsAt, bombNow)}</b>
              <small>{t('seconds left')}</small>
            </div>
          ) : (
            <p className="mo-bombst">{bomb.state === 'defused' ? t('Defused') : t('Exploded')}</p>
          )}
        </Card>
      )}

      {live && fresh && (
        <Card i={i++} title={t('You')} className="mo-me">
          <div className="mo-stats">
            <Stat label={t('Health')} value={live.alive ? live.health : t('Dead')} />
            <Stat label={live.helmet ? t('Armor + helmet') : t('Armor')} value={live.armor} />
            <Stat label={t('Money')} value={`$${num(live.money)}`} />
            <Stat label={t('K / A / D')} value={`${live.kills} / ${live.assists} / ${live.deaths}`} />
            <Stat label={t('Round damage')} value={live.roundDamage} />
            <Stat label="MVP" value={live.mvps} />
          </div>
          {live.weapon && (
            <p className="note mo-weapon">
              {live.weapon.toUpperCase()}
              {live.ammo || live.reserve ? ` · ${live.ammo} / ${live.reserve}` : ''}
              {live.grenades.length ? ` · ${t('Grenades: {n}', { n: live.grenades.length })}` : ''}
            </p>
          )}
        </Card>
      )}

      <Card i={i++} title={t('Phone')} className="mo-deck">
        <p className="note">{inCall && !solo ? t('Your replays, the bomb timer, squad money and your plans on your phone.') : t('Your replays on your phone, before the next round. No account needed.')}</p>
        <div className="mo-acts">
          {!inCall ? <TryButton /> : <Btn label={t('Open deck on my phone')} onClick={() => tray.open('phone')} />}
          {inCall && !solo && <Btn tone="quiet" label={t('Open deck in new tab')} onClick={openDeckTab} />}
        </div>
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- plans

function PlansTab() {
  const phase = useStore(sessionStore, (s) => s.phase)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const channels = useStore(sessionStore, (s) => s.channels)
  const map = useStore(gameStore, (s) => s.live?.map ?? '')
  const people = useMemo(() => {
    const ids = new Set<string>()
    return channels.flatMap((c) => c.members).filter((p) => !ids.has(p.id) && ids.add(p.id)).map((p) => ({ id: p.id, name: p.name }))
  }, [channels])
  if (phase !== 'room') return <NoRoom joining={phase === 'joining'} />
  return (
    <div className="mo-plans">
      <Suspense fallback={null}>
        <PlanView gameMap={map} selfId={selfId} people={people} />
      </Suspense>
    </div>
  )
}

/** Plans belong to a room. Outside a call: pick the squad room, join it here, and the plans load in place. */
function NoRoom({ joining }: { joining: boolean }) {
  const squads = useAccount((s) => s.squads)
  const recent = useRecent()
  const error = useStore(sessionStore, (s) => s.lobbyError)
  const errSpace = useStore(sessionStore, (s) => s.space)
  const rooms = useMemo(() => {
    const out: Array<{ space: string; title: string; squad: boolean }> = squads.map((q) => ({ space: q.room, title: q.name, squad: true }))
    for (const r of recent) if (!r.space.startsWith('sq-') && !out.some((o) => o.space === r.space)) out.push({ space: r.space, title: spaceTitle(r.space), squad: false })
    return out.slice(0, 5)
  }, [squads, recent])

  const join = (space: string) => {
    const name = settingsStore.get().nickname.trim()
    if (!name) return navigate('/', false, 'service')
    addRecent(space, name)
    // Inside the click: the call creates its audio context here. The page stays on Plans.
    startJoin(space, name)
  }

  return (
    <div className="mo-noroom">
      <div className="mo-empty">
        <Icon name="plan" size={28} />
        <h2 className="h2">{joining ? 'Joining' : 'Plans live in your squad room'}</h2>
        <p className="note">{joining ? 'The plans load as soon as you are in.' : 'Everyone in the room sees the same plans, and Show to team puts one on every screen. Join your room to open them. You can stay on this page.'}</p>
      </div>
      {error && !joining && (
        <div className="mo-err">
          <p className="note bad">{error.message}</p>
          {errSpace && <Btn tone="quiet" small label="Open the room" onClick={() => navigate(`/r/${errSpace}`, false, 'service')} />}
        </div>
      )}
      {!joining && rooms.length > 0 && (
        <div className="stack">
          {rooms.map((r, i) => (
            <button key={r.space} type="button" className="row rise" style={{ '--i': i } as React.CSSProperties} onClick={() => join(r.space)}>
              <Icon name={r.squad ? 'users' : 'headphones'} />
              <span>{r.title}</span>
              <span className="v">Join</span>
              <Icon name="chevr" size={18} />
            </button>
          ))}
        </div>
      )}
      {!joining && rooms.length === 0 && <Btn label="Start a room in Comms" onClick={() => navigate('/', false, 'service')} />}
    </div>
  )
}

// ---------------------------------------------------------------- settings

function SettingsTab() {
  return (
    <div className="mo-grid mo-set">
      <Card i={0} title="Recording">
        <MomentsSettingsBody />
      </Card>
      <Card i={1} title="Counter-Strike 2">
        <GameBody />
      </Card>
    </div>
  )
}
