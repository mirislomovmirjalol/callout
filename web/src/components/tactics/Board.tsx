// The radar with a plan's drawings: each role's paths (arrows), spots and where its nades land, in the role's colour.
// One role can be in focus (bright, the others faded): "your job". With `edit`, the builder draws on one role.
// Everything is in the 1024 grid of the radar, so it lines up on every screen. Drawings live in the plan itself.
import '@/ui/screens/plan.css'
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { mapFor } from '@/deck/maps'
import { t } from '@/lib/i18n'
import { MAX_MARKS, ROLE_COLORS, simplify, type Mark, type Nade, type Plan, type Role } from '@/lib/game/playbook-core'
import { addPoint, GRID, penPath } from '@/lib/game/tactics-core'

export type Tool = 'path' | 'nade' | 'spot' | 'erase'

export interface BoardEdit {
  role: string
  tool: Tool
  /** The grenade the nade tool puts down. */
  nade: 0 | 1 | 2 | 3
  /** A nade of the role (index) waiting for its landing spot: the next tap places it. */
  placing: number | null
  onChange: (plan: Plan, what: 'path' | 'spot' | 'nade' | 'place' | 'erase') => void
}

const NADE_PATH = [
  'M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.5-1A4.5 4.5 0 0 1 17 18z',
  'M13 2L5 14h6l-1 8 8-12h-6z',
  'M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-10z',
  'M12 8a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM12 8V4h3',
]
const NADE_TINT = ['#d9dee6', '#ffd60a', '#ff8a3d', '#ff5a5f']
const HIT = 30
const W = 8

const color = (r: Role) => ROLE_COLORS[r.c % ROLE_COLORS.length]
const onFloor = (f: 1 | undefined, lower: boolean) => (f === 1) === lower

/** The arrowhead at the end of a path: a triangle along its last stretch. */
function head(p: number[]): string | null {
  const n = p.length / 2
  if (n < 2) return null
  const x1 = p[n * 2 - 2], y1 = p[n * 2 - 1]
  let i = n - 2
  while (i > 0 && Math.hypot(x1 - p[i * 2], y1 - p[i * 2 + 1]) < 24) i--
  const x0 = p[i * 2], y0 = p[i * 2 + 1]
  const len = Math.hypot(x1 - x0, y1 - y0)
  if (len < 1) return null
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len
  const hl = 30, hw = 17
  const bx = x1 - ux * hl, by = y1 - uy * hl
  return [x1 + ux * 4, y1 + uy * 4, bx - uy * hw, by + ux * hw, bx + uy * hw, by - ux * hw].map((v) => v.toFixed(0)).join(' ')
}

const PathEl = memo(function PathEl({ p, c, walk, delay }: { p: number[]; c: string; walk?: boolean; delay?: number }) {
  const h = head(p)
  const style = walk ? ({ '--d': `${delay ?? 0}ms` } as CSSProperties) : undefined
  return (
    <g className={walk ? 'pl-walk' : undefined} style={style}>
      <path d={penPath(p)} stroke="rgba(0,0,0,.55)" strokeWidth={W + 5} fill="none" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      <path d={penPath(p)} stroke={c} strokeWidth={W} fill="none" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      {h && <polygon className="pl-head" points={h} fill={c} stroke="rgba(0,0,0,.55)" strokeWidth={3} strokeLinejoin="round" />}
    </g>
  )
})

function SpotEl({ x, y, c }: { x: number; y: number; c: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r={17} fill="rgba(0,0,0,.5)" />
      <circle cx={x} cy={y} r={12} fill={c} stroke="#fff" strokeWidth={4} />
    </g>
  )
}

function NadeEl({ n, i, c }: { n: Nade; i: number; c: string }) {
  if (!n.p) return null
  const [x, y] = n.p
  const tint = NADE_TINT[n.k] ?? NADE_TINT[0]
  return (
    <g>
      <circle cx={x} cy={y} r={26} fill="rgba(10,12,16,.82)" stroke={c} strokeWidth={5} />
      <g transform={`translate(${x - 15} ${y - 15}) scale(1.25)`} fill={n.k === 3 ? 'none' : tint} stroke={tint} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
        <path d={NADE_PATH[n.k] ?? NADE_PATH[0]} />
      </g>
      <circle cx={x + 20} cy={y - 20} r={12} fill={c} />
      <text x={x + 20} y={y - 15.5} textAnchor="middle" fontSize={15} fontWeight={700} fill="#0b0d10">
        {i + 1}
      </text>
    </g>
  )
}

/** One role's drawing on one floor. */
function RoleLayer({ role, lower, walk, order }: { role: Role; lower: boolean; walk?: boolean; order: number }) {
  const c = color(role)
  return (
    <>
      {(role.d ?? []).map((d, i) =>
        !onFloor(d.f, lower) ? null : d.k === 0 ? <PathEl key={`d${i}`} p={d.p} c={c} walk={walk} delay={order * 900 + i * 250} /> : <SpotEl key={`d${i}`} x={d.p[0]} y={d.p[1]} c={c} />,
      )}
      {role.g.map((n, i) => (onFloor(n.f, lower) ? <NadeEl key={`g${i}`} n={n} i={i} c={c} /> : null))}
    </>
  )
}

/**
 * `focus`: the role drawn bright on top, the others faded (null: all the same). `walk`: change it to play every role's
 * paths drawing themselves, one role after another (for explaining in freeze time).
 */
export function Board({ mapId, plan, focus = null, edit, walk = 0, className }: { mapId: string; plan: Plan; focus?: string | null; edit?: BoardEdit; walk?: number; className?: string }) {
  const [floor, setFloor] = useState<'upper' | 'lower'>('upper')
  const [draft, setDraft] = useState<number[] | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number[] | null>(null)
  const def = mapFor(mapId)
  const lower = !!def.lower && floor === 'lower'
  useEffect(() => setFloor('upper'), [mapId])

  const at = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [Math.max(0, Math.min(GRID, ((e.clientX - r.left) / r.width) * GRID)), Math.max(0, Math.min(GRID, ((e.clientY - r.top) / r.height) * GRID))]
  }
  const role = edit ? plan.r.find((r) => r.id === edit.role) : undefined
  const put = (f: (r: Role) => Role, what: Parameters<BoardEdit['onChange']>[1]) => edit && role && edit.onChange({ ...plan, r: plan.r.map((r) => (r.id === role.id ? f(r) : r)) }, what)
  const fl = lower ? ({ f: 1 } as const) : {}

  const down = (e: React.PointerEvent) => {
    if (!edit || !role || e.button > 0) return
    const [x, y] = at(e)
    const p: [number, number] = [Math.round(x), Math.round(y)]
    if (edit.placing !== null && role.g[edit.placing]) {
      const i = edit.placing
      return put((r) => ({ ...r, g: r.g.map((n, j) => (j === i ? { k: n.k, t: n.t, p, ...fl } : n)) }), 'place')
    }
    if (edit.tool === 'spot') return put((r) => ({ ...r, d: [...(r.d ?? []), { k: 1 as const, p, ...fl }].slice(-MAX_MARKS) }), 'spot')
    if (edit.tool === 'nade') return put((r) => (r.g.length >= 12 ? r : { ...r, g: [...r.g, { k: edit.nade, t: '', p, ...fl }] }), 'nade')
    if (edit.tool === 'erase') return erase(x, y)
    e.currentTarget.setPointerCapture(e.pointerId)
    const pts: number[] = []
    addPoint(pts, x, y)
    drag.current = pts
    setDraft([...pts])
  }
  const erase = (x: number, y: number) => {
    if (!role) return
    let best = HIT
    let hit: { kind: 'd' | 'g'; i: number } | null = null
    ;(role.d ?? []).forEach((d, i) => {
      if (!onFloor(d.f, lower)) return
      for (let j = 0; j < d.p.length; j += 2) {
        const dist = Math.hypot(d.p[j] - x, d.p[j + 1] - y)
        if (dist < best) {
          best = dist
          hit = { kind: 'd', i }
        }
      }
    })
    role.g.forEach((n, i) => {
      if (!n.p || !onFloor(n.f, lower)) return
      const dist = Math.hypot(n.p[0] - x, n.p[1] - y)
      if (dist < best) {
        best = dist
        hit = { kind: 'g', i }
      }
    })
    const h = hit as { kind: 'd' | 'g'; i: number } | null
    if (!h) return
    // A nade keeps its line in the list; only its spot on the radar goes.
    if (h.kind === 'd') put((r) => ({ ...r, d: (r.d ?? []).filter((_, j) => j !== h.i) }), 'erase')
    else put((r) => ({ ...r, g: r.g.map((n, j) => (j === h.i ? { k: n.k, t: n.t } : n)) }), 'erase')
  }
  const move = (e: React.PointerEvent) => {
    const pts = drag.current
    if (!pts) return
    const [x, y] = at(e)
    if (addPoint(pts, x, y)) setDraft([...pts])
  }
  const up = () => {
    const pts = drag.current
    drag.current = null
    setDraft(null)
    if (!pts || pts.length < 4) return
    const len = Math.hypot(pts[pts.length - 2] - pts[0], pts[pts.length - 1] - pts[1])
    if (len < 16) return
    const mark: Mark = { k: 0, p: simplify(pts), ...fl }
    put((r) => ({ ...r, d: [...(r.d ?? []), mark].slice(-MAX_MARKS) }), 'path')
  }
  const cancel = () => {
    drag.current = null
    setDraft(null)
  }

  // The role in focus goes on top; walk-through order is the plan's.
  const order = plan.r.map((r, i) => ({ r, i }))
  const sorted = focus ? [...order.filter((x) => x.r.id !== focus), ...order.filter((x) => x.r.id === focus)] : order
  const img = lower && def.lower ? def.lower.img : def.img
  const placing = edit && edit.placing !== null
  return (
    <div className={`pl-sq${className ? ` ${className}` : ''}`} data-tool={edit ? (placing ? 'nade' : edit.tool) : 'view'}>
      <img src={img} alt="" draggable={false} />
      {def.lower && (
        <div className="pl-floor" role="group" aria-label={t('Floor')}>
          {(['upper', 'lower'] as const).map((f) => (
            <button key={f} type="button" aria-pressed={floor === f} onClick={() => setFloor(f)}>
              {f === 'upper' ? t('Upper') : t('Lower')}
            </button>
          ))}
        </div>
      )}
      <svg ref={svg} viewBox={`0 0 ${GRID} ${GRID}`} role="img" aria-label={t('{map} plan', { map: def.name })} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        {sorted.map(({ r, i }) => (
          <g key={walk ? `${r.id}-${walk}` : r.id} className="pl-layer" data-faded={(focus && r.id !== focus) || undefined}>
            <RoleLayer role={r} lower={lower} walk={walk > 0} order={i} />
          </g>
        ))}
        {draft && role && <PathEl p={draft} c={color(role)} />}
      </svg>
    </div>
  )
}
