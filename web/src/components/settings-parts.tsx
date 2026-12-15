import type { ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

export function Panel({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-5">
      <header className="grid gap-1.5">
        <h2 className="text-[1.5rem] leading-none font-semibold tracking-[-0.03em]">{title}</h2>
        {description && <p className="text-[14px] leading-snug text-muted-foreground">{description}</p>}
      </header>
      {children}
    </div>
  )
}

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      {title && <h3 className="px-1 text-xs font-medium text-muted-foreground">{title}</h3>}
      <div className="divide-y divide-border overflow-hidden rounded-xl border bg-card">{children}</div>
    </section>
  )
}

export function Row({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="grid gap-0.5">
        <span className="text-[15px] font-medium">{title}</span>
        {description && <p className="text-[13px] leading-snug text-muted-foreground">{description}</p>}
      </div>
      {children}
    </div>
  )
}

export function ToggleRow({
  id,
  title,
  description,
  checked,
  onChange,
}: {
  id: string
  title: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="grid gap-0.5">
        <Label htmlFor={id} className="text-[15px] font-medium">
          {title}
        </Label>
        <p id={`${id}-desc`} className="text-[13px] leading-snug text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch id={id} aria-describedby={`${id}-desc`} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

export function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' }) {
  return (
    <p
      className={
        tone === 'warn'
          ? 'rounded-[10px] border border-warn/40 px-3.5 py-3 text-[13px] leading-snug text-foreground'
          : 'px-1 text-[13px] leading-snug text-muted-foreground'
      }
    >
      {children}
    </p>
  )
}
