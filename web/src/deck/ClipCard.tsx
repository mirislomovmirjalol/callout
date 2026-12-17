// "How I died" and the live strip. Both sit on top of the Room tab's list and only exist while there is something to show.
import { useEffect, useRef, useState } from 'react'
import { clips, type PhoneClip } from './client'
import { Icon } from './icons'
import { select } from '@/lib/haptics'
import { useStore } from '@/lib/store'
import type { DeckGame } from '@/lib/deck-protocol'

/** HP, money, round and score, from the game. Fades when the game has been quiet. */
export function LiveStrip({ game }: { game: DeckGame }) {
  const stale = game.ago > 10
  return (
    <div className={`live${stale ? ' stale' : ''}${game.alive ? '' : ' dead'}`} role="group" aria-label={`Game, round ${game.round}`}>
      <div>
        <b className="num">{game.alive ? game.health : 0}</b>
        <small>HP</small>
      </div>
      <div>
        <b className="num">${game.money}</b>
        <small>Money</small>
      </div>
      <div>
        <b className="num">{game.round}</b>
        <small>Round</small>
      </div>
      <div>
        <b className="num">
          {game.ct}:{game.t}
        </b>
        <small>CT : T</small>
      </div>
    </div>
  )
}

const KIND: Record<PhoneClip['kind'], string> = { death: 'How I died', moment: 'Highlight', manual: 'Clip' }

function Player({ clip, onClose }: { clip: PhoneClip; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [slow, setSlow] = useState(false)
  // A new clip starts at normal speed; the video restarts by itself because its source changes.
  useEffect(() => setSlow(false), [clip.id])
  useEffect(() => {
    if (video.current) video.current.playbackRate = slow ? 0.5 : 1
  }, [slow, clip.id])
  const sub = [clip.round ? `Round ${clip.round}` : '', clip.map.replace(/^de_/, '')].filter(Boolean).join(' · ')
  return (
    <div className="ccard">
      <div className="chead">
        <div>
          <div className="ct">{clip.kind === 'death' ? 'How I died' : clip.title || KIND[clip.kind]}</div>
          {sub && <div className="cs">{sub}</div>}
        </div>
        <button type="button" className="cx" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      </div>
      <video key={clip.id} ref={video} src={clip.url} autoPlay muted loop playsInline controls={false} onLoadedMetadata={(e) => (e.currentTarget.playbackRate = slow ? 0.5 : 1)} />
      <button
        type="button"
        className="cslow"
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
/** Before the first match: what will show here, and what is still missing. */
export function GameHint({ rec }: { rec: boolean }) {
  return (
    <div className="live stale" role="note">
      <p style={{ margin: 0, fontSize: 14, lineHeight: '20px' }}>
        {rec ? 'Recording. Start a match: your HP, money and round show here, and how you died plays here after each death.' : 'Turn on Record on the PC (Clips button), then play a match. Your HP, money and round show here, and how you died plays here.'}
      </p>
    </div>
  )
}

export function ClipCard() {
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
  if (!shown || hidden === shown.id) return null
  const others = items.filter((c) => c.id !== shown.id)
  return (
    <div className="clipwrap">
      <Player clip={shown} onClose={() => setHidden(shown.id)} />
      {others.length > 0 && (
        <div className="cchips" role="group" aria-label="Other clips">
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
