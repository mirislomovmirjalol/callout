import '@/ui/screens/settings.css'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { tray, settingsSearch, type StepName } from '@/components/tray/tray-store'
import { Info, Sq, ToggleRow as Switch } from '@/ui/kit'
import { accountStore } from '@/lib/account/account'
import { t } from '@/lib/i18n'
import { GROUP_STEP, GROUPS, ROW_FALLBACK, searchSettings, type Entry } from '@/lib/app/settings-index'
import { reducedMotion } from '@/lib/app/spring'
import { useStore } from '@/lib/app/store'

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

// ------------------------------------------------------------------------------------------------ rows and sections

/** One settings row, findable by search: `data-row="<id>"` is what the scroll and the glow look for. */
export function Hit({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div className="st-hit" data-row={id}>
      {children}
    </div>
  )
}

/** A section of a page: a small title (with its (i)) and a line on the right, then the rows. */
export function Sec({ title, info, aside, children }: { title?: string; info?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="st-sec">
      {(title || aside) && (
        <div className="st-sech">
          {title ? <Label title={title} info={info} /> : <span />}
          {aside != null && aside !== false && <span className="st-aside">{aside}</span>}
        </div>
      )}
      {children}
    </section>
  )
}

/** A row with a bigger square: the groups on the first level, the tools. */
export function BigRow({ icon, tint, lead, label, hint, value, onClick, soon }: { icon?: IconName; tint?: string; lead?: ReactNode; label: string; hint?: string; value?: ReactNode; onClick?: () => void; soon?: boolean }) {
  const inner = (
    <>
      {lead ?? (icon && tint ? <Sq icon={icon} color={tint} size="lg" /> : null)}
      <span className="tx">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      {value != null && value !== '' && <span className="val">{value}</span>}
      {!soon && <Icon name="chevr" size={18} className="ic chev" />}
    </>
  )
  if (soon)
    return (
      <div className="ui-row" data-size="lg" data-soon aria-disabled="true">
        {inner}
        <span className="st-soon">{t('Soon')}</span>
      </div>
    )
  return (
    <button type="button" className="ui-row" data-size="lg" onClick={onClick}>
      {inner}
    </button>
  )
}

/** A row that opens its list right under itself: a microphone, headphones, the voice assistant. It adds no level. */
export function Disclosure({ id, icon, tint, label, hint, value, open, onToggle, children }: { id: string; icon: IconName; tint: string; label: string; hint?: string; value?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="st-hit" data-row={id} data-open={open || undefined}>
      <button type="button" className="ui-row" aria-expanded={open} onClick={onToggle}>
        <Sq icon={icon} color={tint} />
        {hint ? (
          <span className="tx">
            <span>{label}</span>
            <small>{hint}</small>
          </span>
        ) : (
          <span className="lbl">{label}</span>
        )}
        {value != null && value !== '' && <span className="val">{value}</span>}
        <Icon name="chevd" size={18} className="ic chev st-turn" />
      </button>
      {open && <div className="st-in">{children}</div>}
    </div>
  )
}

/** Which in-place row is open. A page can be asked to open one (`open` from search, or an old step name). */
export function useOpenRow(hl?: string, open?: boolean): [string | null, (id: string) => void] {
  const [row, setRow] = useState<string | null>(open && hl ? hl : null)
  return [row, (id) => setRow((cur) => (cur === id ? null : id))]
}

// ------------------------------------------------------------------------------------------------ the glow

const GLOW_MS = 1600
const SCROLL_PAD = 72

/**
 * Put the returned ref on a page's root. When `hl` names a row, the page scrolls to it (a little way from the top) and the
 * row glows softly for 1.6 s. It waits a moment first, so the tray has finished changing step (or fetching the page).
 */
export function useGlow(hl: string | undefined): RefObject<HTMLDivElement | null> {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!hl) return
    let off = 0
    const calm = reducedMotion()
    const on = window.setTimeout(
      () => {
        const base = root.current
        if (!base) return
        const find = (id: string) => base.querySelector<HTMLElement>(`[data-row="${id}"]`)
        const row = find(hl) ?? (ROW_FALLBACK[hl] ? find(ROW_FALLBACK[hl]) : null)
        if (!row) return
        const pane = row.closest<HTMLElement>('.ui-tray-pane')
        if (pane) pane.scrollTo({ top: Math.max(0, pane.scrollTop + row.getBoundingClientRect().top - pane.getBoundingClientRect().top - SCROLL_PAD), behavior: calm ? 'auto' : 'smooth' })
        row.setAttribute('data-lit', '')
        off = window.setTimeout(() => row.removeAttribute('data-lit'), GLOW_MS)
      },
      calm ? 0 : 240,
    )
    return () => {
      window.clearTimeout(on)
      window.clearTimeout(off)
    }
  }, [hl])
  return root
}

// ------------------------------------------------------------------------------------------------ the mic check

/** The mic check is fetched early, so a tap on "Check my mic" starts it inside the tap (an iPhone wants sound to start there). */
let doctor: typeof import('@/lib/audio/mic-doctor') | null = null
export function warmDoctor() {
  if (!doctor) void import('@/lib/audio/mic-doctor').then((m) => (doctor = m)).catch(() => undefined)
}
export function startMicCheck() {
  doctor?.startDoctor()
  tray.go('doctor')
}

// ------------------------------------------------------------------------------------------------ search

/** Go to the page of a search result; it scrolls to the row and the row glows. */
function openEntry(e: Entry) {
  if (e.group === 'top') return startMicCheck()
  const signedOut = e.group === 'account' && !accountStore.get().user
  tray.go((signedOut ? 'signin' : GROUP_STEP[e.group]) as StepName, signedOut ? {} : { hl: e.id, open: e.open })
}

const Magnifier = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="m15.5 15.5 5 5" />
  </svg>
)

/** The search field. Enter opens the first result. `onQuery` lets the window (whose results are a page of their own) follow. */
export function SearchField({ onQuery, small }: { onQuery?: (q: string) => void; small?: boolean }) {
  const q = useStore(settingsSearch, (s) => s.q)
  const input = useRef<HTMLInputElement>(null)
  const set = (v: string) => {
    settingsSearch.patch({ q: v })
    onQuery?.(v)
  }
  return (
    <label className="st-search" data-has={q ? '' : undefined} data-small={small || undefined}>
      <Magnifier />
      <input
        ref={input}
        type="search"
        enterKeyHint="search"
        placeholder={t('Search settings')}
        aria-label={t('Search settings')}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={q}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          const first = searchSettings(q, t)[0]
          if (!first) return
          e.preventDefault()
          openEntry(first)
        }}
      />
      <button
        type="button"
        className="st-search-x"
        aria-label={t('Clear search')}
        tabIndex={q ? 0 : -1}
        onClick={() => {
          set('')
          input.current?.focus()
        }}
      >
        <Icon name="x" size={14} stroke={2.4} />
      </button>
    </label>
  )
}

/** The results: each says where the row lives. */
export function SearchResults() {
  const q = useStore(settingsSearch, (s) => s.q).trim()
  const list = searchSettings(q, t).slice(0, 12)
  if (!list.length)
    return (
      <p className="st-empty">
        {t('Nothing called “{q}”.', { q })}
        <br />
        {t('Try mic, loud or delay.')}
      </p>
    )
  return (
    <div className="ui-stack" data-results>
      {list.map((e) => (
        <button key={e.id} type="button" className="ui-row" data-result={e.id} onClick={() => openEntry(e)}>
          <span className="tx">
            <span>{t(e.label)}</span>
            <small>{e.group === 'top' ? t('In Settings') : t('In {group}', { group: t(GROUPS.find((g) => g.id === e.group)?.label ?? '') })}</small>
          </span>
          <Icon name="chevr" size={18} className="ic chev" />
        </button>
      ))}
    </div>
  )
}
