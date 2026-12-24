// Plans: my playbook for one map, and the plan on everyone's screen. One component for the PC's Plans page, the room's
// plan sheet and the phone deck's Plan tab. On top, when a plan is shown: "Your job". Under it, my plans for the map:
// a tap looks at one, "Show" puts it on every screen in one tap, the pencil opens the builder (openPlanBuilder).
import '@/ui/screens/plan.css'
import { useEffect, useState, type CSSProperties } from 'react'
import { ACTIVE, mapFor, MAPS } from '@/deck/maps'
import { t } from '@/lib/i18n'
import { copyPlan, roleOf, type Plan, type Who } from '@/lib/game/playbook-core'
import { deletePlan, hasPlan, remote, savePlan } from '@/lib/game/playbook'
import { useStore } from '@/lib/app/store'
import { plans, requestPlans, sendHide, sendTake } from '@/lib/game/tactics'
import { Board } from './Board'
import { importRoomPlans, notMine } from './import'
import { JobLines, RoleChips, roleColor, Side, YourJob } from './Job'
import { openPlanBuilder } from './open-builder'
import { knownMap, rememberMap, showPlan, useMapPlans, usePlanMap, useShownPlan } from './plan-state'
import { offerUndo } from './undo'

export interface PlanViewProps {
  /** The map the game is on ("de_mirage"): the view follows it until somebody picks another map. */
  gameMap?: string
  /** My member id in the room (on the deck: my PC's). */
  selfId: string | null
  /** The people in the room, for who plays what. */
  people: Who[]
  /** In a room: Show to team works. */
  canShow: boolean
  /** This device has the playbook (not the phone deck): new, edit, delete. */
  canEdit?: boolean
}

const Pencil = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19zM14.5 6.5l3 3" />
  </svg>
)

export function PlanView({ gameMap = '', selfId, people, canShow, canEdit = true }: PlanViewProps) {
  const [picked, setPicked] = useState('')
  const [pickOpen, setPickOpen] = useState(false)
  const [more, setMore] = useState(false)
  const [sel, setSel] = useState<Record<string, string>>({})
  const [sent, setSent] = useState('')
  const [kept, setKept] = useState('')
  const [importing, setImporting] = useState(false)
  const g = gameMap.trim().toLowerCase()
  const auto = usePlanMap(gameMap)
  const mapId = picked || auto
  const def = mapFor(mapId)
  const list = useMapPlans(mapId)
  const shown = useShownPlan(Infinity, window, people)
  const room = useStore(plans, (s) => s.byMap[mapId])
  const deck = useStore(remote, (s) => !!s.ask)
  const pcHas = useStore(remote, (s) => (shown ? !!s.byMap[shown.map]?.some((p) => p.id === shown.plan.id) : false))

  // A manual pick holds until the game changes map.
  useEffect(() => setPicked(''), [g])
  // Plans an older version kept in this room: offered once, to copy.
  useEffect(() => {
    if (canShow && canEdit) requestPlans(mapId)
  }, [mapId, canShow, canEdit])
  useEffect(() => {
    if (!sent) return
    const timer = window.setTimeout(() => setSent(''), 1800)
    return () => window.clearTimeout(timer)
  }, [sent])

  const plan = list?.find((p) => p.id === sel[mapId]) ?? list?.[0]
  const choose = (id: string) => {
    setPicked(id)
    setPickOpen(false)
    rememberMap(id)
  }
  const show = (p: Plan) => {
    if (showPlan(mapId, p, selfId ?? '')) setSent(p.id)
  }
  const extra = canEdit ? notMine(room) : []
  const following = !picked && knownMap(g)
  const live = canShow && shown

  return (
    <div className="pl-view">
      {live && (
        <YourJob
          shown={shown}
          selfId={selfId}
          onTake={(id) => sendTake(id, selfId)}
          kept={kept === shown.plan.id}
          onKeep={
            deck
              ? pcHas
                ? undefined
                : () => (remote.get().keep?.(), setKept(shown.plan.id))
              : canEdit && !hasPlan(shown.plan.id)
                ? () => savePlan(shown.map, copyPlan(shown.plan)) && setKept(shown.plan.id)
                : undefined
          }
          onHide={sendHide}
        />
      )}

      <div className="pl-head">
        <div className="pl-top">
          <button type="button" className="pl-map" aria-expanded={pickOpen} onClick={() => setPickOpen(!pickOpen)}>
            <span className="pl-mapname">{def.name}</span>
            {following && <span className="pl-live">{t('Live')}</span>}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          {!following && knownMap(g) && (
            <button type="button" className="pl-chip" onClick={() => setPicked('')}>
              {t('Follow game')}
            </button>
          )}
          {canEdit && (
            <button type="button" className="pl-icon" aria-label={t('New plan')} onClick={() => openPlanBuilder({ map: mapId })}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          )}
        </div>
        {pickOpen && (
          <div className="pl-picker">
            {MAPS.slice(0, ACTIVE).map((m) => (
              <button key={m.id} type="button" className="pl-chip" aria-pressed={m.id === mapId} onClick={() => choose(m.id)}>
                {m.name}
              </button>
            ))}
            <button type="button" className="pl-chip pl-more" aria-expanded={more} onClick={() => setMore(!more)}>
              {t('More maps')}
            </button>
            {more &&
              MAPS.slice(ACTIVE).map((m) => (
                <button key={m.id} type="button" className="pl-chip" aria-pressed={m.id === mapId} onClick={() => choose(m.id)}>
                  {m.name}
                </button>
              ))}
          </div>
        )}
      </div>

      {extra.length > 0 && (
        <div className="pl-import">
          <span>{t("This room has {n} plans for {map}.", { n: extra.length, map: def.name })}</span>
          <button
            type="button"
            className="pl-chip"
            disabled={importing}
            onClick={() => {
              setImporting(true)
              void importRoomPlans(mapId, extra).finally(() => setImporting(false))
            }}
          >
            {importing ? t('Adding…') : t('Add to mine')}
          </button>
        </div>
      )}

      {list === undefined && <p className="pl-empty">{t('Loading plans…')}</p>}
      {list?.length === 0 && (
        <div className="pl-empty">
          <p>{t('No plans for {map} yet.', { map: def.name })}</p>
          {canEdit ? (
            <button type="button" className="pl-big" onClick={() => openPlanBuilder({ map: mapId })}>
              {t('Make a plan')}
            </button>
          ) : (
            <p className="pl-hint">{t('Make plans on your PC: they show up here.')}</p>
          )}
        </div>
      )}

      {list && list.length > 0 && (
        <ul className="pl-cards" aria-label={t('My plans for {map}', { map: def.name })}>
          {list.map((p) => (
            <li key={p.id} className="pl-pcard" aria-current={p.id === plan?.id || undefined} data-shown={(canShow && shown?.plan.id === p.id) || undefined}>
              <button type="button" className="pl-pcard-main" onClick={() => setSel((s) => ({ ...s, [mapId]: p.id }))}>
                <span className="pl-pcard-n">
                  <Side s={p.s} />
                  <b>{p.n}</b>
                </span>
                <span className="pl-pcard-dots" aria-hidden="true">
                  {p.r.map((r) => (
                    <i key={r.id} style={{ '--rc': roleColor(r) } as CSSProperties} />
                  ))}
                </span>
              </button>
              {canEdit && (
                <button type="button" className="pl-x" aria-label={t('Edit {name}', { name: p.n })} onClick={() => openPlanBuilder({ map: mapId, plan: p.id })}>
                  <Pencil />
                </button>
              )}
              {canShow && (
                <button type="button" className="pl-show-s" data-sent={sent === p.id || undefined} aria-label={t('Show {name} to team', { name: p.n })} onClick={() => show(p)}>
                  {sent === p.id ? t('Shown') : t('Show')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {plan && <Preview key={plan.id} mapId={mapId} plan={plan} selfId={selfId} canEdit={canEdit} onDelete={() => offerUndo(deletePlan(plan.id))} />}
      {!canShow && list && list.length > 0 && <p className="pl-hint pl-center">{t('Join a room to show a plan to your team.')}</p>}
    </div>
  )
}

/** A look at one of my plans: the radar with every role, and the lines of the role tapped. */
function Preview({ mapId, plan, selfId, canEdit, onDelete }: { mapId: string; plan: Plan; selfId: string | null; canEdit: boolean; onDelete: () => void }) {
  const [role, setRole] = useState<string | null>(null)
  const [walk, setWalk] = useState(0)
  const r = plan.r.find((x) => x.id === role) ?? roleOf(plan, selfId)
  return (
    <section className="pl-main" aria-label={plan.n}>
      <div className="pl-radar">
        <Board mapId={mapId} plan={plan} focus={r?.id ?? null} walk={walk} />
        <button type="button" className="pl-walk-btn" onClick={() => setWalk((w) => w + 1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l10.5-6.5z" />
          </svg>
          {t('Walk through')}
        </button>
      </div>
      <div className="pl-col">
        <RoleChips plan={plan} picked={r?.id} onPick={(id) => setRole(id === role ? null : id)} />
        {r ? (
          <div className="pl-card" style={{ '--rc': roleColor(r) } as CSSProperties}>
            <div className="pl-ch">
              <h3>{r.n || t('Role')}</h3>
            </div>
            <JobLines role={r} side={plan.s} />
          </div>
        ) : (
          <p className="pl-hint">{t('Tap a role to see its job.')}</p>
        )}
        {canEdit && (
          <div className="pl-edit">
            <button type="button" className="pl-chip" onClick={() => openPlanBuilder({ map: mapId, plan: plan.id })}>
              <Pencil />
              {t('Edit')}
            </button>
            <button type="button" className="pl-danger" onClick={onDelete}>
              {t('Delete plan')}
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
