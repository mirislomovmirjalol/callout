// "Your job": what one player does in a plan, in a few short lines (buy, nades in order, where to go), and the plan on
// everyone's screen with my role first, bright on the radar. Used by the Plans page, the PC sheet and the deck Plan tab.
import '@/ui/screens/plan.css'
import { useState, type CSSProperties } from 'react'
import { num, t } from '@/lib/i18n'
import { buyTotal, NADE_NAMES, roleOf, ROLE_COLORS, type Nade, type Plan, type Role } from '@/lib/playbook-core'
import { Board } from './Board'
import { NadeIcon } from './NadeIcon'
import type { ShownPlan } from './plan-state'

export const roleColor = (r: Pick<Role, 'c'>) => ROLE_COLORS[r.c % ROLE_COLORS.length]
export const money = (n: number) => `$${num(n)}`

/** "Smoke", "Incendiary" on CT: what a nade is called when it has no text of its own. */
export const nadeName = (k: number, side: 0 | 1) => t(k === 2 && side === 1 ? 'Incendiary' : (NADE_NAMES[k] ?? 'Smoke'))
export const nadeText = (n: Nade, side: 0 | 1) => n.t.trim() || nadeName(n.k, side)

export const Side = ({ s }: { s: 0 | 1 }) => (
  <span className="pl-side" data-ct={s === 1 || undefined}>
    {s === 1 ? 'CT' : 'T'}
  </span>
)

/** A role in order: buy (with the total), each nade with its icon and where, then where to go. */
export function JobLines({ role, side, small }: { role: Role; side: 0 | 1; small?: boolean }) {
  const total = buyTotal(role)
  const paths = (role.d ?? []).some((d) => d.k === 0)
  const spots = (role.d ?? []).some((d) => d.k === 1)
  return (
    <ol className="pl-job-lines" data-small={small || undefined}>
      {total > 0 && (
        <li>
          <span className="pl-jl-ic pl-jl-buy" aria-hidden="true">
            $
          </span>
          <span className="pl-jl-t">
            <b>
              {t('Buy')} {money(total)}
            </b>
            <small>{role.b.map((b) => b.t).join(', ')}</small>
          </span>
        </li>
      )}
      {role.g.map((n, i) => (
        <li key={i}>
          <span className="pl-jl-ic">
            <NadeIcon k={n.k} size={small ? 18 : 20} />
          </span>
          <span className="pl-jl-t">{nadeText(n, side)}</span>
          {n.p && (
            <span className="pl-jl-pin" style={{ '--rc': roleColor(role) } as CSSProperties} aria-label={t('On the map: {n}', { n: i + 1 })}>
              {i + 1}
            </span>
          )}
        </li>
      ))}
      {paths && (
        <li>
          <span className="pl-jl-ic pl-jl-go" style={{ '--rc': roleColor(role) } as CSSProperties} aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 19L19 5M10 5h9v9" />
            </svg>
          </span>
          <span className="pl-jl-t">{t('Follow your arrow')}</span>
        </li>
      )}
      {spots && (
        <li>
          <span className="pl-jl-ic pl-jl-go" style={{ '--rc': roleColor(role) } as CSSProperties} aria-hidden="true">
            <i />
          </span>
          <span className="pl-jl-t">{t('Hold your spot')}</span>
        </li>
      )}
      {total === 0 && role.g.length === 0 && !paths && !spots && <li className="pl-hint">{t('Nothing to do yet.')}</li>}
    </ol>
  )
}

/** Role chips: colour, name, who plays it. A tap takes the role (`onTake`), or shows it (`onPick`) when there is no room. */
export function RoleChips({ plan, mine, picked, onPick }: { plan: Plan; mine?: string; picked?: string; onPick: (id: string) => void }) {
  return (
    <div className="pl-roles" role="group" aria-label={t('Roles')}>
      {plan.r.map((r) => (
        <button key={r.id} type="button" className="pl-rc" aria-pressed={(picked ?? mine) === r.id} data-mine={mine === r.id || undefined} onClick={() => onPick(r.id)} style={{ '--rc': roleColor(r) } as CSSProperties}>
          <i />
          <span className="pl-rc-n">{r.n || t('Role')}</span>
          {r.w.length > 0 && <span className="pl-rc-w">{r.w.map((w) => w.n).join(', ')}</span>}
        </button>
      ))}
    </div>
  )
}

/**
 * The plan on everyone's screen, from my side: my role big, my lines, the radar with my drawing bright. A tap on another
 * role takes it. `onKeep` saves a copy in my plans (absent: it is mine already, or keeping is not possible here).
 */
export function YourJob({ shown, selfId, onTake, onKeep, kept, onHide }: { shown: ShownPlan; selfId: string | null; onTake: (roleId: string) => void; onKeep?: () => void; kept?: boolean; onHide?: () => void }) {
  const { plan, map } = shown
  const mine = roleOf(plan, selfId)
  const [peek, setPeek] = useState<string | null>(null)
  const [walk, setWalk] = useState(0)
  const focus = peek ?? mine?.id ?? null
  const role = plan.r.find((r) => r.id === focus)
  return (
    <section className="pl-job" aria-label={t('Your job')} style={{ '--rc': role ? roleColor(role) : 'var(--fg-3)' } as CSSProperties}>
      <div className="pl-job-radar">
        <Board key={map + plan.id} mapId={map} plan={plan} focus={focus} walk={walk} />
        <button type="button" className="pl-walk-btn" onClick={() => setWalk((w) => w + 1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l10.5-6.5z" />
          </svg>
          {t('Walk through')}
        </button>
      </div>
      <div className="pl-job-side">
        <header className="pl-job-head">
          <Side s={plan.s} />
          <span className="pl-job-plan">{plan.n}</span>
        </header>
        {role ? (
          <div className="pl-job-card">
            <span className="pl-job-k">{peek && peek !== mine?.id ? t('Their job') : t('Your job')}</span>
            <h2 className="pl-job-role">{role.n || t('Role')}</h2>
            <JobLines role={role} side={plan.s} />
          </div>
        ) : (
          <p className="pl-hint">{t('Tap a role to take it.')}</p>
        )}
        <RoleChips
          plan={plan}
          mine={mine?.id}
          picked={focus ?? undefined}
          onPick={(id) => {
            if (id === mine?.id) return setPeek(null)
            // First tap on another role: look at it. Second: take it.
            if (peek === id) {
              setPeek(null)
              onTake(id)
            } else setPeek(id)
          }}
        />
        {peek && peek !== mine?.id && (
          <button type="button" className="pl-big" onClick={() => (setPeek(null), onTake(peek))}>
            {t('Play this role')}
          </button>
        )}
        <div className="pl-job-acts">
          {onKeep && (
            <button type="button" className="pl-chip" disabled={kept} onClick={onKeep}>
              {kept ? t('Saved to my plans') : t('Save to my plans')}
            </button>
          )}
          {onHide && (
            <button type="button" className="pl-chip pl-more" onClick={onHide}>
              {t('Stop showing')}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
