import type { ComponentType } from 'react'
import type { StepParams } from './tray-store'

export interface StepDef {
  /** Visible title in the tray header. */
  title: (params: StepParams) => string
  /** Spoken name when the visible title is empty. */
  aria?: (params: StepParams) => string
  /** No top padding: the body brings its own header. */
  flat?: boolean
  /** On a desktop: 'small' is a popover beside the control that opened it (the default), 'window' a centred window
      with the sections on the left, for settings and other long flows. Touch screens always get a sheet. */
  size?: 'small' | 'window'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Body: ComponentType<any>
}
