import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import '@/ui/screens/sounds.css'
import { Info } from '@/ui/kit'
import { t } from '@/lib/i18n'
import { tap } from '@/lib/haptics'
import { setVoiceFx, useVoiceFx, useVoiceFxOk, VOICE_FX, type VoiceFxId } from '@/lib/voice-fx'

/** One glyph per voice, outline, `currentColor`, drawn on the same 24 grid and 1.75 stroke as the rest of the icons. */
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
