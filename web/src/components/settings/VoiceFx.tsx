import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import '@/ui/screens/sounds.css'
import { Info } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { tap } from '@/lib/app/haptics'
import { setVoiceFx, useVoiceFx, useVoiceFxOk, VOICE_FX, type VoiceFxId } from '@/lib/audio/voice-fx'

/** One glyph per voice (13), outline, `currentColor`, drawn on the same 24 grid and 1.75 stroke as the rest of the icons. */
const GLYPH: Record<VoiceFxId, ReactNode> = {
  normal: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  deep: <path d="M12 4.5v11M7.5 11.5l4.5 4.5 4.5-4.5M6.5 20h11" />,
  giant: <path d="M7 5.5l5 5 5-5M7 12.5l5 5 5-5" />,
  high: <path d="M12 19.5v-11M7.5 12.5L12 8l4.5 4.5M6.5 4h11" />,
  radio: (
    <>
      <circle cx="12" cy="12" r="1.6" />
      <path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.4 5.4a9.4 9.4 0 0 0 0 13.2M18.6 5.4a9.4 9.4 0 0 1 0 13.2" />
    </>
  ),
  robot: (
    <>
      <rect x="5" y="9" width="14" height="10.5" rx="3" />
      <path d="M12 9V5.5M10 5.5h4M9.5 14h.01M14.5 14h.01" />
    </>
  ),
  demon: (
    <>
      <circle cx="12" cy="14" r="6" />
      <path d="M6.5 3.5c0 2.6 1 4.4 2.6 5.4M17.5 3.5c0 2.6-1 4.4-2.6 5.4M9.5 13.5h.01M14.5 13.5h.01M9.8 17c1.4.8 3 .8 4.4 0" />
    </>
  ),
  chipmunk: (
    <>
      <circle cx="12" cy="13.5" r="6.2" />
      <circle cx="6" cy="6" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M9.5 12h.01M14.5 12h.01M10.6 15.8v2.6h2.8v-2.6" />
    </>
  ),
  alien: (
    <>
      <path d="M12 3.5c4.2 0 7 3.2 7 7 0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10 0-3.8 2.8-7 7-7z" />
      <path d="M7.8 10.5c1.8.2 3 1 3.6 2.4M16.2 10.5c-1.8.2-3 1-3.6 2.4" />
    </>
  ),
  stadium: (
    <>
      <ellipse cx="12" cy="9" rx="8" ry="3" />
      <path d="M4 9v5.5c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V9M8 9.2c0 .8 1.8 1.4 4 1.4s4-.6 4-1.4" />
    </>
  ),
  megaphone: <path d="M4.5 9.5v5h3l8 4V5.5l-8 4zM18.5 9.5a3.5 3.5 0 0 1 0 5M8 14.5l1 4.5h2" />,
  underwater: (
    <>
      <circle cx="9" cy="14.5" r="4" />
      <circle cx="16.5" cy="8.5" r="2.5" />
      <circle cx="17" cy="17.5" r="1.5" />
    </>
  ),
  ghost: (
    <>
      <path d="M5.5 20V11a6.5 6.5 0 0 1 13 0v9l-2.17-1.8L14.17 20 12 18.2 9.83 20l-2.16-1.8z" />
      <path d="M9.5 11h.01M14.5 11h.01" />
    </>
  ),
}

/**
 * "Your voice": a horizontal row of round tiles, one per voice, one chosen. Others hear it; Normal takes the
 * effect out of the audio path altogether. The voice is session state: it is Normal each time you join.
 */
export function VoiceFxRow({ title = true }: { title?: boolean }) {
  const voice = useVoiceFx()
  const ok = useVoiceFxOk()
  const scroller = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState('')

  // Edge fades only where there is more to scroll to.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => {
      const left = el.scrollLeft > 4
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
      setFade((left ? 'l ' : '') + (right ? 'r' : ''))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [])

  const choose = (id: VoiceFxId) => {
    tap()
    void setVoiceFx(id)
  }

  // Radio group: arrows move the choice, only the chosen tile is in the tab order.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const usable = VOICE_FX.filter((v) => ok || v.id === 'normal')
    const at = usable.findIndex((v) => v.id === voice)
    const next = usable[(at + step + usable.length) % usable.length]
    choose(next.id)
    scroller.current?.querySelector<HTMLElement>(`[data-voice="${next.id}"]`)?.focus()
  }

  return (
    <div className="rm-vfx-wrap">
      {(title || !ok) && (
        <div className="st-lab">
          {title && <p className="ui-label">{t('Your voice')}</p>}
          {!ok && <Info text={t('The voice changer does not work in this browser.')} about={t('Your voice')} />}
        </div>
      )}
      <div ref={scroller} className="rm-vfx" role="radiogroup" aria-label={t('Your voice')} data-fade={fade.trim()} onKeyDown={onKey}>
        {VOICE_FX.map((v) => {
          const on = v.id === voice
          const off = !ok && v.id !== 'normal'
          return (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-voice={v.id}
              className="rm-voice"
              tabIndex={on ? 0 : -1}
              disabled={off}
              onClick={() => choose(v.id)}
            >
              <span className="rm-voice-dot">
                <svg className="ic" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {GLYPH[v.id]}
                </svg>
              </span>
              <span className="rm-voice-name">{t(v.label)}</span>
              <span className="rm-voice-add">{v.delayMs > 0 ? t('+{n} ms', { n: v.delayMs }) : ''}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
