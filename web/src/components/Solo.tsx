// The button that starts solo mode (lib/solo.ts). Light on purpose: the first page loads it. The card with the
// steps (SoloCard.tsx) needs the call code and loads only once solo is on.
import { lazy, Suspense } from 'react'
import { tray } from '@/components/tray/tray-store'
import { Btn } from '@/components/tray/ui'
import { canRecord } from '@/lib/clip-actions'
import { t } from '@/lib/i18n'
import { startSolo } from '@/lib/solo'
import { cn } from '@/lib/utils'

export const openPhone = () => tray.open('phone')

/** The button that starts it all. On a phone (nothing to record) it says where to go instead. */
export function TryButton({ className }: { className?: string }) {
  if (!canRecord()) return <p className={cn('note', className)}>{t('Open this page on your PC to start. Then scan the code with this phone.')}</p>
  return <Btn className={className} label={t('Try it now')} onClick={() => startSolo(openPhone)} />
}

const Card = lazy(() => import('./SoloCard'))

/** The solo steps and Stop, while solo is on. */
export function SoloCard() {
  return (
    <Suspense fallback={null}>
      <Card />
    </Suspense>
  )
}
