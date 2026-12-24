// The plan somebody showed to the team, as a sheet over whatever page this PC is on: "Your job" first. On the Plans
// page itself it does not open: the page already shows it.
import '@/ui/screens/plan.css'
import { useEffect, useRef, useState } from 'react'
import { IconButton } from '@/ui/kit'
import { copyPlan } from '@/lib/game/playbook-core'
import { hasPlan, savePlan } from '@/lib/game/playbook'
import { plans, sendHide, sendTake } from '@/lib/game/tactics'
import { sessionStore } from '@/lib/call/session-state'
import { createStore, useStore } from '@/lib/app/store'
import { useRoute } from '@/lib/app/router'
import { t } from '@/lib/i18n'
import { YourJob } from './Job'
import { useRoomPeople } from './people'
import { useShownPlan } from './plan-state'

const planStore = createStore({ open: false })

export function PlanSheet() {
  const open = useStore(planStore, (s) => s.open)
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const shownAt = useStore(plans, (s) => s.shown?.at ?? 0)
  const people = useRoomPeople()
  const shown = useShownPlan(Infinity, window, people)
  const [kept, setKept] = useState('')
  const route = useRoute()
  const onPlans = route.page === 'moments' && route.tab === 'plans'
  const seen = useRef(shownAt)
  // Somebody pressed "Show to team" (not me): open the sheet on it, unless the Plans page is already on screen.
  useEffect(() => {
    if (shownAt === seen.current) return
    seen.current = shownAt
    const s = plans.get().shown
    if (!onPlans && s && s.by !== selfId) planStore.patch({ open: true })
  }, [shownAt, onPlans, selfId])
  const has = !!shown
  useEffect(() => {
    if (onPlans || !has) planStore.patch({ open: false })
  }, [onPlans, has])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && planStore.patch({ open: false })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open || !shown) return null
  const close = () => planStore.patch({ open: false })
  return (
    <div className="pl-scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="pl-sheet pl-view" role="dialog" aria-label={t('Your job')}>
        <IconButton className="pl-x-close" icon="x" label={t('Close')} onClick={close} />
        <YourJob
          shown={shown}
          selfId={selfId}
          onTake={(id) => sendTake(id, selfId)}
          kept={kept === shown.plan.id}
          onKeep={hasPlan(shown.plan.id) ? undefined : () => savePlan(shown.map, copyPlan(shown.plan)) && setKept(shown.plan.id)}
          onHide={() => (sendHide(), close())}
        />
      </div>
    </div>
  )
}
