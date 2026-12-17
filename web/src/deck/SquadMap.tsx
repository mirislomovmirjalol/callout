// The squad map: our own simple outline of the map, a dot for everyone with facing, an X where someone died, and a 10 s replay.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GamePos, SquadMember } from '@/lib/game-types'
import { fitTransform, posAt, replayWindow, REPLAY_MS, toPx, trailUntil, unwrapAngle } from './game-core'
import { mapFor, type MapDef } from './maps'
import { colorOf } from './util'

function Outline({ def }: { def: MapDef }) {
  return (
    <g className="gm-floor" aria-hidden="true">
      {def.fit && Array.from({ length: 7 }, (_, i) => <path key={i} className="gm-grid" d={`M${(i + 1) * 128} 0V1024M0 ${(i + 1) * 128}H1024`} />)}
      {def.rooms.map(([x, y, w, h], i) => <rect key={i} x={x} y={y} width={w} height={h} rx={26} />)}
      {def.lanes.map((l, i) => <polyline key={i} points={l.p.map((p) => p.join(' ')).join(' ')} strokeWidth={l.w} />)}
    </g>
  )
}

function Labels({ def }: { def: MapDef }) {
  return (
    <g className="gm-labels" aria-hidden="true">
      {def.labels.map((l) => (
        <text key={l.t} x={l.x} y={l.y} className={l.big ? 'big' : undefined}>
          {l.t}
        </text>
      ))}
    </g>
  )
}

interface Spot {
  id: string
  x: number
  y: number
  yaw: number
}

function Dot({ s, color, me, still }: { s: Spot; color: string; me: boolean; still: boolean }) {
  return (
    <g className={`gm-dot${still ? ' still' : ''}`} style={{ transform: `translate(${s.x}px, ${s.y}px)`, ['--c' as string]: color } as React.CSSProperties}>
      <g className="gm-face" style={{ transform: `rotate(${-s.yaw}deg)` }}>
        <path d="M0 0L58-23A62 62 0 0 1 58 23z" />
      </g>
      {me && <circle r={31} className="gm-me" />}
      <circle r={21} className="gm-pt" />
    </g>
  )
}

function Cross({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`} className="gm-x" style={{ ['--c' as string]: color } as React.CSSProperties}>
      <path d="M-17-17L17 17M17-17L-17 17" />
    </g>
  )
}

export function SquadMap({ map, squad, meAlive }: { map: string; squad: SquadMember[]; meAlive: boolean }) {
  const base = useMemo(() => mapFor(map), [map])
  const trails = squad.map((m) => m.trail)
  const win = replayWindow(trails)
  const [t0, setT0] = useState<number | null>(null)
  const [rt, setRt] = useState(0)
  const raf = useRef(0)

  useEffect(() => {
    if (t0 === null) return
    const step = () => {
      const t = performance.now() - t0
      if (t >= REPLAY_MS) {
        setT0(null)
        setRt(0)
        return
      }
      setRt(t)
      raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf.current)
  }, [t0])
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
  const px = (p: { x: number; y: number }) => toPx(tf, p.x, p.y)

  // Facing is kept continuous so the wedge turns the short way.
  const yaws = useRef(new Map<string, number>())
  const spin = (id: string, yaw: number) => {
    const v = unwrapAngle(yaws.current.get(id) ?? yaw, yaw)
    yaws.current.set(id, v)
    return v
  }

  const at = win ? win.from + rt : 0
  const dots: { m: SquadMember; s: Spot }[] = []
  const crosses: { m: SquadMember; x: number; y: number }[] = []
  const lines: { m: SquadMember; pts: string }[] = []
  for (const m of squad) {
    if (replaying) {
      const died = m.diedAt && at >= m.diedAt.at
      if (died && m.diedAt) {
        const [x, y] = px(m.diedAt)
        crosses.push({ m, x, y })
      } else {
        const p = posAt(m.trail, at)
        if (p) {
          const [x, y] = px(p)
          dots.push({ m, s: { id: m.id, x, y, yaw: p.yaw } })
        }
      }
      const tr = trailUntil(m.trail, died && m.diedAt ? m.diedAt.at : at).filter((p) => p.at >= win!.from)
      if (tr.length > 1) lines.push({ m, pts: tr.map((p: GamePos) => px(p).join(' ')).join(' ') })
    } else {
      const last = m.trail[m.trail.length - 1] as GamePos | undefined
      const grave = m.diedAt ?? last
      if (!m.alive) {
        if (grave) {
          const [x, y] = px(grave)
          crosses.push({ m, x, y })
        }
      } else if (last) {
        const [x, y] = px(last)
        dots.push({ m, s: { id: m.id, x, y, yaw: spin(m.id, last.yaw) } })
      }
    }
  }

  return (
    <div className="gm">
      <svg viewBox="0 0 1024 1024" role="img" aria-label={`Squad on ${base.name}`}>
        <Outline def={base} />
        <Labels def={base} />
        {lines.map(({ m, pts }) => (
          <polyline key={m.id} points={pts} className="gm-trail" style={{ ['--c' as string]: colorOf(m.color) } as React.CSSProperties} />
        ))}
        {crosses.map(({ m, x, y }) => <Cross key={m.id} x={x} y={y} color={colorOf(m.color)} />)}
        {dots.map(({ m, s }) => <Dot key={m.id} s={s} color={colorOf(m.color)} me={m.me} still={replaying} />)}
      </svg>
      <span className="gm-name">{base.name}</span>
      {!meAlive && win && (
        <button type="button" className="gm-replay" onClick={() => (replaying ? (setT0(null), setRt(0)) : setT0(performance.now()))}>
          {replaying ? `${Math.ceil((REPLAY_MS - rt) / 1000)} s` : 'Replay'}
        </button>
      )}
    </div>
  )
}
