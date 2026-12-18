import '@/ui/screens/settings.css'
import type { ReactNode } from 'react'
import { Info, ToggleRow as Switch } from '@/ui/kit'
import { t } from '@/lib/i18n'

/** The meter's colour by loudness: green while healthy, amber near the top, red when it clips. */
export function meterTone(level: number): 'caution' | 'danger' | undefined {
  return level > -14 ? 'danger' : level > -24 ? 'caution' : undefined
}

/** A settings page body: groups, 24 px apart. The tray header carries the title. */
export function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="st-page" data-gap="lg">
      {children}
    </div>
  )
}

/** A small label with its (i) beside it: the long text lives behind the (i). Strings are English keys. */
export function Label({ title, info }: { title: string; info?: ReactNode }) {
  return (
    <div className="st-lab">
      <h3 className="ui-label">{t(title)}</h3>
      {info &&
        (typeof info === 'string' ? (
          <Info text={t(info)} about={t(title)} />
        ) : (
          <Info about={t(title)}>
            <div className="st-tips">{info}</div>
          </Info>
        ))}
    </div>
  )
}

export function Group({ title, info, children }: { title?: string; info?: ReactNode; children: ReactNode }) {
  return (
    <section className="st-sec">
      {title && <Label title={title} info={info} />}
      <div className="st-box">{children}</div>
    </section>
  )
}

/** A line in a box: a title and a control on the right. `description` waits behind an (i). */
export function Row({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="ui-row">
      <div className="tx">
        <span>{t(title)}</span>
      </div>
      {description && <Info text={t(description)} about={t(title)} />}
      {children}
    </div>
  )
}

/** A switch inside a box. A toggle button, so it announces its name and state. */
export function ToggleRow({ title, description, checked, onChange }: { id?: string; title: string; description?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <Switch label={t(title)} hint={description ? t(description) : undefined} on={checked} onChange={onChange} />
}

export function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' }) {
  return (
    <p className="st-note" data-tone={tone === 'warn' ? 'warn' : undefined}>
      {children}
    </p>
  )
}
