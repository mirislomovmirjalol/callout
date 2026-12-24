// The plan builder: full screen on a phone, a large window on a desktop. Opened by openPlanBuilder({map?, plan?}).
// New plan: map, side and a starter (A execute, B execute, mid, rush, default, retake, save) give a usable plan in one
// tap. Then the radar: pick a role, pick a tool (path, a grenade, spot, erase), draw. Every change saves by itself
// (lib/game/playbook.ts); undo takes the last one back; delete offers an undo toast. Keys on a desktop: 1-6 roles, P path,
// S F M H grenades, O spot, E erase, Ctrl/Cmd+Z undo, Escape closes.
import '@/ui/screens/plan.css'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ACTIVE, mapFor, MAPS } from '@/deck/maps'
import { gameStore } from '@/lib/game/game'
import { success, tap } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { MAX_ROLES, newRole, ROLE_COLORS, SHOP, type Plan, type Role } from '@/lib/game/playbook-core'
import { deletePlan, playbook, savePlan, type PlanItem } from '@/lib/game/playbook'
import { STARTERS, starterPlan } from '@/lib/game/playbook-starters'
import { sessionStore } from '@/lib/call/session-state'
import { useStore } from '@/lib/app/store'
import { plans, sendShow } from '@/lib/game/tactics'
import { IconButton } from '@/ui/kit'
import { Board, type Tool } from './Board'
import { money, nadeName, roleColor, Side } from './Job'
import { NadeIcon } from './NadeIcon'
import { builder, closePlanBuilder } from './open-builder'
import { useInRoom } from './people'
import { rememberMap, usePlanMap } from './plan-state'
import { offerUndo } from './undo'

const strip = (x: PlanItem): Plan => {
  const { m: _m, at: _a, c: _c, gone: _g, ...p } = x
  return p
}

/** A text field that saves when you leave it or press Enter (one undo step per edit, not per key). */
function Field({ value, onCommit, max, label, placeholder, className }: { value: string; onCommit: (v: string) => void; max: number; label: string; placeholder?: string; className?: string }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <input
      className={`pl-in${className ? ` ${className}` : ''}`}
      value={v}
      maxLength={max}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value && onCommit(v.trim())}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

export default function PlanBuilder() {
  const want = useStore(builder, (s) => s)
  const gameMap = useStore(gameStore, (s) => s.live?.map ?? '')
  const auto = usePlanMap(gameMap)
  const [id, setId] = useState<string | null>(want.plan)
  const item = useStore(playbook, (s) => (id ? s.items.find((x) => x.id === id && !x.gone) : undefined))
  const root = useRef<HTMLDivElement>(null)

  // A new request while open (another screen asked for another plan) starts over on it.
  useEffect(() => setId(want.plan), [want.plan, want.map])
  useEffect(() => {
    root.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('input,select,textarea')) closePlanBuilder()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="pl-scrim pl-b-scrim" onPointerDown={(e) => e.target === e.currentTarget && closePlanBuilder()}>
      <div ref={root} className="pl-builder" role="dialog" aria-modal="true" aria-label={item ? item.n : t('New plan')} tabIndex={-1}>
        {item ? <Editor key={item.id} item={item} /> : <Start key={want.map ?? auto} map={want.map ?? auto} onMade={setId} />}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ step 1: map, side, starter */

function Start({ map: first, onMade }: { map: string; onMade: (id: string) => void }) {
  const [map, setMap] = useState(first)
  const [side, setSide] = useState<0 | 1>(0)
  const [more, setMore] = useState(!MAPS.slice(0, ACTIVE).some((m) => m.id === first))
  const [full, setFull] = useState(false)
  const make = (kind: (typeof STARTERS)[0][number]['kind'], name: string) => {
    const plan = starterPlan(map, side, kind, t(name))
    if (!savePlan(map, plan)) return setFull(true)
    rememberMap(map)
    success()
    onMade(plan.id)
  }
  return (
    <div className="pl-b-start">
      <header className="pl-b-head">
        <h2 className="pl-b-title">{t('New plan')}</h2>
        <IconButton icon="x" label={t('Close')} onClick={closePlanBuilder} />
      </header>
      <div className="pl-b-sec">
        <span className="pl-sub">{t('Map')}</span>
        <div className="pl-picker">
          {(more ? MAPS : MAPS.slice(0, ACTIVE)).map((m) => (
            <button key={m.id} type="button" className="pl-chip" aria-pressed={m.id === map} onClick={() => (tap(), setMap(m.id), setFull(false))}>
              {m.name}
            </button>
          ))}
          {!more && (
            <button type="button" className="pl-chip pl-more" onClick={() => setMore(true)}>
              {t('More maps')}
            </button>
          )}
        </div>
      </div>
      <div className="pl-b-sec">
        <span className="pl-sub">{t('Side')}</span>
        <div className="pl-seg" role="group" aria-label={t('Side')}>
          {(['T', 'CT'] as const).map((s, i) => (
            <button key={s} type="button" aria-pressed={side === i} onClick={() => (tap(), setSide(i as 0 | 1))}>
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="pl-b-sec">
        <span className="pl-sub">{t('Start from')}</span>
        <div className="pl-starters">
          {STARTERS[side].map((s, i) => (
            <button key={s.kind} type="button" className="pl-starter" style={{ '--i': i } as CSSProperties} data-blank={s.kind === 'blank' || undefined} onClick={() => make(s.kind, s.name)}>
              <b>{t(s.name)}</b>
              <small>{s.kind === 'blank' ? t('Roles and buys only') : s.kind === 'save' ? t('No buy, keep guns') : t('Roles, buys, nades')}</small>
            </button>
          ))}
        </div>
        {full && <p className="pl-hint">{t('{map} has 20 plans already. Delete one first.', { map: mapFor(map).name })}</p>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ step 2: draw and fill in */

const TOOLS: Array<{ tool: Tool; nade?: 0 | 1 | 2 | 3; key: string; label: string }> = [
  { tool: 'path', key: 'P', label: 'Path' },
  { tool: 'nade', nade: 0, key: 'S', label: 'Smoke' },
  { tool: 'nade', nade: 1, key: 'F', label: 'Flash' },
  { tool: 'nade', nade: 2, key: 'M', label: 'Molotov' },
  { tool: 'nade', nade: 3, key: 'H', label: 'HE' },
  { tool: 'spot', key: 'O', label: 'Spot' },
  { tool: 'erase', key: 'E', label: 'Erase' },
]

const ToolIcon = ({ tool, nade }: { tool: Tool; nade?: number }) =>
  tool === 'nade' ? (
    <NadeIcon k={nade ?? 0} size={22} />
  ) : (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tool === 'path' && <path d="M5 19c3-1 4-5 7-7s5-1 7-5M14 6h5v5" />}
      {tool === 'spot' && <circle cx="12" cy="12" r="5" fill="currentColor" />}
      {tool === 'erase' && <path d="M8 19h11M5.5 14.5l8-9a2 2 0 0 1 2.9-.1l2.2 2.2a2 2 0 0 1 0 2.8L12 17.5a2 2 0 0 1-2.8 0l-3.6-3.6a1 1 0 0 1-.1-1.4z" />}
    </svg>
  )

function Editor({ item }: { item: PlanItem }) {
  const plan = strip(item)
  const map = item.m
  const [roleId, setRoleId] = useState(plan.r[0]?.id ?? '')
  const [tool, setTool] = useState<Tool>('path')
  const [nade, setNade] = useState<0 | 1 | 2 | 3>(0)
  const [placing, setPlacing] = useState<number | null>(null)
  const [shop, setShop] = useState(0)
  const [sent, setSent] = useState(false)
  const hist = useRef<Plan[]>([])
  const live = useRef(0)
  const inRoom = useInRoom()
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const shownHere = useStore(plans, (s) => s.shown?.id === plan.id)
  const role = plan.r.find((r) => r.id === roleId) ?? plan.r[0]

  /** Every change: one undo step, saved at once, and sent on (quietly) if this plan is on everyone's screen. */
  const change = (next: Plan) => {
    hist.current = [...hist.current.slice(-49), plan]
    savePlan(map, next)
    if (shownHere) {
      window.clearTimeout(live.current)
      live.current = window.setTimeout(() => sendShow(map, next, selfId ?? '', true), 500)
    }
  }
  const undo = () => {
    const prev = hist.current.pop()
    if (!prev) return
    savePlan(map, prev)
    if (shownHere) sendShow(map, prev, selfId ?? '', true)
  }
  const editRole = (f: (r: Role) => Role) => role && change({ ...plan, r: plan.r.map((r) => (r.id === role.id ? f(r) : r)) })
  const pick = (tl: Tool, k?: 0 | 1 | 2 | 3) => {
    tap()
    setTool(tl)
    setPlacing(null)
    if (k !== undefined) setNade(k)
  }
  useEffect(() => () => window.clearTimeout(live.current), [])
  useEffect(() => {
    if (!sent) return
    const timer = window.setTimeout(() => setSent(false), 1800)
    return () => window.clearTimeout(timer)
  }, [sent])

  // Desktop keys. Not while typing.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if ((e.target as HTMLElement).closest?.('input,select,textarea')) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      return undo()
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const n = +e.key
    if (n >= 1 && n <= plan.r.length) return setRoleId(plan.r[n - 1].id)
    const tl = TOOLS.find((x) => x.key === e.key.toUpperCase())
    if (tl) pick(tl.tool, tl.nade)
    if (e.key === 'Escape' && placing !== null) {
      e.stopPropagation()
      setPlacing(null)
    }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])

  const show = () => {
    if (sendShow(map, plan, selfId ?? '')) {
      success()
      setSent(true)
    }
  }
  const del = () => {
    offerUndo(deletePlan(plan.id))
    closePlanBuilder()
  }
  const addRole = () => {
    if (plan.r.length >= MAX_ROLES) return
    const r = newRole(t('Role'), plan.r.length)
    change({ ...plan, r: [...plan.r, r] })
    setRoleId(r.id)
  }
  const removeRole = () => {
    if (!role || plan.r.length <= 1) return
    change({ ...plan, r: plan.r.filter((r) => r.id !== role.id) })
    setRoleId(plan.r.find((r) => r.id !== role.id)?.id ?? '')
  }
  const placingNade = placing !== null && role?.g[placing] ? role.g[placing] : null

  return (
    <div className="pl-b-edit" style={{ '--rc': role ? roleColor(role) : 'var(--fg-3)' } as CSSProperties}>
      <header className="pl-b-head">
        <Side s={plan.s} />
        <Field className="pl-b-name" value={plan.n} max={28} label={t('Plan name')} onCommit={(n) => change({ ...plan, n: n || plan.n })} />
        <span className="pl-b-map">{mapFor(map).name}</span>
        <IconButton icon="check" label={t('Done')} onClick={closePlanBuilder} />
      </header>

      <div className="pl-b-body">
        <div className="pl-b-radar">
          {role && (
            <Board
              mapId={map}
              plan={plan}
              focus={role.id}
              edit={{
                role: role.id,
                tool,
                nade,
                placing,
                onChange: (next, what) => {
                  tap()
                  change(next)
                  if (what === 'place') setPlacing(null)
                },
              }}
            />
          )}
          {placingNade && (
            <div className="pl-b-placing" role="status">
              <NadeIcon k={placingNade.k} size={18} />
              {t('Tap where it lands')}
              <button type="button" onClick={() => setPlacing(null)}>
                {t('Cancel')}
              </button>
            </div>
          )}
        </div>

        <div className="pl-b-side">
          <div className="pl-roles" role="group" aria-label={t('Roles')}>
            {plan.r.map((r, i) => (
              <button key={r.id} type="button" className="pl-rc" aria-pressed={r.id === role?.id} title={`${r.n} (${i + 1})`} onClick={() => (tap(), setRoleId(r.id), setPlacing(null))} style={{ '--rc': roleColor(r) } as CSSProperties}>
                <i />
                <span className="pl-rc-n">{r.n || t('Role')}</span>
              </button>
            ))}
            {plan.r.length < MAX_ROLES && (
              <button type="button" className="pl-rc pl-more" onClick={addRole}>
                {t('+ Role')}
              </button>
            )}
          </div>

          <div className="pl-b-tools" role="toolbar" aria-label={t('Tools')}>
            {TOOLS.map((x) => {
              const on = tool === x.tool && (x.tool !== 'nade' || nade === x.nade) && placing === null
              const label = x.tool === 'nade' ? nadeName(x.nade!, plan.s) : t(x.label)
              return (
                <button key={x.key} type="button" className="pl-tool" aria-pressed={on} aria-label={label} title={`${label} (${x.key})`} onClick={() => pick(x.tool, x.nade)}>
                  <ToolIcon tool={x.tool} nade={x.nade} />
                  <span>{label}</span>
                </button>
              )
            })}
            <button type="button" className="pl-tool" aria-label={t('Undo')} title={`${t('Undo')} (Ctrl+Z)`} disabled={!hist.current.length} onClick={undo}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 7L4.5 11.5 9 16M5 11.5h9a5 5 0 0 1 0 10h-2" />
              </svg>
              <span>{t('Undo')}</span>
            </button>
          </div>

          {role && (
            <div className="pl-card pl-b-role" style={{ '--rc': roleColor(role) } as CSSProperties}>
              <div className="pl-b-rhead">
                <Field value={role.n} max={18} label={t('Role name')} onCommit={(n) => editRole((r) => ({ ...r, n }))} />
                <div className="pl-dots" role="group" aria-label={t('Role colour')}>
                  {ROLE_COLORS.map((c, i) => (
                    <button key={c} type="button" className="pl-dot" aria-label={t('Colour {n}', { n: i + 1 })} aria-pressed={role.c === i} style={{ '--dc': c } as CSSProperties} onClick={() => editRole((r) => ({ ...r, c: i }))} />
                  ))}
                </div>
              </div>

              <div className="pl-sub">{t('Nades, in order')}</div>
              <ul className="pl-list">
                {role.g.map((n, i) => (
                  <li key={`${i}-${n.k}`}>
                    <NadeIcon k={n.k} />
                    <Field value={n.t} max={80} label={t('Where')} placeholder={nadeName(n.k, plan.s)} onCommit={(v) => editRole((r) => ({ ...r, g: r.g.map((x, j) => (j === i ? { ...x, t: v } : x)) }))} />
                    <button type="button" className="pl-pin" aria-pressed={placing === i} data-set={!!n.p || undefined} aria-label={n.p ? t('Move on the map') : t('Put on the map')} title={n.p ? t('Move on the map') : t('Put on the map')} onClick={() => (tap(), setPlacing(placing === i ? null : i))}>
                      {n.p ? i + 1 : '+'}
                    </button>
                    <button type="button" className="pl-x" aria-label={t('Remove nade')} onClick={() => editRole((r) => ({ ...r, g: r.g.filter((_, j) => j !== i) }))}>
                      ×
                    </button>
                  </li>
                ))}
                {role.g.length === 0 && <li className="pl-hint">{t('Pick a grenade above, then tap the map.')}</li>}
              </ul>

              <div className="pl-sub">
                {t('Buy')} <b>{money(role.b.reduce((a, b) => a + b.p, 0))}</b>
              </div>
              <ul className="pl-list">
                {role.b.map((b, i) => (
                  <li key={i}>
                    <span>{b.t}</span>
                    <em>{money(b.p)}</em>
                    <button type="button" className="pl-x" aria-label={t('Remove item')} onClick={() => editRole((r) => ({ ...r, b: r.b.filter((_, j) => j !== i) }))}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              <div className="pl-add">
                <select className="pl-sel" aria-label={t('Item')} value={shop} onChange={(e) => setShop(+e.target.value)}>
                  {SHOP.map((s, i) => (
                    <option key={s.name} value={i}>
                      {s.name} {money(s.p)}
                    </option>
                  ))}
                </select>
                <button type="button" className="pl-chip" onClick={() => editRole((r) => ({ ...r, b: [...r.b, { t: SHOP[shop].name, p: SHOP[shop].p }].slice(0, 10) }))}>
                  {t('Add')}
                </button>
              </div>
              {plan.r.length > 1 && (
                <button type="button" className="pl-danger pl-b-rm" onClick={removeRole}>
                  {t('Remove role')}
                </button>
              )}
            </div>
          )}

          <div className="pl-edit">
            <div className="pl-seg" role="group" aria-label={t('Side')}>
              {(['T', 'CT'] as const).map((s, i) => (
                <button key={s} type="button" aria-pressed={plan.s === i} onClick={() => change({ ...plan, s: i as 0 | 1 })}>
                  {s}
                </button>
              ))}
            </div>
            <button type="button" className="pl-danger" onClick={del}>
              {t('Delete plan')}
            </button>
          </div>
        </div>
      </div>

      <footer className="pl-b-foot">
        {inRoom ? (
          <button type="button" className="pl-show" data-sent={sent || undefined} onClick={show}>
            {sent ? t('Shown to team') : shownHere ? t('Show again') : t('Show to team')}
          </button>
        ) : (
          <button type="button" className="pl-show" onClick={closePlanBuilder}>
            {t('Done')}
          </button>
        )}
      </footer>
    </div>
  )
}
