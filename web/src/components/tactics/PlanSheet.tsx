// The PC's way into the tactics board: a large sheet over the room, opened by the Plan button in the dock.
import './tactics.css'
import { useEffect, useRef } from 'react'
import { Icon } from '@/components/Icon'
import { PlanView } from './PlanView'
import { plans } from '@/lib/tactics'
import { sessionStore } from '@/lib/session-state'
import { gameStore } from '@/lib/game'
import { createStore, useStore } from '@/lib/store'

export const planStore = createStore({ open: false })
export const togglePlan = () => planStore.patch({ open: !planStore.get().open })

export function PlanSheet() {
  const open = useStore(planStore, (s) => s.open)
  const map = useStore(gameStore, (s) => s.live?.map ?? '')
  const selfId = useStore(sessionStore, (s) => s.selfId)
  const channels = useStore(sessionStore, (s) => s.channels)
  const shownAt = useStore(plans, (s) => s.shown?.at ?? 0)
  const seen = useRef(shownAt)
  // Somebody pressed "Show to team": open the sheet on it.
  useEffect(() => {
    if (shownAt === seen.current) return
    seen.current = shownAt
    planStore.patch({ open: true })
  }, [shownAt])
  const ids = new Set<string>()
  const people = channels.flatMap((c) => c.members).filter((p) => !ids.has(p.id) && ids.add(p.id)).map((p) => ({ id: p.id, name: p.name }))
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && planStore.patch({ open: false })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  return (
    <div className="plan-scrim" onPointerDown={(e) => e.target === e.currentTarget && planStore.patch({ open: false })}>
      <div className="plan-sheet" role="dialog" aria-label="Plan">
        <button type="button" className="plan-x" aria-label="Close plan" onClick={() => planStore.patch({ open: false })}>
          <Icon name="x" size={20} />
        </button>
        <PlanView gameMap={map} selfId={selfId} people={people} />
      </div>
    </div>
  )
}
