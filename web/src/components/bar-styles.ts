/** Square icon buttons in the dock. */
export const dockIconClass =
  'inline-flex size-10 shrink-0 sm:size-12 cursor-pointer items-center justify-center rounded-control border bg-raised text-foreground transition-[background-color,transform] duration-150 ease-out hover:bg-border active:scale-[0.96] aria-pressed:bg-foreground aria-pressed:text-background data-[state=open]:bg-foreground data-[state=open]:text-background'

/** DialogContent position and motion as a bottom sheet under 640px (it slides the full way, like a native sheet). */
export const sheetBase =
  'max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:ease-[cubic-bezier(0.32,0.72,0,1)] max-sm:data-[state=open]:duration-300 max-sm:data-[state=closed]:zoom-out-100 max-sm:data-[state=open]:zoom-in-100 max-sm:data-[state=closed]:slide-out-to-bottom-full max-sm:data-[state=open]:slide-in-from-bottom-full'

/** DialogContent overrides: a bottom sheet under 640px, the normal centred dialog above. */
export const sheetClass = `${sheetBase} max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]`
