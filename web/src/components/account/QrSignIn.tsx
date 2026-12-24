import { useEffect, useRef, useState } from 'react'
import { QrDots } from '@/components/tray/QrDots'
import { Btn } from '@/components/tray/ui'
import '@/ui/screens/account.css'
import '@/ui/screens/trays.css'
import { Notice } from '@/components/account/account-ui'
import { api, markKept, signedIn } from '@/lib/account/account'
import { pushNotice } from '@/lib/app/notices'
import { success } from '@/lib/app/haptics'
import { t } from '@/lib/i18n'
import { tray } from '@/components/tray/tray-store'

interface Qr {
  id: string
  pollKey: string
  code: string
  match: number
  codeExpiresAt: number
}
/** How long one code lasts (the server's CODE_TTL_MS). */
const CODE_MS = 5 * 60_000
type Phase = 'loading' | 'ready' | 'denied' | 'error' | 'claiming'

/**
 * A club PC asks for a QR. The phone scans it, the owner picks the same number there, and this page collects its
 * session over its own socket (`/api/qr/ws`), with a slow poll as the fallback. The code lasts about 60 s and is
 * replaced by a fresh one until the whole request runs out.
 */
export function QrSignIn() {
  const [qr, setQr] = useState<Qr | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [left, setLeft] = useState(1)
  const live = useRef({ qr: null as Qr | null, stop: false, ws: null as WebSocket | null, claiming: false })
  const [round, setRound] = useState(0)

  useEffect(() => {
    const st = live.current
    st.stop = false
    st.claiming = false
    let timer = 0
    let pollTimer = 0
    setPhase('loading')

    const claim = async () => {
      const cur = st.qr
      if (!cur || st.claiming || st.stop) return
      st.claiming = true
      setPhase('claiming')
      try {
        await api('/qr/claim', 'POST', { id: cur.id, pollKey: cur.pollKey })
        markKept(false)
        await signedIn()
        success()
        pushNotice('info', t('Signed in.'))
        tray.close()
      } catch {
        st.claiming = false
        setPhase('error')
      }
    }
    const onStatus = (status: string) => {
      if (st.stop) return
      if (status === 'approved') void claim()
      else if (status === 'denied') {
        setPhase('denied')
        stopAll()
      } else if (status === 'gone') {
        setPhase('error')
        stopAll()
      }
    }
    const stopAll = () => {
      window.clearTimeout(timer)
      window.clearInterval(pollTimer)
      st.ws?.close()
      st.ws = null
    }
    const arm = (q: Qr) => {
      window.clearTimeout(timer)
      // The same code for 5 minutes, then "Show a new code".
      timer = window.setTimeout(() => {
        if (st.stop || st.claiming) return
        setPhase('error')
        stopAll()
      }, Math.max(1000, q.codeExpiresAt - Date.now()))
    }
    const start = async () => {
      try {
        const got = await api<Qr>('/qr/start', 'POST', {})
        if (st.stop) return
        // Time the code by this computer's own clock from now: a PC whose clock is off (common at clubs) must not see it run out at once.
        const q = { ...got, codeExpiresAt: Date.now() + CODE_MS - 2000 }
        st.qr = q
        setQr(q)
        setPhase('ready')
        arm(q)
        const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/qr/ws?id=${encodeURIComponent(q.id)}`)
        st.ws = ws
        ws.onmessage = (e) => {
          try {
            onStatus(String(JSON.parse(String(e.data)).status))
          } catch {
            // not ours
          }
        }
        // The socket is the fast way; this is the safety net, one light call every 3 s.
        pollTimer = window.setInterval(async () => {
          if (st.stop || st.claiming || !st.qr) return
          try {
            const r = await api<{ status: string }>('/qr/poll', 'POST', { id: st.qr.id, pollKey: st.qr.pollKey })
            if (r.status !== 'pending' && r.status !== 'expired') onStatus(r.status)
          } catch {
            // ignore one miss
          }
        }, 3000)
      } catch {
        if (!st.stop) setPhase('error')
      }
    }
    void start()
    return () => {
      st.stop = true
      stopAll()
    }
  }, [round])

  // The clock under the code.
  useEffect(() => {
    if (!qr) return
    const tick = () => setLeft(Math.max(0, Math.min(1, (qr.codeExpiresAt - Date.now()) / CODE_MS)))
    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [qr])

  if (phase === 'denied')
    return (
      <div className="ac-status">
        <Notice text={t('The phone said no. Nothing was signed in.')} />
        <Btn label={t('Try again')} onClick={() => setRound((n) => n + 1)} />
      </div>
    )
  if (phase === 'error' && !qr)
    return (
      <div className="ac-status">
        <Notice kind="bad" text={t('Could not get a code. Check the connection.')} />
        <Btn label={t('Try again')} onClick={() => setRound((n) => n + 1)} />
      </div>
    )
  if (phase === 'error')
    return (
      <div className="ac-status">
        <Notice text={t('This code ran out.')} />
        <Btn label={t('Show a new code')} onClick={() => setRound((n) => n + 1)} />
      </div>
    )
  const link = qr ? `${location.origin}/q/${qr.code}` : ''
  return (
    <div className="qrsign" data-phase={phase}>
      {qr ? <QrDots text={link} color="#0B0B0B" label={t('QR code to sign in on this computer')} /> : <div className="tr-qr" data-wait aria-hidden="true" />}
      <p className="ac-cap" role="status" aria-live="polite">
        {phase === 'claiming' ? t('Signing in') : t('Scan with a phone that is signed in')}
      </p>
      <div className="ac-clock" aria-hidden="true">
        <i style={{ transform: `scaleX(${left})`, transition: 'transform 500ms linear' }} />
      </div>
      <p hidden data-code={qr?.code ?? ''} />
    </div>
  )
}
