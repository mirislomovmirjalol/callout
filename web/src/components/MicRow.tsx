import { useEffect } from 'react'
import { Icon } from '@/components/Icon'
import { applyWatchFix, dismissWatch, startMicWatch, watchStore } from '@/lib/mic-watch'
import { useStore } from '@/lib/store'
import './features.css'

/**
 * The mic doctor's quiet row: at most one thing that is wrong with your mic, in plain words, with a one-click fix.
 * It also runs the watch while the room is open. Shows nothing when all is well.
 */
export function MicRow() {
  useEffect(() => startMicWatch(), [])
  const issue = useStore(watchStore, (s) => s.issue)
  if (!issue) return null
  return (
    <div className="nudge mic-row" role="status" aria-live="polite" data-watch={issue.kind}>
      <p>
        <b>{issue.title}</b> <span>{issue.detail}</span>
      </p>
      {issue.fixLabel && (
        <button type="button" className="pill-btn" onClick={applyWatchFix}>
          {issue.fixLabel}
        </button>
      )}
      <button type="button" className="x" aria-label="Not now" onClick={dismissWatch}>
        <Icon name="x" size={18} stroke={2} />
      </button>
    </div>
  )
}
