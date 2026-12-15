export const barIconClass =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#f4f3f0]/80 transition-colors duration-150 ease-out outline-none hover:bg-white/10 hover:text-[#f4f3f0] focus-visible:ring-2 focus-visible:ring-[#f4f3f0]/70'

/** DialogContent position and motion as a bottom sheet under 640px (it slides the full way, like a native sheet). */
export const sheetBase =
  'max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:ease-[cubic-bezier(0.32,0.72,0,1)] max-sm:data-[state=open]:duration-300 max-sm:data-[state=closed]:zoom-out-100 max-sm:data-[state=open]:zoom-in-100 max-sm:data-[state=closed]:slide-out-to-bottom-full max-sm:data-[state=open]:slide-in-from-bottom-full'

/** DialogContent overrides: a bottom sheet under 640px, the normal centred dialog above. */
export const sheetClass = `${sheetBase} max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]`
