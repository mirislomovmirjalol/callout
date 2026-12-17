// The playbook: plans per map, roles per plan (radar layer, nades, buys), shown live to the whole squad.
// One component for the phone's Plans tab and the PC's Plan sheet; wide containers put the radar left, roles right.
import './tactics.css'
import { useEffect, useRef, useState } from 'react'
import { ACTIVE, mapFor, MAPS } from '@/deck/maps'
import { buyTotal, MAX_PLANS, MAX_ROLES, NADE_NAMES, newPlan, newRole, roleOf, ROLE_COLORS, SHOP, withRole, type Nade, type Plan, type Role } from '@/lib/playbook-core'
import { hasStarters, starterPlans } from '@/lib/playbook-starters'
import { useStore } from '@/lib/store'
import { plans, requestPlans, sendPlan, sendPlanDel, sendShow, tac } from '@/lib/tactics'
import { Board } from './Board'

const LAST_MAP = 'callout.plan.map'
const lastMap = () => {
  try {
    return localStorage.getItem(LAST_MAP) ?? ''
  } catch {
    return ''
  }
}
const known = (id: string) => MAPS.some((m) => m.id === id)
const money = (n: number) => `$${n.toLocaleString('en-US')}`

const NADE_PATH = [
  'M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.5-1A4.5 4.5 0 0 1 17 18z',
  'M13 2L5 14h6l-1 8 8-12h-6z',
  'M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-10z',
  'M12 8a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM12 8V4h3',
]
const NADE_TINT = ['#b8c0cc', '#ffe066', '#ff8a3d', '#ff5a5f']
export function NadeIcon({ k }: { k: number }) {
  return (
    <svg className="pv-ni" width="22" height="22" viewBox="0 0 24 24" fill={k === 3 ? 'none' : NADE_TINT[k]} stroke={NADE_TINT[k]} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={NADE_PATH[k] ?? NADE_PATH[0]} />
    </svg>
  )
}

/** A text field that saves when you leave it (so typing does not flood the room). */
function Txt({ value, onCommit, max, label, placeholder }: { value: string; onCommit: (v: string) => void; max: number; label: string; placeholder?: string }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const done = () => v.trim() !== value && onCommit(v.trim())
  return <input className="pv-in" value={v} maxLength={max} aria-label={label} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
}

export interface Person {
  id: string
  name: string
}

/** `gameMap` is the map the game is on ("de_mirage"): the view follows it until somebody picks another map. */
export function PlanView({ gameMap = '', selfId, people }: { gameMap?: string; selfId: string | null; people: Person[] }) {
  const [picked, setPicked] = useState('')
  const [pickOpen, setPickOpen] = useState(false)
  const [more, setMore] = useState(false)
  const [edit, setEdit] = useState(false)
  const [planSel, setPlanSel] = useState<Record<string, string>>({})
  const [roleSel, setRoleSel] = useState('')
  const [flash, setFlash] = useState('')
  const [sent, setSent] = useState(false)
  const [sure, setSure] = useState(false)
  const timers = useRef<number[]>([])
  const g = gameMap.trim().toLowerCase()
  const mapId = picked || (known(g) ? g : known(lastMap()) ? lastMap() : MAPS[0].id)
  const def = mapFor(mapId)
  const list = useStore(plans, (s) => s.byMap[mapId])
  const epoch = useStore(tac, (s) => s.epoch)
  const shown = useStore(plans, (s) => s.shown)
  const seen = useRef(shown?.at ?? 0)

  // A manual pick holds until the game changes map.
  useEffect(() => setPicked(''), [g])
  useEffect(() => requestPlans(mapId), [mapId, epoch])
  useEffect(() => () => timers.current.forEach(window.clearTimeout), [])
  const later = (f: () => void, ms: number) => timers.current.push(window.setTimeout(f, ms))

  // Somebody pressed "Show to team": switch to that plan and light it up for a moment.
  useEffect(() => {
    if (!shown || shown.at === seen.current) return
    seen.current = shown.at
    setPicked(shown.m)
    setPlanSel((s) => ({ ...s, [shown.m]: shown.id }))
    setRoleSel('')
    setEdit(false)
    setFlash(shown.id)
    later(() => setFlash(''), 2200)
  }, [shown])

  const plan = list?.find((p) => p.id === planSel[mapId]) ?? list?.[0]
  const mine = roleOf(plan, selfId)
  const layer = roleSel === 'all' ? 'all' : plan?.r.find((r) => r.id === roleSel)?.id ?? mine?.id ?? 'all'
  const role = layer === 'all' ? mine : plan?.r.find((r) => r.id === layer)

  const choose = (id: string) => {
    setPicked(id)
    setPickOpen(false)
    setRoleSel('')
    try {
      localStorage.setItem(LAST_MAP, id)
    } catch {
      // private mode: it just will not be remembered
    }
  }
  const pickPlan = (id: string) => {
    setPlanSel((s) => ({ ...s, [mapId]: id }))
    setRoleSel('')
    setSure(false)
  }
  const save = (p: Plan) => sendPlan(mapId, p)
  const add = (p: Plan) => {
    sendPlan(mapId, p)
    pickPlan(p.id)
  }
  const show = () => {
    if (!plan) return
    sendShow(mapId, plan.id)
    setSent(true)
    setFlash(plan.id)
    later(() => setSent(false), 1800)
    later(() => setFlash(''), 1800)
  }
  const del = () => {
    if (!plan) return
    if (!sure) {
      setSure(true)
      later(() => setSure(false), 2500)
      return
    }
    setSure(false)
    sendPlanDel(mapId, plan.id)
  }
  const editRole = (f: (r: Role) => Role) => plan && role && save(withRole(plan, role.id, f))
  const assign = (p: Person) => {
    if (!plan || !role) return
    const on = role.w.some((w) => w.id === p.id)
    save({ ...plan, r: plan.r.map((r) => ({ ...r, w: r.id === role.id ? (on ? r.w.filter((w) => w.id !== p.id) : [...r.w, { id: p.id, n: p.name }].slice(-4)) : r.w.filter((w) => w.id !== p.id) })) })
  }

  const following = !picked && known(g)
  const fresh = list && list.length === 0
  return (
    <div className="pv">
      <div className="pv-head">
        <div className="pv-bar">
          <button type="button" className="pv-map" aria-expanded={pickOpen} onClick={() => setPickOpen(!pickOpen)}>
            <span className="pv-mapname">{def.name}</span>
            {following && <span className="pv-live">Live</span>}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          {following || !known(g) ? null : (
            <button type="button" className="pv-chip" onClick={() => setPicked('')}>
              Follow game
            </button>
          )}
          <button type="button" className="pv-icon" aria-pressed={edit} aria-label={edit ? 'Done editing' : 'Edit plans'} onClick={() => setEdit(!edit)}>
            {edit ? (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            ) : (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19zM14.5 6.5l3 3" />
              </svg>
            )}
          </button>
        </div>
        {pickOpen && (
          <div className="pv-picker">
            {MAPS.slice(0, ACTIVE).map((m) => (
              <button key={m.id} type="button" className="pv-chip" aria-pressed={m.id === mapId} onClick={() => choose(m.id)}>
                {m.name}
              </button>
            ))}
            <button type="button" className="pv-chip pv-more" aria-expanded={more} onClick={() => setMore(!more)}>
              More maps
            </button>
            {more &&
              MAPS.slice(ACTIVE).map((m) => (
                <button key={m.id} type="button" className="pv-chip" aria-pressed={m.id === mapId} onClick={() => choose(m.id)}>
                  {m.name}
                </button>
              ))}
          </div>
        )}
        <div className="pv-plans" role="tablist" aria-label="Plans">
          {(list ?? []).map((p) => (
            <button key={p.id} type="button" role="tab" className="pv-plan" aria-selected={p.id === plan?.id} data-flash={flash === p.id || undefined} onClick={() => pickPlan(p.id)}>
              <span className="pv-pn">{p.n}</span>
              <span className="pv-side" data-ct={p.s || undefined}>
                {p.s ? 'CT' : 'T'}
              </span>
            </button>
          ))}
          {(edit || fresh) && (list?.length ?? 0) < MAX_PLANS && (
            <button type="button" className="pv-plan pv-new" onClick={() => add(newPlan(`Plan ${(list?.length ?? 0) + 1}`, 0))}>
              + New plan
            </button>
          )}
        </div>
      </div>

      {list === undefined && <p className="pv-empty">Loading plans…</p>}
      {fresh && (
        <div className="pv-empty">
          <p>No plans for {def.name} yet.</p>
          {hasStarters(mapId) && (
            <button type="button" className="pv-big" onClick={() => starterPlans(mapId).forEach(sendPlan.bind(null, mapId))}>
              Add starter plans
            </button>
          )}
        </div>
      )}

      {plan && (
        <div className="pv-main">
          <div className="pv-radar">
            <Board key={mapId} mapId={mapId} planId={plan.id} roleId={layer} roles={plan.r} edit={edit} />
          </div>
          <div className="pv-side-col">
            {mine && (
              <div className="pv-me" style={{ ['--rc' as string]: ROLE_COLORS[mine.c % ROLE_COLORS.length] }}>
                <span>Your role</span>
                <b>{mine.n}</b>
              </div>
            )}
            <div className="pv-roles" role="group" aria-label="Role">
              <button type="button" className="pv-rc" aria-pressed={layer === 'all'} onClick={() => setRoleSel('all')}>
                All
              </button>
              {plan.r.map((r) => (
                <button key={r.id} type="button" className="pv-rc" aria-pressed={layer === r.id} onClick={() => setRoleSel(r.id)} style={{ ['--rc' as string]: ROLE_COLORS[r.c % ROLE_COLORS.length] }}>
                  <i />
                  {r.n || 'Role'}
                  {r.igl && <em>IGL</em>}
                  {mine?.id === r.id && <em>You</em>}
                </button>
              ))}
              {edit && plan.r.length < MAX_ROLES && (
                <button type="button" className="pv-rc" onClick={() => save({ ...plan, r: [...plan.r, newRole('Role', plan.r.length)] })}>
                  + Role
                </button>
              )}
            </div>
            {role ? <RoleCard role={role} side={plan.s} edit={edit} people={people} onEdit={editRole} onAssign={assign} onRemove={plan.r.length > 1 ? () => save({ ...plan, r: plan.r.filter((r) => r.id !== role.id) }) : undefined} /> : <p className="pv-hint">{edit ? 'Pick a role to draw and edit it.' : 'Tap a role to see its nades and buys.'}</p>}
            {edit && (
              <div className="pv-edit">
                <Txt value={plan.n} max={28} label="Plan name" onCommit={(n) => save({ ...plan, n })} />
                <div className="pv-seg" role="group" aria-label="Side">
                  {(['T', 'CT'] as const).map((s, i) => (
                    <button key={s} type="button" aria-pressed={plan.s === i} onClick={() => save({ ...plan, s: i as 0 | 1 })}>
                      {s}
                    </button>
                  ))}
                </div>
                <button type="button" className="pv-danger" onClick={del}>
                  {sure ? 'Tap again to delete' : 'Delete plan'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {plan && !edit && (
        <div className="pv-foot">
          <button type="button" className="pv-show" data-sent={sent || undefined} onClick={show}>
            {sent ? 'Shown to team' : 'Show to team'}
          </button>
        </div>
      )}
    </div>
  )
}

function RoleCard({ role, side, edit, people, onEdit, onAssign, onRemove }: { role: Role; side: 0 | 1; edit: boolean; people: Person[]; onEdit: (f: (r: Role) => Role) => void; onAssign: (p: Person) => void; onRemove?: () => void }) {
  const [kind, setKind] = useState(0)
  const [text, setText] = useState('')
  const [item, setItem] = useState(0)
  const addNade = () => {
    if (!text.trim()) return
    onEdit((r) => ({ ...r, g: [...r.g, { k: kind as Nade['k'], t: text.trim() }].slice(0, 12) }))
    setText('')
  }
  const total = buyTotal(role)
  const rc = ROLE_COLORS[role.c % ROLE_COLORS.length]
  return (
    <div className="pv-card" style={{ ['--rc' as string]: rc }}>
      <div className="pv-ch">
        {edit ? <Txt value={role.n} max={18} label="Role name" onCommit={(n) => onEdit((r) => ({ ...r, n }))} /> : <h3>{role.n}</h3>}
        {!edit && role.w.length > 0 && <span className="pv-who">{role.w.map((w) => w.n).join(', ')}</span>}
      </div>
      {edit && (
        <>
          <div className="pv-dots" role="group" aria-label="Role colour">
            {ROLE_COLORS.map((c, i) => (
              <button key={c} type="button" aria-label={`Colour ${i + 1}`} aria-pressed={role.c === i} style={{ background: c }} onClick={() => onEdit((r) => ({ ...r, c: i }))} />
            ))}
            <button type="button" className="pv-chip" aria-pressed={!!role.igl} onClick={() => onEdit((r) => ({ ...r, igl: !r.igl }))}>
              IGL
            </button>
          </div>
          <div className="pv-sub">Played by</div>
          <div className="pv-pp">
            {people.map((p) => (
              <button key={p.id} type="button" className="pv-chip" aria-pressed={role.w.some((w) => w.id === p.id)} onClick={() => onAssign(p)}>
                {p.name}
              </button>
            ))}
            {people.length === 0 && <span className="pv-hint">Nobody in the room yet.</span>}
          </div>
        </>
      )}
      <div className="pv-sub">Nades</div>
      <ul className="pv-list">
        {role.g.map((n, i) => (
          <li key={i}>
            <NadeIcon k={n.k} />
            <span>{n.t}</span>
            {edit && (
              <button type="button" className="pv-x" aria-label="Remove nade" onClick={() => onEdit((r) => ({ ...r, g: r.g.filter((_, j) => j !== i) }))}>
                ×
              </button>
            )}
          </li>
        ))}
        {role.g.length === 0 && <li className="pv-hint">No nades.</li>}
      </ul>
      {edit && (
        <div className="pv-add">
          <select aria-label="Nade type" value={kind} onChange={(e) => setKind(+e.target.value)}>
            {NADE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {i === 2 && side === 1 ? 'Incendiary' : n}
              </option>
            ))}
          </select>
          <input className="pv-in" value={text} maxLength={80} placeholder="Smoke Window from T ramp" aria-label="Nade description" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addNade()} />
          <button type="button" className="pv-chip" onClick={addNade}>
            Add
          </button>
        </div>
      )}
      <div className="pv-sub">
        Buy <b>{money(total)}</b>
      </div>
      <ul className="pv-list">
        {role.b.map((b, i) => (
          <li key={i}>
            <span>{b.t}</span>
            <em>{money(b.p)}</em>
            {edit && (
              <button type="button" className="pv-x" aria-label="Remove item" onClick={() => onEdit((r) => ({ ...r, b: r.b.filter((_, j) => j !== i) }))}>
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
      {edit && (
        <div className="pv-add">
          <select aria-label="Item" value={item} onChange={(e) => setItem(+e.target.value)}>
            {SHOP.map((s, i) => (
              <option key={s.name} value={i}>
                {s.name} {money(s.p)}
              </option>
            ))}
          </select>
          <button type="button" className="pv-chip" onClick={() => onEdit((r) => ({ ...r, b: [...r.b, { t: SHOP[item].name, p: SHOP[item].p }].slice(0, 10) }))}>
            Add
          </button>
          {onRemove && (
            <button type="button" className="pv-danger" onClick={onRemove}>
              Remove role
            </button>
          )}
        </div>
      )}
    </div>
  )
}

