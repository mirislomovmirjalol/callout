import { Monitor, Moon, Sun } from 'lucide-react'
import { updateSettings, useSetting, type ThemeChoice } from '@/lib/settings'
import { cn } from '@/lib/utils'

const THEMES: Array<{ value: ThemeChoice; label: string; icon: typeof Sun }> = [
  { value: 'dark', label: 'Dark theme', icon: Moon },
  { value: 'light', label: 'Light theme', icon: Sun },
  { value: 'system', label: 'System theme', icon: Monitor },
]

/** One button that steps through dark, light and system. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSetting('theme')
  const index = Math.max(0, THEMES.findIndex((t) => t.value === theme))
  const current = THEMES[index]
  const next = THEMES[(index + 1) % THEMES.length]
  const Icon = current.icon
  return (
    <button
      type="button"
      onClick={() => updateSettings({ theme: next.value })}
      aria-label={`${current.label}. Switch to ${next.label.toLowerCase()}`}
      title={current.label}
      className={cn(
        'grid size-10 cursor-pointer place-items-center rounded-control text-muted-foreground transition-[background-color,color] duration-150 hover:bg-raised hover:text-foreground',
        className,
      )}
    >
      <Icon className="size-[18px]" />
    </button>
  )
}
