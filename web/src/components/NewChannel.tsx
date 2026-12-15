import { Plus } from 'lucide-react'
import { m } from 'motion/react'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { enter } from '@/lib/motion'
import { cn } from '@/lib/utils'

export const MAX_CHANNELS = 12
export const MAX_CHANNEL_NAME = 24

interface NewChannelProps {
  count: number
  supported: boolean
  onCreate: (name: string) => void
  /** `chip` is the narrow-width variant that sits in the switcher row. */
  variant?: 'row' | 'chip'
  className?: string
}

/** "+ New channel" that turns into an inline name field. */
export function NewChannel({ count, supported, onCreate, variant = 'row', className }: NewChannelProps) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const full = count >= MAX_CHANNELS
  const disabled = !supported || full

  useEffect(() => {
    if (adding) input.current?.focus()
  }, [adding])

  const close = () => {
    setAdding(false)
    setName('')
    window.requestAnimationFrame(() => trigger.current?.focus())
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!clean) return
    onCreate(clean)
    close()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  if (adding) {
    return (
      <m.form
        initial={{ opacity: 0, x: -6 }}
        animate={{ opacity: 1, x: 0, transition: enter }}
        onSubmit={submit}
        className={cn('flex items-center gap-2', variant === 'chip' && 'min-w-[17rem] flex-1', className)}>
        <input
          ref={input}
          value={name}
          maxLength={MAX_CHANNEL_NAME}
          aria-label="New channel name"
          placeholder="Channel name"
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!name.trim()) close()
          }}
          className={cn(
            'h-9 min-w-0 flex-1 rounded-[10px] border border-input bg-transparent px-3 text-[16px] outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus-visible:border-foreground sm:text-[13px]',
            variant === 'chip' && 'rounded-full',
          )}
        />
        <button
          type="submit"
          disabled={!name.trim()}
          className="h-9 shrink-0 cursor-pointer rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background transition-opacity duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-40"
        >
          Create
        </button>
      </m.form>
    )
  }

  const reason = !supported
    ? 'Channels need the updated server'
    : full
      ? `A space holds up to ${MAX_CHANNELS} channels`
      : 'Create a channel and move into it'

  return (
    <button
      ref={trigger}
      type="button"
      disabled={disabled}
      onClick={() => setAdding(true)}
      title={reason}
      className={cn(
        'inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-[color,background-color,transform] duration-150 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:text-muted-foreground',
        variant === 'chip'
          ? 'h-9 shrink-0 rounded-full border border-dashed border-input px-3 hover:bg-accent'
          : 'h-9 w-full rounded-lg px-2.5 hover:bg-accent/60',
        className,
      )}
    >
      <Plus className="size-3.5" />
      New channel
    </button>
  )
}
