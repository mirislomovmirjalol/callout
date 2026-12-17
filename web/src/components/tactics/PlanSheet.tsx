// The PC's way into the tactics board: a large sheet over the room, opened by the Plan button in the dock.
import './tactics.css'
import { useEffect } from 'react'
import { Icon } from '@/components/Icon'
import { Board } from './Board'
import { gameStore } from '@/lib/game'
import { createStore, useStore } from '@/lib/store'

export const planStore = createStore({ open: false })
export const togglePlan = () => planStore.patch({ open: !planStore.get().open })

export function PlanSheet() {
  const open = useStore(planStore, (s) => s.open)
  const map = useStore(gameStore, (s) => s.live?.map ?? '')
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
        <Board gameMap={map} />
      </div>
    </div>
  )
}
