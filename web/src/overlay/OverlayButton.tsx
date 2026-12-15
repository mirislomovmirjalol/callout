import { PictureInPicture2 } from 'lucide-react'
import { dockIconClass } from '@/components/bar-styles'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isOverlaySupported, toggleOverlay, useOverlayOpen } from './controller'

/**
 * Opens or closes the always-on-top overlay (a Document Picture-in-Picture window).
 * Renders nothing where the API does not exist (Firefox, Safari, mobile, Chrome before 116).
 */
export function OverlayButton() {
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
          className={dockIconClass}
        >
          <PictureInPicture2 className="size-5 shrink-0" />
        </button>
      </TooltipTrigger>
      <TooltipContent>Overlay</TooltipContent>
    </Tooltip>
  )
}
