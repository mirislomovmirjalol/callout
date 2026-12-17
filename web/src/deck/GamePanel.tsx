// Game tab: game data only. The bomb, the squad map, how I died, me, the squad's money, my match numbers and the Clip button.
import { useEffect, useState } from 'react'
import type { DeckGameState } from '@/lib/game-types'
import { ClipCard } from './ClipCard'
import { command, deck } from './client'
import { Filled } from './icons'
import { bombView, buyCall, gameOf, grenadeList, gunName, lossBonus, lossStreak, nextRound } from './game-core'
import { SquadMap } from './SquadMap'
import { colorOf, tick } from './util'
import { useStore } from '@/lib/store'

const money = (n: number) => `$${n.toLocaleString('en-US')}`

function Bomb({ bomb }: { bomb: NonNullable<DeckGameState['bomb']> }) {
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
  const v = bombView(bomb, now)
  if ((bomb.state !== 'planted' && over) || now > bomb.blowsAt + 5000) return null
  const urgent = v.state === 'planted' && v.left <= 10
  return (
    <div className={`g-bomb ${v.state}${urgent ? ' urgent' : ''}`} role="timer" aria-label="Bomb">
      <div className="bt">
        <b className="num">{v.state === 'defused' ? 'Defused' : v.state === 'exploded' ? 'Exploded' : v.left.toFixed(v.left < 10 ? 1 : 0)}</b>
        {v.state === 'planted' && <small>{v.hint || 'Bomb planted'}</small>}
      </div>
      {v.state === 'planted' && (
        <div className="bbar" aria-hidden="true">
          <i style={{ transform: `scaleX(${v.frac})` }} />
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
    <section className={`g-card g-me${me.alive ? '' : ' dead'}`} aria-label="Me">
      <div className="hp">
        <b className="num">{hp}</b>
        <small>{me.alive ? 'HP' : 'Dead'}</small>
        <span className="hpbar" aria-hidden="true">
          <i style={{ transform: `scaleX(${hp / 100})` }} />
        </span>
      </div>
      <div className="mr">
      <div className="mi">
        <span className="chip2" title="Armor">
          <Shield />
          {me.armor}
        </span>
        <span className={`chip2${me.helmet ? '' : ' off'}`} title="Helmet">
          <Helmet />
          {me.helmet ? 'Helmet' : 'No helmet'}
        </span>
        {me.team === 'CT' && <span className={`chip2${me.defuseKit ? '' : ' off'}`}>{me.defuseKit ? 'Kit' : 'No kit'}</span>}
      </div>
      <div className="wp">
        <b>{gunName(me.weapon) || 'No weapon'}</b>
        {me.weapon && me.weapon !== 'knife' && (
          <span className="num">
            {me.ammo}
            <small> / {me.reserve}</small>
          </span>
        )}
      </div>
      </div>
      <div className="gr">
        {nades.length === 0 ? <small>No grenades</small> : nades.map((g) => <span key={g.name} className="chip2">{g.name}{g.n > 1 ? ` x${g.n}` : ''}</span>)}
      </div>
    </section>
  )
}

function Money({ game }: { game: DeckGameState }) {
  const me = game.me
  // The squad list has me with the PC's numbers; if it does not, add me.
  const rows = game.squad.some((m) => m.me) ? game.squad : [{ id: 'me', name: 'You', color: 0, me: true, alive: me.alive, money: me.money, primary: me.primary, health: me.health }, ...game.squad]
  const moneys = rows.map((m) => (m.me ? me.money : m.money))
  const total = moneys.reduce((a, b) => a + b, 0)
  const call = buyCall(moneys, lossBonus(lossStreak(me.wins, me.team)))
  const next = nextRound(me)
  return (
    <section className="g-card g-money" aria-label="Squad money">
      <header>
        <span>Squad money</span>
        <b className="num">{money(total)}</b>
        <span className={`call ${call === 'Full buy' ? 'full' : call === 'Force' ? 'force' : 'eco'}`}>{call}</span>
      </header>
      <ul>
        {rows.map((m) => (
          <li key={m.id} className={m.alive ? '' : 'dead'}>
            <i style={{ background: colorOf(m.color) }} />
            <span className="nm">{m.me ? 'You' : m.name}</span>
            <small>{gunName(m.primary)}</small>
            <b className="num">{money(m.me ? me.money : m.money)}</b>
          </li>
        ))}
      </ul>
      <footer>
        <span>Next round at least</span>
        <span>
          Win <b className="num">{money(next.win)}</b>
        </span>
        <span>
          Lose <b className="num">{money(next.lose)}</b>
        </span>
      </footer>
    </section>
  )
}

function Stats({ game }: { game: DeckGameState }) {
  const me = game.me
  const cells: [string, number][] = [['Kills', me.kills], ['Assists', me.assists], ['Deaths', me.deaths], ['Damage', me.roundDamage], ['MVPs', me.mvps]]
  return (
    <section className="g-stats" aria-label="Me this match">
      {cells.map(([k, v]) => (
        <div key={k}>
          <b className="num">{v}</b>
          <small>{k}</small>
        </div>
      ))}
    </section>
  )
}

/** The Game tab for a given game state. Kept apart from the store so it can be shown with made-up data. */
export function GameView({ game, rec, onClip }: { game: DeckGameState; rec: boolean; onClip: () => void }) {
  return (
    <div className={`g${game.ago > 10 ? ' stale' : ''}`}>
      <div className="g-l">
        <SquadMap map={game.me.map} squad={game.squad} meAlive={game.me.alive} />
      </div>
      <div className="g-r">
        {game.bomb && <Bomb bomb={game.bomb} />}
        <ClipCard />
        <Me game={game} />
        <Money game={game} />
        <Stats game={game} />
        <button type="button" className="big clipbtn" disabled={!rec} onClick={onClip}>
          <Filled name="film" size={24} />
          <span>
            Clip
            <small>{rec ? 'Save the last 30 seconds' : 'Turn on Record on the PC'}</small>
          </span>
        </button>
      </div>
    </div>
  )
}

export function GamePanel() {
  const st = useStore(deck, (s) => s.state)
  const game = gameOf(st)
  if (!st) return <div className="loading">Loading…</div>
  if (!game) {
    return (
      <p className="hint g-none" role="note">
        Connect CS2 on the PC (Settings, Game)
      </p>
    )
  }
  return (
    <GameView
      game={game}
      rec={!!st.rec}
      onClip={() => {
        tick()
        command({ action: 'clip' })
      }}
    />
  )
}
