import { useEffect, useRef } from 'react'
import { personColor } from '@/lib/person'
import { cn } from '@/lib/utils'
import { levelOf, useHudModel, useRecentNotices } from './model'

// The overlay is a separate document, so it uses plain markup and CSS only: no Motion, no portals.
// A talking person is a bar in their colour whose width follows their voice, like a roster row.

const FRAME_MS = 50
const PAD_PX = 14

export function Hud({ win }: { win: Window }) {
  const model = useHudModel()
  const notices = useRecentNotices(win)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const timer = win.setInterval(() => {
      list.current?.querySelectorAll<HTMLElement>('[data-id]').forEach((row) => {
        const fill = row.querySelector<HTMLElement>('[data-fill]')
        const name = row.querySelector<HTMLElement>('[data-name]')
        if (!fill || !name) return
        const w = Math.max(1, row.clientWidth)
        const floor = Math.min(1, (name.offsetLeft + name.offsetWidth + PAD_PX) / w)
        const scale = row.dataset.live === 'true' ? floor + (1 - floor) * levelOf(row.dataset.id ?? '') : Math.min(1, 5 / w)
        fill.style.transform = `scaleX(${scale})`
      })
    }, FRAME_MS)
    return () => win.clearInterval(timer)
  }, [win])

  const rows = model.showAll ? model.people : model.people.filter((p) => p.speaking)
  const state = model.deafened ? 'Deafened' : model.muted ? 'Muted' : null

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5 bg-background p-2 text-foreground select-none">
      {(state || rows.length === 0) && (
        <div className="flex min-h-5 items-center justify-between gap-2 text-[11px] leading-5">
          <span className="truncate text-muted-foreground">{rows.length === 0 ? 'Quiet' : ''}</span>
          {state && <span className="shrink-0 rounded-sm bg-bad px-1.5 font-bold text-background">{state}</span>}
        </div>
      )}
      <ul ref={list} className="grid min-h-0 flex-1 content-start gap-1 overflow-hidden">
        {rows.map((p) => (
          <li
            key={p.id}
            data-id={p.id}
            data-live={p.speaking}
            className="track relative flex h-[26px] shrink-0 items-center overflow-hidden rounded-sm bg-surface"
          >
            <span
              data-fill
              aria-hidden="true"
              className="absolute inset-0 origin-left"
              style={{ background: personColor(p.color), transform: 'scaleX(0.02)' }}
            />
            <span
              data-name
              className={cn('track-text display relative inline-block max-w-full truncate px-2 text-[17px]', p.silenced && 'opacity-60')}
            >
              {p.name}
            </span>
          </li>
        ))}
      </ul>
      {notices.length > 0 && (
        <ul className="grid shrink-0 gap-0.5">
          {notices.map((n) => (
            <li key={n.id} className="notice-fade flex min-w-0 items-center gap-1.5 text-[11px] leading-4">
              <span aria-hidden="true" className="h-3 w-0.5 shrink-0 rounded-full" style={{ background: personColor(n.color ?? 9) }} />
              <span className="truncate">{n.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
