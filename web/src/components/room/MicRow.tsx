import '@/ui/screens/settings.css'
import { useEffect } from 'react'
import { IconButton, Info, Sq } from '@/ui/kit'
import { applyWatchFix, dismissWatch, startMicWatch, watchStore } from '@/lib/audio/mic-watch'
import { t } from '@/lib/i18n'
import { useStore } from '@/lib/app/store'

/**
 * The mic doctor's quiet row: at most one thing that is wrong with your mic, in a few words, with a one-click fix.
 * The reason waits behind the (i). It also runs the watch while the room is open. Shows nothing when all is well.
 */
export function MicRow() {
  useEffect(() => startMicWatch(), [])
  const issue = useStore(watchStore, (s) => s.issue)
  if (!issue) return null
  return (
    <div className="nudge mic-row" role="status" aria-live="polite" data-watch={issue.kind}>
      <Sq icon="mic" color="var(--orange)" size="lg" />
      <p>{t(issue.title)}</p>
      <Info text={t(issue.detail)} about={t(issue.title)} />
      {issue.fixLabel && (
        <button type="button" className="rm-fix" onClick={applyWatchFix}>
          {t(issue.fixLabel)}
        </button>
      )}
      <IconButton icon="x" tone="plain" iconSize={18} label={t('Not now')} onClick={dismissWatch} />
    </div>
  )
}
