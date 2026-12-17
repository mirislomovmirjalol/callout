// The game area: the "How I died" player when there is a clip, else the live strip, else one line of hint.
import { useEffect, useRef, useState } from 'react'
import { clips, type PhoneClip } from './client'
import { Icon } from './icons'
import { select } from '@/lib/haptics'
import { useStore } from '@/lib/store'
import type { DeckGame } from '@/lib/deck-protocol'

/** HP, money, round and score, from the game. Fades when the game has been quiet. */
function LiveStrip({ game, compact }: { game: DeckGame; compact?: boolean }) {
  const stale = game.ago > 10
  return (
    <div className={`live${compact ? ' compact' : ''}${stale ? ' stale' : ''}${game.alive ? '' : ' dead'}`} role="group" aria-label={`Game, round ${game.round}`}>
      <div className="hp">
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
      <video key={clip.id} ref={video} src={clip.url} autoPlay muted loop playsInline controls={false} onLoadedMetadata={(e) => (e.currentTarget.playbackRate = slow ? 0.5 : 1)} />
      <div className="ctag">
        <div className="ct">{clip.kind === 'death' ? 'How I died' : clip.title || KIND[clip.kind]}</div>
        {sub && <div className="cs">{sub}</div>}
      </div>
      <button type="button" className="cx" aria-label="Close" onClick={onClose}>
        <Icon name="x" size={18} />
      </button>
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

/** One short line: what will show here, and what is still missing. */
function GameHint({ rec }: { rec: boolean }) {
  return (
    <p className="hint" role="note">
      {rec ? 'Recording. Play a match: your HP and money show here.' : 'Turn on Record on the PC to see how you died here.'}
    </p>
  )
}

/** The newest death clip, or the clip you picked below it. Closing hides it until something newer arrives. */
export function Stage({ game, rec }: { game?: DeckGame | null; rec: boolean }) {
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
  const showClip = shown && hidden !== shown.id
  const others = items.filter((c) => c.id !== shown?.id)
  return (
    <div className="stage">
      {showClip ? <div className="clipwrap"><Player clip={shown} onClose={() => setHidden(shown.id)} /></div> : game ? <LiveStrip game={game} /> : <GameHint rec={rec} />}
      {showClip && game && <LiveStrip game={game} compact />}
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
