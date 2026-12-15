import type { ComponentType } from 'react'
import type { StepParams } from './tray-store'

export interface StepDef {
  /** Visible title in the tray header. */
  title: (params: StepParams) => string
  /** Spoken name when the visible title is empty. */
  aria?: (params: StepParams) => string
  /** No top padding: the body brings its own header. */
  flat?: boolean
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Body: ComponentType<any>
}
