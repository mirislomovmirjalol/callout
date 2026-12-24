import '@/ui/screens/home.css'
import { useEffect, useState, type CSSProperties } from 'react'
import { Icon } from '@/components/Icon'
import { Btn } from '@/components/tray/ui'
import { t } from '@/lib/i18n'
import { lookupName } from '@/lib/room/names'
import { navigate } from '@/lib/app/router'

/**
 * `/billz`, the short link of a room's word name. It looks the name up and replaces itself with `/r/<id>`, so the
 * back button, saved rooms and the recent list all keep the room's permanent link. A name nobody has says so.
 */
export default function NamePage({ name }: { name: string }) {
  const [answer, setAnswer] = useState<'looking' | 'none' | 'error'>('looking')
  useEffect(() => {
    let live = true
    setAnswer('looking')
    void lookupName(name).then((r) => {
      if (!live) return
      if (r === 'none' || r === 'error') return setAnswer(r)
      navigate(`/r/${r}`, true)
    })
    return () => {
      live = false
    }
  }, [name])
  if (answer === 'looking') return <main className="view hm-page hm-link pg-link" aria-label="Callout" aria-busy="true" />
  return (
    <main className="view hm-page hm-link pg-link" aria-label="Callout">
      <div className="hm-wrap hm-narrow">
        <div className="hm-top ui-topbar ui-drag" />
        <div className="hm-body">
          <div className="hm-lcard lcard hm-r" style={{ '--i': 0 } as CSSProperties}>
            <div className="hm-lstack sc" data-center>
              <div className="hm-done done" data-tone="no">
                <Icon name="x" size={32} stroke={2.25} />
              </div>
              <h1 className="hm-lh">{answer === 'none' ? t('No room with that name') : t('Could not reach the server. Try again.')}</h1>
              <p className="hm-lead">{answer === 'none' ? t('A name works for 24 hours after the room is used.') : ''}</p>
              <Btn label={t('Home')} onClick={() => navigate('/')} />
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
