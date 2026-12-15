import { X } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { setClubCheckDone } from '@/hooks/use-onboarding'

const ClubCheck = lazy(() => import('@/components/ClubCheck').then((m) => ({ default: m.ClubCheck })))

/** Offered once, above the roster: measures the room and sets the gate without leaving the space. */
export function ClubCheckCard() {
  const [running, setRunning] = useState(false)
  return (
    <section aria-label="Club check" className="mb-3 rounded-row border bg-surface px-4 py-2">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[13px] leading-snug">
          <span className="font-semibold">Loud room?</span> <span className="text-muted-foreground">A 10-second check sets your mic gate.</span>
        </p>
        {!running && (
          <Button size="sm" onClick={() => setRunning(true)} className="shrink-0">
            Start the check
          </Button>
        )}
        <button
          type="button"
          onClick={setClubCheckDone}
          aria-label="Dismiss"
          className="-mr-2 grid size-9 shrink-0 cursor-pointer place-items-center rounded-control text-muted-foreground hover:bg-raised hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      {running && (
        <Suspense fallback={null}>
          <ClubCheck className="pt-3 pb-3" onFinish={setClubCheckDone} onSkip={setClubCheckDone} />
        </Suspense>
      )}
    </section>
  )
}
