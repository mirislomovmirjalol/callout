import { Bell, Bug, Drum, Frown, Megaphone, OctagonX, PartyPopper, Volume2, Waves, type LucideIcon } from 'lucide-react'
import { dockIconClass } from '@/components/bar-styles'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { sendSound } from '@/lib/session'
import { updateSettings, useSetting } from '@/lib/settings'
import { SOUNDS, type SoundId } from '@/lib/soundboard'
import { cn } from '@/lib/utils'

const ICONS: Record<SoundId, LucideIcon> = {
  airhorn: Megaphone,
  rimshot: Drum,
  'sad-trombone': Frown,
  ding: Bell,
  buzzer: OctagonX,
  crickets: Bug,
  fanfare: PartyPopper,
  boing: Waves,
}

/** Eight clips that play for everyone in your channel. The server only passes on which one. */
export function Soundboard({ className }: { className?: string }) {
  const volume = useSetting('soundVolume')
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Soundboard" className={cn(dockIconClass, className)}>
              <Volume2 className="size-5" />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Soundboard</TooltipContent>
      </Tooltip>
      <PopoverContent side="top" align="end" sideOffset={10} className="w-[min(19rem,calc(100vw-1.5rem))] rounded-panel p-3">
        <p className="px-1 pb-2 text-xs text-muted-foreground">Plays for everyone in your channel.</p>
        <ul className="grid grid-cols-2 gap-1.5">
          {SOUNDS.map(({ id, label }) => {
            const Icon = ICONS[id]
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => sendSound(id)}
                  className="flex h-11 w-full cursor-pointer items-center gap-2 rounded-control border bg-surface px-2.5 text-left text-[13px] font-medium transition-[background-color,transform] duration-100 hover:bg-raised active:scale-[0.97]"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              </li>
            )
          })}
        </ul>
        <div className="mt-3 flex items-center gap-3 px-1">
          <label htmlFor="sound-volume" className="shrink-0 text-xs text-muted-foreground">
            Volume
          </label>
          <Slider
            id="sound-volume"
            aria-label="Soundboard volume"
            min={0}
            max={100}
            step={5}
            value={[Math.round(volume * 100)]}
            onValueChange={([next]) => updateSettings({ soundVolume: next / 100 })}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
