// Opens the plan builder from any screen (Home, the app bar, the Plans page, the room). The builder itself is
// components/tactics/PlanBuilderHost.tsx, mounted once in App.tsx. Keep this file tiny: it is imported eagerly.
import { createStore } from '@/lib/app/store'

export interface BuilderState {
  open: boolean
  /** Map id to start on (de_mirage…); null = the current map from CS2, else the last one used. */
  map: string | null
  /** Plan id to edit; null = a new plan. */
  plan: string | null
}

export const builder = createStore<BuilderState>({ open: false, map: null, plan: null })

export function openPlanBuilder(opts: { map?: string; plan?: string } = {}) {
  builder.set({ open: true, map: opts.map ?? null, plan: opts.plan ?? null })
}

export function closePlanBuilder() {
  builder.patch({ open: false })
}
