// The plan builder, opened from anywhere with openPlanBuilder() (open-builder.ts). This host is mounted once in App.tsx
// and stays tiny: the builder itself (PlanBuilder.tsx, radar and all) loads only the first time it opens. The undo toast
// for deleted plans lives here too, so it outlives the builder or list that deleted one.
import { lazy, Suspense } from 'react'
import { useStore } from '@/lib/app/store'
import { builder } from './open-builder'
import { UndoToast } from './undo'

const PlanBuilder = lazy(() => import('./PlanBuilder'))

export function PlanBuilderHost() {
  const open = useStore(builder, (s) => s.open)
  return (
    <>
      {open && (
        <Suspense fallback={null}>
          <PlanBuilder />
        </Suspense>
      )}
      <UndoToast />
    </>
  )
}
