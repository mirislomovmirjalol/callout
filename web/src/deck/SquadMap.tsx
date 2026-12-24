// The squad map (styles in game.css): Valve's radar image, everyone's round trail (faint to bright), a dot with facing, an X where someone died, a 10 s replay.
// Floors, a 180 degree turn and a 2x follow-me zoom are local to the phone.
import { t } from '@/lib/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GamePos, SquadMember } from '@/lib/game/game-types'
import { fitTransform, posAt, replayWindow, REPLAY_MS, toPx, unwrapAngle } from './game-core'
import { floorOf, mapFor, type MapDef } from './maps'
import { colorOf } from './util'

export interface MapMark {
  id: string
  x: number
  y: number
  yaw: number
  kind: 'smoke' | 'molotov' | 'flash' | 'he'
  color: number
  /** Seconds left, 0 = gone. */
  left: number
}

type Floor = 'upper' | 'lower'
const CHUNKS = 24
const rotKey = (id: string) => `callout.map.rot.${id}`
const readRot = (id: string) => {
  try {
    return localStorage.getItem(rotKey(id)) === '1'
  } catch {
    return false
  }
}

function Radar({ def, floor, rot }: { def: MapDef; floor: Floor; rot: boolean }) {
  if (def.fit || !def.img) {
    return <g className="gm-floor" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <path key={i} className="gm-grid" d={`M${(i + 1) * 128} 0V1024M0 ${(i + 1) * 128}H1024`} />)}</g>
  }
  return <image href={floor === 'lower' && def.lower ? def.lower.img : def.img} x={0} y={0} width={1024} height={1024} className="gm-radar" transform={rot ? 'rotate(180 512 512)' : undefined} />
}

interface Spot {
  id: string
  x: number
  y: number
  yaw: number
}

function Dot({ s, name, color, me, still, dim }: { s: Spot; name: string; color: string; me: boolean; still: boolean; dim: boolean }) {
  return (
    <g className={`gm-dot${still ? ' still' : ''}${dim ? ' off' : ''}`} style={{ transform: `translate(${s.x}px, ${s.y}px)`, ['--c' as string]: color } as React.CSSProperties}>
      <g className="gm-face" style={{ transform: `rotate(${-s.yaw}deg)` }}>
        <path d="M0 0L66-26A71 71 0 0 1 66 26z" />
      </g>
      {me && <circle r={38} className="gm-me" />}
      <circle r={me ? 25 : 21} className="gm-pt" />
      {!me && <text className="gm-tag" x={29} y={-27}>{name.slice(0, 8)}</text>}
    </g>
  )
}

function Cross({ x, y, color, dim }: { x: number; y: number; color: string; dim: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`} className={`gm-x${dim ? ' off' : ''}`} style={{ ['--c' as string]: color } as React.CSSProperties}>
      <path className="gm-x-o" d="M-20-20L20 20M20-20L-20 20" />
      <path d="M-20-20L20 20M20-20L-20 20" />
    </g>
  )
}

const GLYPH: Record<MapMark['kind'], string> = {
  smoke: 'M-9 4a7 7 0 0 1 2-13a8 8 0 0 1 14 2a6 6 0 0 1 0 11z',
  molotov: 'M0-12C9-4 9 3 0 10C-9 3-9-4 0-12z',
  flash: 'M0-12L3-3L12 0L3 3L0 12L-3 3L-12 0L-3-3z',
  he: 'M-6 2a7 7 0 1 0 14 0a7 7 0 1 0-14 0M2-5L5-11',
}

function Mark({ k, x, y, rot }: { k: MapMark; x: number; y: number; rot: boolean }) {
  const deg = -k.yaw + (rot ? 180 : 0)
  return (
    <g transform={`translate(${x} ${y})`} className="gm-mark" style={{ ['--c' as string]: colorOf(k.color) } as React.CSSProperties}>
      <g transform={`rotate(${deg})`}>
        <path d="M30 0H62M52-8L62 0L52 8" className="gm-arrow" />
      </g>
      <circle r={22} className="gm-mark-bg" />
      <path d={GLYPH[k.kind]} transform="scale(.8)" className="gm-glyph" />
      <text y={42} className="gm-sec">{Math.ceil(k.left)}</text>
    </g>
  )
}

interface P2 {
  x: number
  y: number
  f: Floor
}

/** A round-long path as pieces of rising opacity (old faint, new bright); pieces on the other floor are barely visible. */
function pieces(pts: P2[], shown: Floor): { d: string; o: number }[] {
  const n = pts.length
  const out: { b: number; dim: boolean; p: string[] }[] = []
  let cur: (typeof out)[number] | null = null
  let prev = ''
  pts.forEach((p, i) => {
    const b = Math.min(CHUNKS - 1, Math.floor((i / n) * CHUNKS))
    const dim = p.f !== shown
    const at = `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`
    if (!cur || cur.b !== b || cur.dim !== dim) {
      cur = { b, dim, p: prev ? [prev] : [] }
      out.push(cur)
    }
    cur.p.push(at)
    prev = at
  })
  return out.filter((c) => c.p.length > 1).map((c) => ({ d: c.p.join(' '), // Start of the round almost clear, now fully solid; eased so the recent part stays strong.
    o: (0.06 + 0.94 * Math.pow((c.b + 1) / CHUNKS, 1.6)) * (c.dim ? 0.2 : 1) }))
}

/** `replay`: play the last 10 s once on its own at this speed (the death replay), then call `onDone`. */
export function SquadMap({ map, squad, meAlive, marks, replay }: { map: string; squad: SquadMember[]; meAlive: boolean; marks?: MapMark[]; replay?: { speed: number; onDone: () => void } }) {
  const base = useMemo(() => mapFor(map), [map])
  const trails = squad.map((m) => m.trail)
  const win = replayWindow(trails)
  const [t0, setT0] = useState<number | null>(null)
  const [rt, setRt] = useState(0)
  const raf = useRef(0)
  const [rot, setRot] = useState(() => readRot(base.id))
  const [zoom, setZoom] = useState(false)
  const [flip, setFlip] = useState(false)

  useEffect(() => setRot(readRot(base.id)), [base.id])
  const turn = () => {
    setRot(!rot)
    try {
      localStorage.setItem(rotKey(base.id), rot ? '0' : '1')
    } catch {
      // not saved, still turned
    }
  }

  useEffect(() => {
    if (t0 === null) return
    const step = () => {
      const t = (performance.now() - t0) * (replay?.speed ?? 1)
      if (t >= REPLAY_MS) {
        setT0(null)
        setRt(0)
        replay?.onDone()
        return
      }
      setRt(t)
      raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf.current)
  }, [t0])
  // The death replay starts by itself, once; with no trail to show it is over at once.
  const auto = useRef(false)
  useEffect(() => {
    if (!replay || auto.current) return
    auto.current = true
    if (win) setT0(performance.now())
    else replay.onDone()
  })
  // Alive again (new round): the replay is over.
  useEffect(() => {
    if (meAlive) setT0(null)
  }, [meAlive])
  const replaying = t0 !== null && !!win

  const tf = useMemo(() => {
    if (!base.fit) return base
    const pts: { x: number; y: number }[] = []
    for (const m of squad) {
      pts.push(...m.trail)
      if (m.diedAt) pts.push(m.diedAt)
    }
    return fitTransform(pts)
  }, [base, squad])
  const px = useCallback(
    (p: { x: number; y: number }): [number, number] => {
      const [x, y] = toPx(tf, p.x, p.y)
      return rot ? [1024 - x, 1024 - y] : [x, y]
    },
    [tf, rot],
  )
  // Every trail in map pixels and the pieces drawn from it: worked out once per snapshot, floor, turn and fit,
  // not on every render (the countdown and the replay render many times a second).
  const paths = useMemo(() => squad.map((m) => m.trail.map((p) => ({ ...(([x, y]) => ({ x, y }))(px(p)), f: floorOf(base, p.z) }))), [squad, px, base])

  // The floor I am on is shown; the toggle looks at the other one.
  const meLast = squad.find((m) => m.me)?.trail.at(-1)
  const mine = floorOf(base, meLast?.z ?? 0)
  useEffect(() => setFlip(false), [mine, base.id])
  const shown: Floor = flip ? (mine === 'upper' ? 'lower' : 'upper') : mine
  const fl = (z: number) => floorOf(base, z)

  // Facing is kept continuous so the wedge turns the short way.
  const yaws = useRef(new Map<string, number>())
  const spin = (id: string, yaw: number) => {
    const v = unwrapAngle(yaws.current.get(id) ?? yaw, yaw + (rot ? 180 : 0))
    yaws.current.set(id, v)
    return v
  }

  const at = win ? win.from + rt : 0
  const dots: { m: SquadMember; s: Spot; dim: boolean }[] = []
  const crosses: { m: SquadMember; x: number; y: number; dim: boolean }[] = []
  const drawn = useMemo(() => (replaying ? null : paths.map((pts) => (pts.length > 1 ? pieces(pts, shown) : null))), [paths, shown, replaying])
  const lines: { m: SquadMember; pc: { d: string; o: number }[] }[] = []
  squad.forEach((m, mi) => {
    if (replaying) {
      const died = m.diedAt && at >= m.diedAt.at
      if (died && m.diedAt) {
        const [x, y] = px(m.diedAt)
        crosses.push({ m, x, y, dim: fl(m.diedAt.z) !== shown })
      } else {
        const p = posAt(m.trail, at)
        if (p) {
          const [x, y] = px(p)
          dots.push({ m, s: { id: m.id, x, y, yaw: spin(m.id, p.yaw) }, dim: fl(p.z) !== shown })
        }
      }
      // The trail as far as the replay has come: the stored points in the window, then the interpolated one (as trailUntil does).
      const until = died && m.diedAt ? m.diedAt.at : at
      const tp = m.trail
      let lo = 0
      while (lo < tp.length && tp[lo].at < win!.from) lo++
      let hi = lo
      while (hi < tp.length && tp[hi].at <= until) hi++
      const pts = paths[mi].slice(lo, hi)
      if (hi === 0 || tp[hi - 1].at < until) {
        const cur = posAt(tp, until)
        if (cur) pts.push({ ...(([x, y]) => ({ x, y }))(px(cur)), f: fl(cur.z) })
      }
      if (pts.length > 1) lines.push({ m, pc: pieces(pts, shown) })
    } else {
      const last = m.trail[m.trail.length - 1] as GamePos | undefined
      const grave = m.diedAt ?? last
      const pc = drawn?.[mi]
      if (pc) lines.push({ m, pc })
      if (!m.alive) {
        if (grave) {
          const [x, y] = px(grave)
          crosses.push({ m, x, y, dim: fl(grave.z) !== shown })
        }
      } else if (last) {
        const [x, y] = px(last)
        dots.push({ m, s: { id: m.id, x, y, yaw: spin(m.id, last.yaw) }, dim: fl(last.z) !== shown })
      }
    }
  })

  // Zoom: the world is moved so that I am in the middle; it follows me smoothly through the CSS transition.
  const z = zoom ? 2 : 1
  const meDot = dots.find((d) => d.m.me)
  const cx = Math.min(1024 - 512 / z, Math.max(512 / z, meDot?.s.x ?? 512))
  const cy = Math.min(1024 - 512 / z, Math.max(512 / z, meDot?.s.y ?? 512))
  const world = `translate(512px, 512px) scale(${z}) translate(${-cx}px, ${-cy}px)`
  const spots = shown === 'upper' && !base.fit ? base.spots.filter((p) => p.t === 'A' || p.t === 'B') : []

  return (
    <div className="gm" onDoubleClick={() => setZoom(!zoom)}>
      <svg viewBox="0 0 1024 1024" role="img" aria-label={t('Squad on {map}', { map: base.name })}>
        <g className="gm-world" style={{ transform: world }}>
          <Radar def={base} floor={shown} rot={rot} />
          <g className="gm-labels" aria-hidden="true">
            {spots.map((p) => {
              const [x, y] = rot ? [1024 - p.x * 1024, 1024 - p.y * 1024] : [p.x * 1024, p.y * 1024]
              return <text key={p.t} x={x} y={y}>{p.t}</text>
            })}
          </g>
          {lines.map(({ m, pc }) => pc.map((c, i) => <polyline key={`${m.id}o${i}`} points={c.d} className="gm-trail-o" style={{ opacity: c.o * 0.45 }} />))}
          {lines.map(({ m, pc }) => pc.map((c, i) => <polyline key={`${m.id}c${i}`} points={c.d} className="gm-trail" style={{ opacity: c.o, ['--c' as string]: colorOf(m.color) } as React.CSSProperties} />))}
          {crosses.map(({ m, x, y, dim }) => <Cross key={m.id} x={x} y={y} color={colorOf(m.color)} dim={dim} />)}
          {(marks ?? []).filter((k) => k.left > 0).map((k) => {
            const [x, y] = px(k)
            return <Mark key={k.id} k={k} x={x} y={y} rot={rot} />
          })}
          {dots.map(({ m, s, dim }) => <Dot key={m.id} s={s} name={m.name} color={colorOf(m.color)} me={m.me} still={replaying} dim={dim} />)}
        </g>
      </svg>
      <span className="gm-name">{base.name}</span>
      {dots.length === 0 && crosses.length === 0 && <span className="gm-wait">{t('CS2 sends positions only while you spectate')}</span>}
      {!replay && <div className="gm-tools">
        {base.lower && <button type="button" onClick={() => setFlip(!flip)} aria-label={t('Switch floor')}>{shown === 'upper' ? t('Upper') : t('Lower')}</button>}
        <button type="button" onClick={turn} aria-pressed={rot} aria-label={t('Turn the map around')}>180°</button>
        <button type="button" onClick={() => setZoom(!zoom)} aria-pressed={zoom} aria-label={t('Zoom')}>{zoom ? '1x' : '2x'}</button>
      </div>}
      {!replay && !meAlive && win && (
        <button type="button" className="gm-replay" onClick={() => (replaying ? (setT0(null), setRt(0)) : setT0(performance.now()))}>
          {replaying ? `${Math.ceil((REPLAY_MS - rt) / 1000)} s` : t('Replay')}
        </button>
      )}
    </div>
  )
}
