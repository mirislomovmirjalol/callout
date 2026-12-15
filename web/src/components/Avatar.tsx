import { m } from 'motion/react'
import { move } from '@/lib/motion'
import { cn } from '@/lib/utils'

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
  return (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toUpperCase()
}

interface AvatarProps {
  name: string
  /** Speaking: inverts to ink and shows the halo ring. */
  live?: boolean
  dim?: boolean
  size?: 'sm' | 'md'
  /** Shared layout id: the avatar glides between places that render the same id (channel moves). */
  layoutId?: string
  className?: string
}

export function Avatar({ name, live, dim, size = 'md', layoutId, className }: AvatarProps) {
  return (
    <m.span
      aria-hidden="true"
      layoutId={layoutId}
      transition={move}
      className={cn(
        'relative grid shrink-0 place-items-center rounded-full font-semibold transition-[background-color,color,opacity] duration-200 ease-out',
        size === 'md' ? 'size-9 text-[13px]' : 'size-[22px] text-[9px]',
        live ? 'bg-foreground text-background' : 'bg-avatar text-avatar-foreground',
        dim && 'opacity-50',
        className,
      )}
    >
      {initials(name)}
      {size === 'md' && (
        <span
          className={cn(
            'absolute -inset-1 rounded-full border-[1.5px] border-foreground transition-[opacity,transform] duration-300 ease-out',
            live ? 'scale-100 opacity-25' : 'scale-90 opacity-0',
          )}
        />
      )}
    </m.span>
  )
}
