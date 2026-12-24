import { useMemo, type CSSProperties } from 'react'
import { PersonCircle } from '@/components/PersonCircle'
import { fromDb, type Level } from '@/lib/call/level'
import { personColor } from '@/lib/room/person'
import { noticeWho } from '@/lib/app/notices'
import { levelStore, sessionStore } from '@/lib/call/session-state'
import '@/ui/screens/misc.css'
import { useHudModel, useRecentNotices, type HudPerson } from './model'
import { useStore } from '@/lib/app/store'
import { buyTotal, NADE_NAMES, roleOf, ROLE_COLORS } from '@/lib/game/playbook-core'
import { num, t } from '@/lib/i18n'
import { useRoomPeople } from '@/components/tactics/people'
import { useShownPlan } from '@/components/tactics/plan-state'
import { NadeIcon } from '@/components/tactics/NadeIcon'

/** How long a plan shown to the team stays over the game. */
const PLAN_MS = 20_000

/** The plan somebody just showed, from my side: my role big in its colour, then my lines in order (buy, nades, where
 * to go). Without a role for me: the plan's name and a hint. Gone after 20 s. */
function ShownPlan({ win }: { win: Window }) {
  const people = useRoomPeople()
  const shown = useShownPlan(PLAN_MS, win, people)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  if (!shown) return null
  const { plan } = shown
  const role = roleOf(plan, selfId)
  const total = role ? buyTotal(role) : 0
  return (
    <li className="ms-ov-plan" style={role ? ({ '--rc': ROLE_COLORS[role.c % ROLE_COLORS.length] } as CSSProperties) : undefined}>
      <span className="ms-ov-ph">
        <i data-ct={plan.s === 1 || undefined}>{plan.s === 1 ? 'CT' : 'T'}</i>
        <b>{plan.n}</b>
      </span>
      {role ? (
        <>
          <span className="ms-ov-role">
            <u />
            {role.n}
          </span>
          {total > 0 && (
            <span className="ms-ov-nade">
              <em>$</em>
              {t('Buy')} ${num(total)}
            </span>
          )}
          {role.g.map((n, i) => (
            <span key={i} className="ms-ov-nade">
              <NadeIcon k={n.k} size={14} />
              {n.t.trim() || t(n.k === 2 && plan.s === 1 ? 'Incendiary' : (NADE_NAMES[n.k] ?? 'Smoke'))}
            </span>
          ))}
          {(role.d ?? []).some((d) => d.k === 0) && <span className="ms-ov-nade">{t('Follow your arrow')}</span>}
        </>
      ) : (
        <span className="ms-ov-nade">{t('Open Plans to take a role.')}</span>
      )}
    </li>
  )
}

// The overlay is a separate document with the app's stylesheets copied in (overlay/controller.tsx). Only people
// talking right now are listed, as a small circle with its ring and their name on a dark pill, in their colour.
// Notices sit under them in the same pill. Quiet: nothing.

function useLevelOf(id: string): Level {
  return useMemo(
    () => ({
      get: () => {
        const s = sessionStore.get()
        if (id === (s.selfId ?? 'me')) return fromDb(levelStore.get().level)
        return s.peers.find((p) => p.id === id)?.level ?? 0
      },
      on: (_event: 'change', listener: () => void) => {
        const offs = [levelStore.subscribe(listener), sessionStore.subscribe(listener)]
        return () => offs.forEach((off) => off())
      },
    }),
    [id],
  )
}

function Row({ p }: { p: HudPerson }) {
  const level = useLevelOf(p.id)
  return (
    <li
      className="ms-ov-pill"
      data-speaking={p.speaking ? '' : undefined}
      data-quiet={p.speaking ? undefined : ''}
      style={{ '--c': personColor(p.color) } as CSSProperties}
    >
      <PersonCircle name={p.name} color={p.color} size={28} live={p.speaking} level={level} className="thin" dim={p.silenced && !p.speaking} />
      <span>{p.name}</span>
    </li>
  )
}

export function Hud({ win }: { win: Window }) {
  const model = useHudModel()
  const notices = useRecentNotices(win)
  const rows = model.showAll ? model.people : model.people.filter((p) => p.speaking)
  const state = model.deafened ? t('Deafened') : model.muted ? t('Muted') : null
  return (
    <div className="ms-ov" role="status" aria-live="polite">
      <ul className="ms-ov-list" aria-label={t('Talking now')}>
        <ShownPlan win={win} />
        {rows.map((p) => (
          <Row key={p.id} p={p} />
        ))}
        {state && (
          <li className="ms-ov-pill" data-note="">
            <span className="ms-dot" aria-hidden="true" />
            <span>{state}</span>
          </li>
        )}
        {notices.map((n) => {
          const who = noticeWho(n)
          return (
            <li key={n.id} className="ms-ov-pill" data-note="">
              {who && n.color !== undefined && <PersonCircle name={who} color={n.color} size={20} className="thin" />}
              <span>{n.text}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
