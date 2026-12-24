import { t } from '@/lib/i18n'
import '@/ui/screens/sounds.css'
import { tap } from '@/lib/app/haptics'
import { requestReplay, useReplay } from '@/lib/audio/replay'
import { Sq } from '@/ui/kit'

/**
 * The Replay tile, the first in Sounds. It is a tile like the others: the whole channel hears the last
 * 8 seconds of talking once more. Without enough talk it looks quiet and says so when pressed; while it plays, a
 * thin line around its square fills for the length of the replay.
 */
export function ReplayTile() {
  const { ready, playing, startedAt, duration } = useReplay()
  return (
    <button
      type="button"
      className="rm-tile"
      data-replay=""
      aria-disabled={!ready}
      aria-busy={playing}
      aria-label={t('Replay')}
      aria-keyshortcuts="R"
      onClick={() => {
        tap()
        void requestReplay()
      }}
    >
      <span className="rm-replay-sq">
        <Sq color="var(--indigo)">
          <svg className="ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3.5 12a8.5 8.5 0 1 0 2.7-6.2M3.5 4.5v4.2h4.2M12 8v4.2l2.8 1.8" />
          </svg>
        </Sq>
        {playing && (
          <svg key={startedAt} className="rm-ring" viewBox="0 0 38 38" aria-hidden="true" style={{ ['--dur' as string]: `${duration}ms` }}>
            <rect x="1" y="1" width="36" height="36" rx="12" pathLength={100} />
          </svg>
        )}
      </span>
      <span>{t('Replay')}</span>
    </button>
  )
}
