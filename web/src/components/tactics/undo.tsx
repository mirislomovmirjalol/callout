// "Plan deleted · Undo": a small toast at the bottom instead of "tap again to delete". Rendered by PlanBuilderHost
// (mounted once in App.tsx), so it outlives the builder or list that deleted the plan.
import { useEffect } from 'react'
import { t } from '@/lib/i18n'
import { restorePlan, type PlanItem } from '@/lib/game/playbook'
import { createStore, useStore } from '@/lib/app/store'

const UNDO_MS = 6000
const undo = createStore<{ item: PlanItem | null; at: number }>({ item: null, at: 0 })

/** Offers to bring a deleted plan back for a few seconds. */
export function offerUndo(item: PlanItem | null) {
  if (item) undo.set({ item, at: Date.now() })
}

export function UndoToast() {
  const { item, at } = useStore(undo, (s) => s)
  useEffect(() => {
    if (!item) return
    const timer = window.setTimeout(() => undo.set({ item: null, at: 0 }), UNDO_MS)
    return () => window.clearTimeout(timer)
  }, [item, at])
  if (!item) return null
  return (
    <div className="pl-undo" role="status" key={at}>
      <span>{t('Deleted {name}', { name: item.n })}</span>
      <button
        type="button"
        onClick={() => {
          restorePlan(item)
          undo.set({ item: null, at: 0 })
        }}
      >
        {t('Undo')}
      </button>
    </div>
  )
}
