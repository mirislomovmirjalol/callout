// Game tab, read in one second between fights. On top the round clock, score and bomb; then Your job when a plan is
// shown; then my money and what it buys (freeze) or the team's health (live); the squad map only when the game gives
// positions (CS2 sends them to spectators only); then lineups, Clip, Save lineup, the round history and my numbers.
import './game.css'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { DeckGameState } from '@/lib/game/game-types'
import { ClipCard } from './ClipCard'
import { MomentsEntry } from './MomentsPanel'
import { command, deck } from './client'
import { Filled, Icon } from './icons'
import { Square } from './ui'
import { affordable, bombView, buyCall, clockOffset, gameOf, grenadeList, gunName, historyCells, lossBonus, lossStreak, nadeChips, nextRound, type BuyItem, type NadeChip, type RoundReason } from './game-core'
import { mmss } from '@/lib/game/nades-core'
import { askReplay } from './DeathReplay'
import { Lineups } from './Lineups'
import { isFreeze, PlanStrip } from './PlanStrip'
import { num, t } from '@/lib/i18n'
import { colorOf, tick } from './util'
import { useStore } from '@/lib/app/store'
import { liveLink } from './death-buffer'
import { Info } from '@/ui/kit'
import { select } from '@/lib/app/haptics'
import { buyTotal, NADE_NAMES, roleOf, ROLE_COLORS, type Plan, type Role } from '@/lib/game/playbook-core'
import { useMapPlans, usePlanMap, useShownPlan } from '@/components/tactics/plan-state'
import { NadeIcon as PlanNade } from '@/components/tactics/NadeIcon'
import { SquadMap, type MapMark } from './SquadMap'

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
      <div className="hp" data-low={hp <= 25 ? 'low' : hp <= 50 ? 'mid' : undefined}>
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

interface Row {
  id: string
  name: string
  color: number
  me: boolean
  alive: boolean
  money: number
  primary: string
  health: number
}

/** Me and my room's teammates with CS2, me first. The PC's list has me with its own numbers; if it does not, add me. */
function rowsOf(game: DeckGameState): Row[] {
  const me = game.me
  const mine: Row = { id: 'me', name: t('You'), color: 0, me: true, alive: me.alive, money: me.money, primary: me.primary, health: me.health }
  const list: Row[] = game.squad.map((m) => (m.me ? { ...m, money: me.money, alive: me.alive, health: me.health } : m))
  const i = list.findIndex((m) => m.me)
  return i < 0 ? [mine, ...list] : [list[i], ...list.filter((_, j) => j !== i)]
}

/** Shop names through t(): armor, kit and grenades have translations, guns stay as players say them. */
const shop = (name: string) => t(name)

/** "Flash, Flash" becomes one chip "Flash x2". */
function grouped(items: BuyItem[]): { name: string; n: number }[] {
  const out: { name: string; n: number }[] = []
  for (const it of items) {
    const g = out.find((o) => o.name === it.name)
    if (g) g.n++
    else out.push({ name: it.name, n: 1 })
  }
  return out
}

const hpLevel = (hp: number) => (hp <= 25 ? 'low' : hp <= 50 ? 'mid' : undefined)

/** Freeze time: my money, what it buys, the squad's money and call. Live round: who is alive and their health. */
function Squad({ game, live }: { game: DeckGameState; live: boolean }) {
  const me = game.me
  const rows = rowsOf(game)
  if (live) {
    // Alone: the Me card says it all.
    if (rows.length < 2) return null
    const alive = rows.filter((m) => m.alive).length
    return (
      <section className="g-card g-team" aria-label={t('Team')}>
        <header>
          <span>{t('Team')}</span>
          <b className="num">{t('{n} alive', { n: alive })}</b>
        </header>
        <ul>
          {rows.map((m) => (
            <li key={m.id} className={m.alive ? '' : 'dead'} data-low={m.alive ? hpLevel(m.health) : 'low'}>
              <i className="dot" style={{ background: colorOf(m.color) }} />
              <span className="nm">{m.me ? t('You') : m.name}</span>
              <small>{m.alive ? gunName(m.primary) : ''}</small>
              <span className="hp">
                <b className="num">{m.alive ? m.health : t('Dead')}</b>
                <span className="hpbar" aria-hidden="true">
                  <i style={{ transform: `scaleX(${m.alive ? m.health / 100 : 0})` }} />
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  const moneys = rows.map((m) => m.money)
  const total = moneys.reduce((a, b) => a + b, 0)
  const call = buyCall(moneys, lossBonus(lossStreak(me.wins, me.team)))
  const next = nextRound(me)
  const buy = grouped(affordable(me.money, me.team).items)
  return (
    <section className="g-card g-money" aria-label={t('Your money')}>
      <header>
        <span className="lb">{t('Your money')}</span>
        <b className="num">{money(me.money)}</b>
        <span className={`call ${call === 'Full buy' ? 'full' : call === 'Force' ? 'force' : 'eco'}`} title={t('Team call')}>
          {t(call)}
        </span>
      </header>
      <div className="g-buy" aria-label={t('You can buy')}>
        {buy.length === 0 ? (
          <small>{t('Save this round')}</small>
        ) : (
          buy.map((b) => (
            <span key={b.name} className="chip2">
              {shop(b.name)}
              {b.n > 1 ? ` x${b.n}` : ''}
            </span>
          ))
        )}
      </div>
      {rows.length > 1 && (
        <ul>
          <li className="sum">
            <span className="nm">{t('Team')}</span>
            <b className="num">{money(total)}</b>
          </li>
          {rows.map((m) => (
            <li key={m.id} className={m.alive ? '' : 'dead'}>
              <i className="dot" style={{ background: colorOf(m.color) }} />
              <span className="nm">{m.me ? t('You') : m.name}</span>
              <small>{gunName(m.primary)}</small>
              <b className="num">{money(m.money)}</b>
            </li>
          ))}
        </ul>
      )}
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

/** How long "Your job" stays after a plan was shown, in the middle of a round. In freeze time it stays. */
const JOB_MS = 120_000

interface JobOf {
  plan: Plan
  role: Role
  /** The plan is the one shown to the team: the board over the Game tab shows it. */
  shown: boolean
}

/** My role: in the plan shown a moment ago; in freeze time also the last one shown on this map, or the first plan of my side that has me in it. */
function useJob(game: DeckGameState, prep: boolean): JobOf | null {
  const selfId = useStore(deck, (s) => s.state?.selfId ?? null)
  const solo = useStore(deck, (s) => !!s.state?.solo)
  const map = usePlanMap(game.me.map)
  const list = useMapPlans(map, false)
  const recent = useShownPlan(JOB_MS)
  const ever = useShownPlan(Infinity)
  if (solo || !selfId) return null
  const now = roleOf(recent?.plan, selfId)
  if (recent && now) return { plan: recent.plan, role: now, shown: true }
  if (!prep) return null
  const side = game.me.team === 'CT' ? 1 : game.me.team === 'T' ? 0 : null
  const pool = [ever && ever.map === map ? ever.plan : undefined, ...(list ?? [])]
  for (const p of pool) {
    if (!p || (side !== null && p.s !== side)) continue
    const r = roleOf(p, selfId)
    if (r) return { plan: p, role: r, shown: p.id === ever?.plan.id }
  }
  return null
}

/** Your job: the role big in its colour, what to buy against my money, the grenades in the order to throw them. A tap opens the board. */
function Job({ job, cash, onOpen }: { job: JobOf; cash: number; onOpen: () => void }) {
  const { plan, role } = job
  const total = buyTotal(role)
  const short = total - cash
  return (
    <button
      type="button"
      className="g-job"
      style={{ '--rc': ROLE_COLORS[role.c % ROLE_COLORS.length] } as CSSProperties}
      onClick={() => {
        select()
        onOpen()
      }}
    >
      <span className="jt">
        <small>{t('Your job')}</small>
        <small className="jp">
          <span className="pl-side" data-ct={plan.s === 1 || undefined}>
            {plan.s === 1 ? 'CT' : 'T'}
          </span>
          {plan.n}
        </small>
      </span>
      <span className="jr">
        <b>{role.n}</b>
        {role.igl && <span className="igl">IGL</span>}
      </span>
      {role.b.length > 0 && (
        <span className="jb">
          <span className="it">{role.b.map((b) => shop(b.t)).join(' · ')}</span>
          <span className={`tot num${short > 0 ? ' short' : ''}`}>
            {money(total)}
            <small> / {money(cash)}</small>
          </span>
        </span>
      )}
      {short > 0 && <span className="jshort">{t('{n} short', { n: money(short) })}</span>}
      {role.g.length > 0 && (
        <span className="jn">
          {role.g.map((n, i) => (
            <span key={i} className="jg">
              <i className="num">{i + 1}</i>
              <PlanNade k={n.k} size={20} />
              <span>{n.t || t(NADE_NAMES[n.k] ?? 'Smoke')}</span>
            </span>
          ))}
        </span>
      )}
      <span className="jgo">
        {t('See the board')}
        <Icon name="chevr" size={16} sw={2.2} />
      </span>
    </button>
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

const REASON_NAME: Record<RoundReason, string> = { elim: 'Elimination', bomb: 'Bomb exploded', defuse: 'Defused', time: 'Time ran out', other: 'Round' }

function History({ game }: { game: DeckGameState }) {
  const cells = historyCells(game.me.history, game.me.team)
  if (cells.length === 0) return null
  return (
    <ol className="g-hist" aria-label={t('Last rounds')}>
      {cells.map((c, i) => (
        <li key={i} className={`${c.side === 'CT' ? 'ct' : 't'}${c.mine ? ' mine' : ''}`} title={`${c.side}: ${t(REASON_NAME[c.reason])}`}>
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
const NADE_NAME = { smoke: 'Smoke', molotov: 'Fire', flash: 'Flash', he: 'HE' }

function Nades({ chips }: { chips: NadeChip[] }) {
  if (chips.length === 0) return null
  return (
    <ul className="g-nades" aria-label={t('Grenades in the air and on the ground')}>
      {chips.map((c) => (
        <li key={c.id} className={`${c.phase}${c.phase === 'fading' ? ` warn-${c.kind === 'molotov' ? 'fire' : 'smoke'}` : ''}`} style={{ '--c': colorOf(c.color) } as CSSProperties}>
          <span className="ni">
            <NadeIcon kind={c.kind} />
          </span>
          <b className="num">{Math.max(1, Math.ceil(c.left))}</b>
          <span className="ui-sr">{t(NADE_NAME[c.kind])}{c.me ? `, ${t('mine')}` : ''}</span>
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
  // The colour of the number: freeze, the last ten seconds, the bomb down, the round over.
  const state = !clock ? undefined : clock.phase === 'live' ? (planted ? 'planted' : sub === t('Round ends') ? 'ending' : 'live') : clock.phase
  const shown = text || sub
  return (
    <div className="g-top">
      <div className="g-clock" role="timer" aria-label={t('Round clock')} data-state={state} data-word={/\p{L}/u.test(shown) || undefined}>
        <b className="num">{shown}</b>
        {text && sub && <small>{sub}</small>}
      </div>
      <div className="g-score" aria-label={t('Score')}>
        <b className={`num ct${me.team === 'CT' ? ' mine' : ''}`}>{me.ct}</b>
        <span className="ct">CT</span>
        <u aria-hidden="true">-</u>
        <span className="t">T</span>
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

/** A damped spring (a little overshoot) as a CSS linear() easing, with how long it takes to settle. */
const SPRING = (() => {
  const k = 320
  const c = 30
  const dt = 1 / 240
  const xs: number[] = []
  let x = 0
  let v = 0
  let t = 0
  while (t < 1.2) {
    v += (-k * (x - 1) - c * v) * dt
    x += v * dt
    t += dt
    xs.push(x)
    if (Math.abs(x - 1) < 0.002 && Math.abs(v) < 0.02) break
  }
  const every = Math.max(1, Math.floor(xs.length / 36))
  const pts = [0, ...xs.filter((_, i) => i % every === 0), 1].map((n) => +n.toFixed(4)).join(', ')
  const ease = typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', `linear(${pts})`) ? `linear(${pts})` : 'cubic-bezier(.32, .72, 0, 1)'
  return { ms: Math.round(t * 1000), ease }
})()

/** When the phase reorders the cards, each glides from where it was to where it goes (FLIP on a spring). Interruptible. */
function useFlip(root: RefObject<HTMLElement | null>, key: string) {
  const seen = useRef(key)
  const before = useRef<Map<string, DOMRect> | null>(null)
  // Render runs before React touches the DOM: here the cards are still where they were (mid-glide included).
  if (key !== seen.current && !before.current && root.current) {
    const m = new Map<string, DOMRect>()
    root.current.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => m.set(el.dataset.k ?? '', el.getBoundingClientRect()))
    before.current = m
  }
  useLayoutEffect(() => {
    if (key === seen.current) return
    seen.current = key
    const prev = before.current
    before.current = null
    const el = root.current
    if (!prev || !el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.querySelectorAll<HTMLElement>('[data-k]').forEach((card) => {
      card.getAnimations().forEach((a) => a.id === 'flip' && a.cancel())
      const a = prev.get(card.dataset.k ?? '')
      if (!a || a.height === 0) return
      const b = card.getBoundingClientRect()
      const dx = a.left - b.left
      const dy = a.top - b.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: SPRING.ms, easing: SPRING.ease, id: 'flip' })
    })
  }, [key])
}

/** One card's place. Empty (its card has nothing to show) takes no room. `k` sets its order per phase in game.css. */
const Slot = ({ k, children }: { k: string; children: ReactNode }) => (
  <div className="g-slot" data-k={k}>
    {children}
  </div>
)

/** The squad map, only when the game gives positions (spectating, GOTV): CS2 sends none to a live player. */
function MapSlot({ game, chips }: { game: DeckGameState; chips: NadeChip[] }) {
  const has = game.squad.some((m) => m.trail.length > 0 || m.diedAt)
  if (!has) return null
  const marks: MapMark[] = []
  for (const n of game.nades ?? []) {
    if (n.placed === false) continue
    const c = chips.find((x) => x.id === n.id)
    if (c) marks.push({ id: n.id, x: n.x, y: n.y, yaw: n.yaw, kind: n.kind, color: n.color, left: c.left })
  }
  return <SquadMap map={game.me.map} squad={game.squad} meAlive={game.me.alive} marks={marks} />
}

/**
 * The Game tab for a given game state. Kept apart from the store so it can be shown with made-up data. `plans` is the
 * plans strip. Freeze time puts the plan and the buy first; a live round puts the map and the team first. On a phone on
 * its side and on bigger screens: two columns.
 */
const GameView = memo(function GameView({ game, rec, onClip, onJob, paused, plans }: { game: DeckGameState; rec: boolean; onClip: () => void; onJob: (shown: boolean) => void; paused?: boolean; plans?: ReactNode }) {
  const now = useNow(200, paused)
  const offset = clockOffset(game, now)
  const chips = nadeChips(game, now)
  const freeze = isFreeze(game)
  const live = !freeze && game.me.roundPhase === 'live'
  const job = useJob(game, !live)
  const root = useRef<HTMLDivElement>(null)
  useFlip(root, live ? 'live' : 'prep')
  const canLineup = rec && game.me.alive && game.me.roundPhase === 'live'
  return (
    <div ref={root} className={`scroll g${game.ago > 10 ? ' stale' : ''}`} data-ph={live ? 'live' : 'prep'}>
      <div className="g-col">
        <Slot k="top">
          <Top game={game} now={now} offset={offset} />
        </Slot>
        <Slot k="nades">
          <Nades chips={chips} />
        </Slot>
        <Slot k="job">{job && <Job job={job} cash={game.me.money} onOpen={() => onJob(job.shown)} />}</Slot>
        <Slot k="money">
          <Squad game={game} live={live} />
        </Slot>
        <Slot k="me">
          <Me game={game} />
        </Slot>
      </div>
      <div className="g-col">
        <Slot k="map">
          <MapSlot game={game} chips={chips} />
        </Slot>
        <Slot k="plans">{plans}</Slot>
        <Slot k="lineups">{freeze && <Lineups game={game} />}</Slot>
        <Slot k="acts">
          <div className="g-acts">
            <button type="button" className="big" disabled={!rec} onClick={onClip}>
              <Square color="var(--red)">
                <Filled name="film" size={22} />
              </Square>
              <span className="tx">
                {t('Clip')}
                <small>{rec ? t('Last 30 seconds') : t('Record is off on the PC')}</small>
              </span>
            </button>
            <button type="button" className="big" disabled={!canLineup} onClick={saveLineup}>
              <Square color="var(--violet)">
                <Filled name="plan" size={22} />
              </Square>
              <span className="tx">
                {t('Save lineup')}
                <small>{t('Right after you throw')}</small>
              </span>
            </button>
            <div className="wide">
              <MomentsEntry compact />
            </div>
          </div>
        </Slot>
        <Slot k="clip">
          <ClipCard />
        </Slot>
        <Slot k="hist">
          <History game={game} />
        </Slot>
        <Slot k="stats">
          <Stats game={game} />
        </Slot>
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

/**
 * `active`: this tab is on screen. A tab that is not keeps its last picture and costs nothing while the data streams in.
 * `onPlan` opens the Plan tab. `onBoard` puts the shown plan's board over the Game tab (PlanBoard in DeckApp); without
 * it, Your job opens the Plan tab.
 */
export function GamePanel({ active = true, onPlan, onBoard }: { active?: boolean; onPlan: () => void; onBoard?: () => void }) {
  const live = useStore(deck, (s) => s.state)
  const held = useRef(live)
  if (active) held.current = live
  const st = held.current
  const game = gameOf(st)
  if (!st) return <div className="loading">{t('Loading…')}</div>
  const strip = <PlanStrip gameMap={game?.me.map ?? ''} side={game?.me.team ? (game.me.team === 'CT' ? 1 : 0) : null} freeze={!!game && isFreeze(game)} onOpen={onPlan} />
  if (!game) {
    // Solo, or Record on without CS2: the Replay button is the whole point. CS2 connected later makes it automatic.
    if (st.rec) {
      return (
        <div className="g-empty">
          {strip}
          <div className="ge">
            <span className="ui-sq" data-size="xl" style={{ '--c': 'var(--red)' } as CSSProperties} aria-hidden="true">
              <Icon name="replay" size={30} sw={2} />
            </span>
            <h1 className="ui-h2">
              {t('Died? Tap Replay')}
              <Info text={t('You see the last seconds of your PC screen, slowed down. Connect CS2 on the PC and replays start by themselves.')} />
            </h1>
          </div>
          <div className="acts">
            <button type="button" className="big primary" onClick={() => { tick(); askReplay() }}>
              <Square color="var(--red)">
                <Icon name="replay" size={22} sw={2} />
              </Square>
              <span className="tx">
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
        {strip}
        <div className="ge">
          <span className="ui-sq" data-size="xl" style={{ '--c': 'var(--orange)' } as CSSProperties} aria-hidden="true">
            <Filled name="game" size={30} />
          </span>
          <h1 className="ui-h2">
            {st.solo ? t('Share your screen on the PC') : t('Waiting for Counter-Strike')}
            <Info text={st.solo ? t('On the PC, press Try it now and pick the screen CS2 is on. Then come back here.') : t('Your bomb timer, round clock and squad money show up here once CS2 is connected to Callout on the PC. Settings, then Game.')} />
          </h1>
        </div>
        <div className="acts">
          <MomentsEntry />
        </div>
      </div>
    )
  }
  return (
    <GameView
      game={game}
      rec={!!st.rec}
      onClip={clipNow}
      onJob={(shown) => (shown && onBoard ? onBoard() : onPlan())}
      paused={!active}
      plans={strip}
    />
  )
}
