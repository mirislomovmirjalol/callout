// The shared tactics board: draw on the real radar, everyone in the room sees it live. Used by the phone deck's Plan tab
// and by the PC's Plan sheet. Strokes live in the 1024 grid of the radar, so they line up on every screen.
import './tactics.css'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { mapFor, MAPS } from '@/deck/maps'
import { useStore } from '@/lib/store'
import { requestBoard, sendAdd, sendClear, sendDel, sendLive, tac, undoMine } from '@/lib/tactics'
import { addPoint, arrowParts, ARROW, boardKey, COLORS, GRID, newId, PEN, penPath, STROKE_W, strokeAt, type Stroke } from '@/lib/tactics-core'


type Tool = 'pen' | 'arrow' | 'erase'
const LAST_MAP = 'callout.plan.map'
const LIVE_GAP = 70
const ERASE_R = 16

const lastMap = () => {
  try {
    return localStorage.getItem(LAST_MAP) ?? ''
  } catch {
    return ''
  }
}
const known = (id: string) => MAPS.some((m) => m.id === id)

const StrokeEl = memo(function StrokeEl({ s, live }: { s: Stroke; live?: boolean }) {
  const color = COLORS[s.c] ?? COLORS[0]
  const common = { stroke: color, strokeWidth: STROKE_W, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none', opacity: live ? 0.7 : 1 }
  if (s.k === ARROW) {
    const a = arrowParts(s.p)
    if (!a) return null
    return (
      <g {...common}>
        <line x1={a.shaft[0]} y1={a.shaft[1]} x2={a.shaft[2]} y2={a.shaft[3]} />
        <polygon points={a.head.join(' ')} fill={color} />
      </g>
    )
  }
  return <path d={penPath(s.p)} {...common} />
})

const I = {
  pen: <path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19zM14.5 6.5l3 3" />,
  arrow: <path d="M5 19L19 5M10 5h9v9" />,
  erase: <path d="M8 19h11M5.5 14.5l8-9a2 2 0 0 1 2.9-.1l2.2 2.2a2 2 0 0 1 0 2.8L12 17.5a2 2 0 0 1-2.8 0l-3.6-3.6a1 1 0 0 1-.1-1.4z" />,
  undo: <path d="M9 7L4.5 11.5 9 16M5 11.5h9a5 5 0 0 1 0 10h-2" />,
  trash: <path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" />,
}
const Ic = ({ n }: { n: keyof typeof I }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {I[n]}
  </svg>
)

/** `gameMap` is the map the game is on ("de_mirage"); the board follows it until somebody picks another. */
export function Board({ gameMap = '' }: { gameMap?: string }) {
  const [picked, setPicked] = useState('')
  const [floor, setFloor] = useState<'upper' | 'lower'>('upper')
  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState(2)
  const [draft, setDraft] = useState<Stroke | null>(null)
  const [sure, setSure] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ s: Stroke; sent: number } | null>(null)
  const sureTimer = useRef(0)

  const g = gameMap.trim().toLowerCase()
  const mapId = picked || (known(g) ? g : known(lastMap()) ? lastMap() : MAPS[0].id)
  const def = mapFor(mapId)
  const fl = def.lower ? floor : 'upper'
  const key = boardKey(mapId, fl)
  const epoch = useStore(tac, (s) => s.epoch)
  const strokes = useStore(tac, (s) => s.boards[key])
  const liveAll = useStore(tac, (s) => s.live)
  const others = useMemo(() => Object.entries(liveAll).filter(([, v]) => v.key === key), [liveAll, key])

  // Ask the server for this board when it is shown and after every reconnect.
  useEffect(() => requestBoard(key), [key, epoch])
  useEffect(() => () => window.clearTimeout(sureTimer.current), [])

  const choose = (id: string) => {
    setPicked(id)
    setFloor('upper')
    try {
      localStorage.setItem(LAST_MAP, id)
    } catch {
      // private mode: it just will not be remembered
    }
  }

  const at = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * GRID, ((e.clientY - r.top) / r.height) * GRID]
  }
  const erase = (x: number, y: number) => {
    const hit = strokeAt(tac.get().boards[key] ?? [], x, y, ERASE_R)
    if (hit) sendDel(key, hit.id)
  }
  const down = (e: React.PointerEvent) => {
    if (e.button > 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const [x, y] = at(e)
    if (tool === 'erase') {
      drag.current = { s: { id: '', k: PEN, c: 0, p: [] }, sent: 0 }
      erase(x, y)
      return
    }
    const s: Stroke = { id: newId(), k: tool === 'arrow' ? ARROW : PEN, c: color, p: [] }
    addPoint(s.p, x, y)
    drag.current = { s, sent: 0 }
    setDraft({ ...s, p: [...s.p] })
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const [x, y] = at(e)
    if (tool === 'erase') return erase(x, y)
    if (d.s.k === ARROW) {
      const p = d.s.p.slice(0, 2)
      addPoint(p, x, y)
      d.s.p = p.length === 2 ? [p[0], p[1], Math.round(x), Math.round(y)] : p
    } else if (!addPoint(d.s.p, x, y)) return
    setDraft({ ...d.s, p: [...d.s.p] })
    const now = performance.now()
    if (now - d.sent >= LIVE_GAP && d.s.p.length >= 4) {
      d.sent = now
      sendLive(key, d.s)
    }
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    setDraft(null)
    if (!d || !d.s.id) return
    const { s } = d
    const len = s.p.length >= 4 ? Math.hypot(s.p[s.p.length - 2] - s.p[0], s.p[s.p.length - 1] - s.p[1]) : 0
    if (s.k === ARROW && len < 12) return
    sendAdd(key, { ...s, p: [...s.p] })
  }
  const cancel = () => {
    drag.current = null
    setDraft(null)
  }
  const clear = () => {
    if (!sure) {
      setSure(true)
      sureTimer.current = window.setTimeout(() => setSure(false), 2500)
      return
    }
    window.clearTimeout(sureTimer.current)
    setSure(false)
    sendClear(key)
  }

  const img = fl === 'lower' && def.lower ? def.lower.img : def.img
  return (
    <div className="tb">
      <div className="tb-in">
        <div className="tb-top">
          <select className="tb-map" aria-label="Map" value={mapId} onChange={(e) => choose(e.target.value)}>
            {MAPS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {def.lower && (
            <div className="tb-floor" role="group" aria-label="Floor">
              {(['upper', 'lower'] as const).map((f) => (
                <button key={f} type="button" aria-pressed={fl === f} onClick={() => setFloor(f)}>
                  {f === 'upper' ? 'Upper' : 'Lower'}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="tb-stage">
          <div className="tb-sq" data-tool={tool}>
            <img src={img} alt="" draggable={false} />
            <svg ref={svg} viewBox={`0 0 ${GRID} ${GRID}`} role="img" aria-label={`${def.name} tactics board`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
              {(strokes ?? []).map((s) => (
                <StrokeEl key={s.id} s={s} />
              ))}
              {others.map(([k, v]) => (
                <StrokeEl key={k} s={v.s} live />
              ))}
              {draft && <StrokeEl s={draft} />}
            </svg>
          </div>
        </div>
        <div className="tb-bar">
          <div className="tb-row" role="group" aria-label="Tools">
            {(['pen', 'arrow', 'erase'] as const).map((t) => (
              <button key={t} type="button" className="tb-btn" aria-pressed={tool === t} aria-label={t === 'erase' ? 'Eraser' : t === 'pen' ? 'Pen' : 'Arrow'} onClick={() => setTool(t)}>
                <Ic n={t} />
              </button>
            ))}
            <button type="button" className="tb-btn" aria-label="Undo my last stroke" onClick={() => undoMine(key)}>
              <Ic n="undo" />
            </button>
            <button type="button" className={`tb-btn${sure ? ' sure' : ''}`} aria-label={sure ? 'Tap again to clear everything' : 'Clear all'} onClick={clear}>
              {sure ? <span>Clear?</span> : <Ic n="trash" />}
            </button>
          </div>
          <div className="tb-row" role="group" aria-label="Colour">
            {COLORS.map((c, i) => (
              <button key={c} type="button" className="tb-btn tb-col" aria-pressed={color === i} aria-label={['White', 'Yellow', 'Red', 'Blue', 'Green'][i]} onClick={() => setColor(i)}>
                <span style={{ background: c }} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
