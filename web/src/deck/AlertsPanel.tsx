// Alerts tab: what happened in the room, newest first. Joins, leaves, messages and mutes, plus the PC's own notices.
import { useEffect, useRef, useState } from 'react'
import { type TimelineItem } from './client'
import { useAlerts } from './alerts'
import { Filled, Glyph } from './icons'
import { colorOf, ago } from './util'

function Dot({ item }: { item: TimelineItem }) {
  if (item.kind === 'error') return <span className="dot bad"><Filled name="warn" size={18} /></span>
  if (item.color !== undefined) {
    const c = colorOf(item.color)
    return (
      <span className="dot" style={{ ['--c' as string]: c } as React.CSSProperties}>
        {item.kind === 'mute' ? <Filled name={/ un(muted|deafened)$/.test(item.text) ? 'mic' : 'micoff'} size={16} /> : item.kind === 'chat' ? <Filled name="chat" size={16} /> : item.kind === 'sound' ? <Filled name="sounds" size={16} /> : <Glyph index={item.color} size={16} />}
      </span>
    )
  }
  return (
    <span className="dot plain">
      <Filled name={item.kind === 'connection' ? 'plug' : 'info'} size={18} />
    </span>
  )
}

export function AlertsPanel() {
  const items = useAlerts()
  // Only alerts that arrive after the panel first showed animate in.
  const baseline = useRef(Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(t)
  }, [])
  return (
    <>
      <h1 className="h1">Alerts</h1>
      <div className="scroll">
        {items.length === 0 ? (
          <p className="empty">Nothing yet. People joining, leaving, messages and mutes show up here.</p>
        ) : (
          <div className="tl">
            {items.map((it) => (
              <div key={it.id} className={it.at > baseline.current ? 'ev new' : 'ev'}>
                <Dot item={it} />
                <span className="t">{it.text}</span>
                <time className="num">{ago(it.at, now)}</time>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
