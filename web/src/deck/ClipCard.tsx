// "How I died" and the clips of this session, on the Game tab. Only exists while there is something to show.
import './media.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { clips, type PhoneClip } from './client'
import { Icon } from './icons'
import { select } from '@/lib/app/haptics'
import { useStore } from '@/lib/app/store'
import { t } from '@/lib/i18n'
import { ShareClip } from './ShareClip'
import { IconButton } from '@/ui/kit'

const KIND: Record<PhoneClip['kind'], string> = { death: t('How I died'), moment: t('Highlight'), manual: t('Clip'), lineup: t('Lineup') }

function Player({ clip, onClose }: { clip: PhoneClip; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [slow, setSlow] = useState(false)
  // A new clip starts at normal speed; the video restarts by itself because its source changes.
  useEffect(() => setSlow(false), [clip.id])
  useEffect(() => {
    if (video.current) video.current.playbackRate = slow ? 0.5 : 1
  }, [slow, clip.id])
  const sub = [clip.round ? t('Round {n}', { n: clip.round }) : '', clip.map.replace(/^de_/, '')].filter(Boolean).join(' · ')
  return (
    <div className="ccard">
      <div className="chead">
        <div>
          <div className="ct">{clip.kind === 'death' && clip.title !== t('Replay') ? KIND.death : clip.title || KIND[clip.kind]}</div>
          {sub && <div className="cs">{sub}</div>}
        </div>
        <ShareClip url={clip.url} title={clip.title || KIND[clip.kind]} className="glass" tone="glass" size="sm" />
        <IconButton tone="glass" label={t('Close')} onClick={onClose}>
          <Icon name="x" size={18} sw={2.2} />
        </IconButton>
      </div>
      <video key={clip.id} ref={video} src={clip.url} autoPlay muted loop playsInline controls={false} onLoadedMetadata={(e) => (e.currentTarget.playbackRate = slow ? 0.5 : 1)} />
      <button
        type="button"
        className="glass cslow"
        aria-pressed={slow}
        onClick={() => {
          select()
          setSlow(!slow)
        }}
      >
        0.5x
      </button>
    </div>
  )
}

/** The newest death clip, or the clip you picked below it. Closing hides it until something newer arrives. */
export function ClipCard({ fallback }: { fallback?: ReactNode }) {
  const items = useStore(clips, (s) => s.items)
  const [picked, setPicked] = useState<string | null>(null)
  const [hidden, setHidden] = useState<string | null>(null)
  const newest = items[0]?.id ?? null
  // Something new arrived: show it.
  useEffect(() => {
    setPicked(null)
    setHidden(null)
  }, [newest])
  const death = items.find((c) => c.kind === 'death')
  const shown = items.find((c) => c.id === picked) ?? death ?? items[0]
  if (!shown || hidden === shown.id) return <>{fallback}</>
  const others = items.filter((c) => c.id !== shown.id)
  return (
    <div className="clipwrap">
      <Player clip={shown} onClose={() => setHidden(shown.id)} />
      {others.length > 0 && (
        <div className="chips" role="group" aria-label={t('Other clips')}>
          {others.map((c) => (
            <button key={c.id} type="button" className="chip" onClick={() => { select(); setHidden(null); setPicked(c.id) }}>
              {c.title || KIND[c.kind]}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
