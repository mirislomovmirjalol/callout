// Game tab: game data only. The clock and bomb, how I died, me, the squad's money, my match numbers, Clip and Save lineup.
// The squad map lives in Plans: CS2 sends positions only to spectators, so it was empty in real matches.
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { DeckGameState } from '@/lib/game-types'
import { ClipCard } from './ClipCard'
import { MomentsEntry } from './MomentsPanel'
import { command, deck } from './client'
import { Filled, Icon } from './icons'
import { bombView, buyCall, clockOffset, gameOf, grenadeList, gunName, historyCells, lossBonus, lossStreak, nadeChips, nextRound, type NadeChip, type RoundReason } from './game-core'
import { mmss } from '@/lib/nades-core'
import { askReplay } from './DeathReplay'
import { Lineups } from './Lineups'
import { num, t } from '@/lib/i18n'
import { colorOf, tick } from './util'
import { useStore } from '@/lib/store'
import { liveLink } from './death-buffer'

const money = (n: number) => `$${num(n)}`

function Bomb({ bomb: pcBomb, offset }: { bomb: NonNullable<DeckGameState['bomb']>; offset: number }) {
  // The PC's clock is not the phone's: shift the plant and the blast by the measured difference.
  const bomb = useMemo(() => ({ ...pcBomb, plantedAt: pcBomb.plantedAt + offset, blowsAt: pcBomb.blowsAt + offset }), [pcBomb, offset])
  const [now, setNow] = useState(() => Date.now())
  const [over, setOver] = useState(false)
  useEffect(() => {
    setOver(false)
    setNow(Date.now())
    const tickId = window.setInterval(() => setNow(Date.now()), 100)
    // Defused or exploded stays for a few seconds, then the timer goes away.
    const hide = bomb.state === 'planted' ? 0 : window.setTimeout(() => setOver(true), 5000)
    return () => {
      clearInterval(tickId)
      clearTimeout(hide)
    }
  }, [bomb.plantedAt, bomb.state])
  // The bar drains on the compositor from the plant to the blast, so it moves every frame, not every 100 ms.
  const drain = useMemo(() => ({ animationDuration: `${bomb.blowsAt - bomb.plantedAt}ms`, animationDelay: `${bomb.plantedAt - Date.now()}ms` }), [bomb.plantedAt, bomb.blowsAt])
  const v = bombView(bomb, now)
  if ((bomb.state !== 'planted' && over) || now > bomb.blowsAt + 5000) return null
  const urgent = v.state === 'planted' && v.left <= 10
  return (
    <div className={`g-bomb ${v.state}${urgent ? ' urgent' : ''}`} role="timer" aria-label={t('Bomb')}>
      <div className="bt">
        <b className="num">{v.state === 'defused' ? t('Defused') : v.state === 'exploded' ? t('Exploded') : v.left.toFixed(v.left < 10 ? 1 : 0)}</b>
        {v.state === 'planted' && <small>{v.hint ? t(v.hint) : t('Bomb planted')}</small>}
      </div>
      {v.state === 'planted' && (
        <div className="bbar" aria-hidden="true">
          <i style={drain} />
          <u data-t="10" style={{ left: `${v.marks[0] * 100}%` }} />
          <u data-t="5" style={{ left: `${v.marks[1] * 100}%` }} />
        </div>
      )}
    </div>
  )
}

const Shield = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    <path d="M12 2.8l7.4 2.8v6.1c0 4.5-3 7.8-7.4 9.6-4.4-1.8-7.4-5.1-7.4-9.6V5.6z" />
  </svg>
)
const Helmet = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    <path d="M3.5 15.5a8.5 8.5 0 0 1 17 0v2.2h-6.2l-1.1-3H3.6z" />
  </svg>
)

function Me({ game }: { game: DeckGameState }) {
  const me = game.me
  const hp = me.alive ? me.health : 0
  const nades = grenadeList(me.grenades)
  return (
    <section className={`g-card g-me${me.alive ? '' : ' dead'}`} aria-label={t('Me')}>
      <div className="hp">
        <b className="num">{hp}</b>
        <small>{me.alive ? 'HP' : t('Dead')}</small>
        <span className="hpbar" aria-hidden="true">
          <i style={{ transform: `scaleX(${hp / 100})` }} />
        </span>
      </div>
      <div className="mr">
      <div className="mi">
        <span className="chip2" title={t('Armor')}>
          <Shield />
          {me.armor}
        </span>
        <span className={`chip2${me.helmet ? '' : ' off'}`} title={t('Helmet')}>
          <Helmet />
          {me.helmet ? t('Helmet') : t('No helmet')}
        </span>
        {me.team === 'CT' && <span className={`chip2${me.defuseKit ? '' : ' off'}`}>{me.defuseKit ? t('Kit') : t('No kit')}</span>}
      </div>
      <div className="wp">
        <b>{gunName(me.weapon) || t('No weapon')}</b>
        {me.weapon && me.weapon !== 'knife' && (
          <span className="num">
            {me.ammo}
            <small> / {me.reserve}</small>
          </span>
        )}
      </div>
      </div>
      <div className="gr">
        {nades.length === 0 ? <small>{t('No grenades')}</small> : nades.map((g) => <span key={g.name} className="chip2">{g.name}{g.n > 1 ? ` x${g.n}` : ''}</span>)}
      </div>
    </section>
  )
}

function Money({ game }: { game: DeckGameState }) {
  const me = game.me
  // The squad list has me with the PC's numbers; if it does not, add me.
  const rows = game.squad.some((m) => m.me) ? game.squad : [{ id: 'me', name: t('You'), color: 0, me: true, alive: me.alive, money: me.money, primary: me.primary, health: me.health }, ...game.squad]
  const moneys = rows.map((m) => (m.me ? me.money : m.money))
  const total = moneys.reduce((a, b) => a + b, 0)
  const call = buyCall(moneys, lossBonus(lossStreak(me.wins, me.team)))
  const next = nextRound(me)
  return (
    <section className="g-card g-money" aria-label={t('Squad money')}>
      <header>
        <span>{t('Squad money')}</span>
        <b className="num">{money(total)}</b>
        <span className={`call ${call === 'Full buy' ? 'full' : call === 'Force' ? 'force' : 'eco'}`}>{t(call)}</span>
      </header>
      <ul>
        {rows.map((m) => (
          <li key={m.id} className={m.alive ? '' : 'dead'}>
            <i style={{ background: colorOf(m.color) }} />
            <span className="nm">{m.me ? t('You') : m.name}</span>
            <small>{gunName(m.primary)}</small>
            <b className="num">{money(m.me ? me.money : m.money)}</b>
          </li>
        ))}
      </ul>
      <footer>
        <span>{t('Next round at least')}</span>
        <span>
          {t('Win')} <b className="num">{money(next.win)}</b>
        </span>
        <span>
          {t('Lose')} <b className="num">{money(next.lose)}</b>
        </span>
      </footer>
    </section>
  )
}

function Stats({ game }: { game: DeckGameState }) {
  const me = game.me
  const cells: [string, number][] = [[t('Kills'), me.kills], [t('Assists'), me.assists], [t('Deaths'), me.deaths], [t('Damage'), me.roundDamage], ['MVP', me.mvps]]
  return (
    <section className="g-stats" aria-label={t('Me this match')}>
      {cells.map(([k, v]) => (
        <div key={k}>
          <b className="num">{v}</b>
          <small>{k}</small>
        </div>
      ))}
    </section>
  )
}

const Reason = ({ r }: { r: RoundReason }) => (
  <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    {r === 'elim' && <path d="M2.2 2.2l5.6 5.6M7.8 2.2L2.2 7.8" />}
    {r === 'bomb' && (
      <>
        <circle cx="5" cy="6" r="3" fill="currentColor" stroke="none" />
        <path d="M5 3V1.4" />
      </>
    )}
    {r === 'defuse' && (
      <>
        <circle cx="3" cy="8" r="1.2" />
        <circle cx="7" cy="8" r="1.2" />
        <path d="M3.5 6.9L7.4 1.4M6.5 6.9L2.6 1.4" />
      </>
    )}
    {r === 'time' && (
      <>
        <circle cx="5" cy="5" r="3.8" />
        <path d="M5 2.8V5l1.6 1" />
      </>
    )}
  </svg>
)

const REASON_NAME: Record<RoundReason, string> = { elim: t('Elimination'), bomb: t('Bomb exploded'), defuse: t('Defused'), time: t('Time ran out'), other: t('Round') }

function History({ game }: { game: DeckGameState }) {
  const cells = historyCells(game.me.history, game.me.team)
  if (cells.length === 0) return null
  return (
    <ol className="g-hist" aria-label={t('Last rounds')}>
      {cells.map((c, i) => (
        <li key={i} className={`${c.side === 'CT' ? 'ct' : 't'}${c.mine ? ' mine' : ''}`} title={`${c.side}: ${REASON_NAME[c.reason]}`}>
          {c.reason !== 'other' && <Reason r={c.reason} />}
        </li>
      ))}
    </ol>
  )
}

const NadeIcon = ({ kind }: { kind: NadeChip['kind'] }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    {kind === 'smoke' && <path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 9.2 4.4 4.4 0 0 1 17 18z" />}
    {kind === 'molotov' && <path d="M12 2.5c.5 3-3.8 5-3.8 9.3 0 2.6 1.7 4.7 3.8 4.7s3.8-2.1 3.8-4.7c0-1.7-.8-2.8-1.6-3.8-.2 1.2-.8 1.8-1.4 2 .4-3.1-.2-5.8-.8-7.5zM8 20h8v1.5H8z" />}
    {kind === 'flash' && <path d="M13.5 2L5 13.5h5.5L9.5 22 19 9.5h-5.8z" />}
    {kind === 'he' && <path d="M12 7.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM13 3.5h4.5L19 5l-1.4 1.4L16 5h-3z" />}
  </svg>
)
const NADE_NAME = { smoke: t('Smoke'), molotov: t('Fire'), flash: t('Flash'), he: 'HE' }

function Nades({ chips }: { chips: NadeChip[] }) {
  if (chips.length === 0) return null
  return (
    <ul className="g-nades" aria-label={t('Grenades in the air and on the ground')}>
      {chips.map((c) => (
        <li key={c.id} className={`${c.phase}${c.phase === 'fading' ? ` warn-${c.kind === 'molotov' ? 'fire' : 'smoke'}` : ''}`} style={{ ['--c' as string]: colorOf(c.color) } as React.CSSProperties}>
          <i aria-hidden="true" />
          <NadeIcon kind={c.kind} />
          <b className="num">{Math.max(1, Math.ceil(c.left))}</b>
          <span className="sr">{NADE_NAME[c.kind]}{c.me ? `, ${t('mine')}` : ''}</span>
        </li>
      ))}
    </ul>
  )
}

/** Round clock, score and the bomb. */
function Top({ game, now, offset }: { game: DeckGameState; now: number; offset: number }) {
  const me = game.me
  const clock = game.clock
  const planted = !!game.bomb && game.bomb.state === 'planted'
  let text = '-:--'
  let sub = ''
  if (clock) {
    if (clock.phase === 'freeze') {
      sub = t('Freeze')
      text = clock.endsAt !== null ? mmss(clock.endsAt + offset - now) : ''
    } else if (clock.phase === 'live') {
      if (planted) {
        text = t('Planted')
      } else if (clock.endsAt !== null) {
        text = mmss(clock.endsAt + offset - now)
        sub = clock.endsAt + offset - now <= 10_000 ? t('Round ends') : t('Round')
      }
    } else if (clock.phase === 'over') {
      text = t('Over')
    }
  }
  return (
    <div className="g-top">
      <div className="g-clock" role="timer" aria-label={t('Round clock')}>
        <b className="num">{text || sub}</b>
        {text && sub && <small>{sub}</small>}
      </div>
      <div className="g-score" aria-label={t('Score')}>
        <b className={`num ct${me.team === 'CT' ? ' mine' : ''}`}>{me.ct}</b>
        <span>CT</span>
        <u aria-hidden="true">-</u>
        <span>T</span>
        <b className={`num t${me.team === 'T' ? ' mine' : ''}`}>{me.t}</b>
        <LiveDot />
      </div>
      {game.bomb && <Bomb bomb={game.bomb} offset={offset} />}
    </div>
  )
}

/** A small dot while the PC streams its video straight to this phone (the death clip is then instant). */
function LiveDot() {
  const up = useStore(liveLink, (s) => s.up)
  return up ? <i className="g-live" role="img" aria-label={t('Live video')} title={t('Live video')} /> : null
}

/** The current time, ticking while there is something to count down. */
function useNow(ms: number, paused = false): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (paused) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms, paused])
  return now
}

/** The Game tab for a given game state. Kept apart from the store so it can be shown with made-up data. */
export const GameView = memo(function GameView({ game, rec, onClip, paused }: { game: DeckGameState; rec: boolean; onClip: () => void; paused?: boolean }) {
  const now = useNow(200, paused)
  const offset = clockOffset(game, now)
  const chips = nadeChips(game, now)
  const freeze = game.clock?.phase === 'freeze' || game.me.roundPhase === 'freezetime'
  const canLineup = rec && game.me.alive && game.me.roundPhase === 'live'
  return (
    <div className="gq">
    <div className={`g${game.ago > 10 ? ' stale' : ''}`}>
      <div className="g-r">
        <Top game={game} now={now} offset={offset} />
        <History game={game} />
        <Nades chips={chips} />
        {freeze && <Lineups game={game} />}
        <div className="g-acts">
          <button type="button" className="big" disabled={!rec} onClick={onClip}>
            <Filled name="film" size={24} />
            <span>
              {t('Clip')}
              <small>{rec ? t('Last 30 seconds') : t('Record is off on the PC')}</small>
            </span>
          </button>
          <button type="button" className="big" disabled={!canLineup} onClick={saveLineup}>
            <Filled name="plan" size={24} />
            <span>
              {t('Save lineup')}
              <small>{t('Right after you throw')}</small>
            </span>
          </button>
          <div className="wide">
            <MomentsEntry compact />
          </div>
        </div>
        <ClipCard />
        <Me game={game} />
        <Money game={game} />
        <Stats game={game} />
      </div>
    </div>
    </div>
  )
})

const saveLineup = () => {
  tick()
  command({ action: 'lineup' })
}

const clipNow = () => {
  tick()
  command({ action: 'clip' })
}

/** `active`: this tab is on screen. A tab that is not keeps its last picture and costs nothing while the data streams in. */
export function GamePanel({ active = true }: { active?: boolean }) {
  const live = useStore(deck, (s) => s.state)
  const held = useRef(live)
  if (active) held.current = live
  const st = held.current
  const game = gameOf(st)
  if (!st) return <div className="loading">{t('Loading…')}</div>
  if (!game) {
    // Solo, or Record on without CS2: the Replay button is the whole point. CS2 connected later makes it automatic.
    if (st.rec) {
      return (
        <div className="g-empty">
          <div className="gi">
            <Icon name="replay" size={40} />
          </div>
          <h1 className="h2">{t('Died? Tap Replay')}</h1>
          <p className="note">{t('You see the last seconds of your PC screen, slowed down. Connect CS2 on the PC and replays start by themselves.')}</p>
          <div className="acts">
            <button type="button" className="big primary" onClick={() => { tick(); askReplay() }}>
              <Icon name="replay" size={24} />
              <span>
                {t('Replay')}
                <small>{t('The last 8 seconds')}</small>
              </span>
            </button>
            <MomentsEntry />
          </div>
          <ClipCard />
        </div>
      )
    }
    return (
      <div className="g-empty">
        <div className="gi">
          <Filled name="game" size={36} />
        </div>
        <h1 className="h2">{st.solo ? t('Share your screen on the PC') : t('Waiting for Counter-Strike')}</h1>
        <p className="note">{st.solo ? t('On the PC, press Try it now and pick the screen CS2 is on. Then come back here.') : t('Your bomb timer, round clock and squad money show up here once CS2 is connected to Callout on the PC. Settings, then Game.')}</p>
        <MomentsEntry />
      </div>
    )
  }
  return (
    <GameView
      game={game}
      rec={!!st.rec}
      onClip={clipNow}
      paused={!active}
    />
  )
}
