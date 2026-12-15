import { PictureInPicture2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { barIconClass } from '@/components/bar-styles'
import { cn } from '@/lib/utils'
import { isOverlaySupported, toggleOverlay, useOverlayOpen } from './controller'

interface OverlayButtonProps {
  /** Show the word "Overlay" next to the icon (the other control-bar buttons do). */
  showLabel?: boolean
  className?: string
}

/**
 * Opens or closes the always-on-top in-game overlay (a Document Picture-in-Picture window).
 * Renders nothing where the API doesn't exist (Firefox, Safari, mobile, Chrome < 116).
 * Styled like the control-bar pill buttons; pass `className` to override the sizing.
 */
export function OverlayButton({ showLabel = false, className }: OverlayButtonProps) {
  const open = useOverlayOpen()
  if (!isOverlaySupported()) return null

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={open}
          aria-label={open ? 'Close overlay' : 'Open overlay'}
          // Must call straight from the click: requestWindow needs the user gesture.
          onClick={() => void toggleOverlay()}
          className={cn(barIconClass, open && 'bg-[#f4f3f0] text-[#141414] hover:bg-[#f4f3f0] hover:text-[#141414]', className)}
        >
          <PictureInPicture2 className="size-4 shrink-0" />
          {showLabel && <span className="truncate max-[340px]:hidden">Overlay</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent>Overlay</TooltipContent>
    </Tooltip>
  )
}

export default OverlayButton
