import { select } from '@/lib/haptics'
import type { ReactNode } from 'react'

/** A settings page body: an optional quiet intro, then groups. The tray header carries the title. */
export function Panel({ description, children }: { title?: string; description?: string; children: ReactNode }) {
  return (
    <div className="spanel">
      {description && <p className="note intro">{description}</p>}
      {children}
    </div>
  )
}

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="sgroup">
      {title && <h3 className="lbl">{title}</h3>}
      <div className="tilebox">{children}</div>
    </section>
  )
}

export function Row({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="row-in">
      <div className="tx">
        <b>{title}</b>
        {description && <small>{description}</small>}
      </div>
      {children}
    </div>
  )
}

/** A switch inside a tile box. A toggle button, so it announces its name and state. */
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
    <button id={id} type="button" className="row-in tg" aria-pressed={checked} aria-describedby={`${id}-desc`} onClick={() => {
        select()
        onChange(!checked)
      }}>
      <span className="tx">
        <b>{title}</b>
        <small id={`${id}-desc`}>{description}</small>
      </span>
      <span className="switch" />
    </button>
  )
}

export function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' }) {
  return <p className={tone === 'warn' ? 'note warn' : 'note'} style={{ margin: '0 4px' }}>{children}</p>
}
