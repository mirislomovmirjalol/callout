import '@/design/fun.css'
import { tap } from '@/lib/haptics'
import { requestReplay, useReplay } from '@/lib/replay'

/**
 * The Replay tile, the first in Sounds. It is a `.stile` like the others: the whole channel hears the last
 * 8 seconds of talking once more. Without enough talk it looks quiet and says so when pressed; while it plays, a
 * thin ring around its dot fills for the length of the replay.
 */
export function ReplayTile() {
  const { ready, playing, startedAt, duration } = useReplay()
  return (
    <button
      type="button"
      className="stile replay"
      aria-disabled={!ready}
      aria-busy={playing}
      aria-label="Replay"
      aria-keyshortcuts="R"
      onClick={() => {
        tap()
        void requestReplay()
      }}
    >
      <span className="rdot">
        <svg className="ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3.5 12a8.5 8.5 0 1 0 2.7-6.2M3.5 4.5v4.2h4.2M12 8v4.2l2.8 1.8" />
        </svg>
        {playing && (
          <svg key={startedAt} className="rring" viewBox="0 0 38 38" aria-hidden="true" style={{ ['--dur' as string]: `${duration}ms` }}>
            <circle cx="19" cy="19" r="15.9" pathLength={100} />
          </svg>
        )}
      </span>
      <span>Replay</span>
    </button>
  )
}
