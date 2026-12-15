import { m } from 'motion/react'
import { move } from '@/lib/motion'
import { ON_PERSON, personColor } from '@/lib/person'
import { cn } from '@/lib/utils'

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
  return (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toUpperCase()
}

interface AvatarProps {
  name: string
  /** Teammate colour index from the server. */
  color: number
  dim?: boolean
  size?: 'sm' | 'md'
  /** Shared layout id: the avatar glides between places that render the same id (channel moves). */
  layoutId?: string
  className?: string
}

/** A disc in the person's colour with their initials in dark ink. */
export function Avatar({ name, color, dim, size = 'md', layoutId, className }: AvatarProps) {
  return (
    <m.span
      aria-hidden="true"
      layoutId={layoutId}
      transition={move}
      style={{ background: personColor(color), color: ON_PERSON }}
      className={cn(
        'relative grid shrink-0 place-items-center rounded-full font-bold transition-opacity duration-200 ease-out',
        size === 'md' ? 'size-9 text-[13px]' : 'size-[22px] text-[9px]',
        dim && 'opacity-50',
        className,
      )}
    >
      {initials(name)}
    </m.span>
  )
}
