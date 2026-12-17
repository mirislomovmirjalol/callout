import { useEffect, useRef, useState } from 'react'
import { QrDots } from '@/components/tray/QrDots'
import { Btn } from '@/components/tray/ui'
import { Notice } from '@/components/account/account-ui'
import { api, markKept, signedIn } from '@/lib/account'
import { pushNotice } from '@/lib/notices'
import { success } from '@/lib/haptics'
import { tray } from '@/components/tray/tray-store'

interface Qr {
  id: string
  pollKey: string
  code: string
  match: number
  codeExpiresAt: number
}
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
        pushNotice('info', 'Signed in.')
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
      // A fresh code a little before this one dies.
      timer = window.setTimeout(refresh, Math.max(1000, q.codeExpiresAt - Date.now() - 3000))
    }
    const refresh = async () => {
      const cur = st.qr
      if (!cur || st.stop || st.claiming) return
      try {
        const r = await api<{ code: string; match: number; codeExpiresAt: number }>('/qr/refresh', 'POST', { id: cur.id, pollKey: cur.pollKey })
        const next = { ...cur, code: r.code, match: r.match, codeExpiresAt: r.codeExpiresAt }
        st.qr = next
        setQr(next)
        arm(next)
      } catch {
        // Out of refreshes or gone: start over.
        if (!st.stop) setPhase('error')
        stopAll()
      }
    }
    const start = async () => {
      try {
        const q = await api<Qr>('/qr/start', 'POST', {})
        if (st.stop) return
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
    const tick = () => setLeft(Math.max(0, Math.min(1, (qr.codeExpiresAt - Date.now()) / 60_000)))
    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [qr])

  if (phase === 'denied')
    return (
      <div>
        <Notice text="The phone said no. Nothing was signed in." />
        <Btn label="Try again" onClick={() => setRound((n) => n + 1)} />
      </div>
    )
  if (phase === 'error' && !qr)
    return (
      <div>
        <Notice kind="bad" text="Could not get a code. Check the connection." />
        <Btn label="Try again" onClick={() => setRound((n) => n + 1)} />
      </div>
    )
  if (phase === 'error')
    return (
      <div>
        <Notice text="This code ran out." />
        <Btn label="Get a new code" onClick={() => setRound((n) => n + 1)} />
      </div>
    )
  const link = qr ? `${location.origin}/q/${qr.code}` : ''
  return (
    <div className="qrsign" data-phase={phase}>
      {qr ? <QrDots text={link} color="#0B0B0B" label="QR code to sign in on this computer" /> : <div className="qr" style={{ aspectRatio: '1', padding: 0 }} aria-hidden="true" />}
      <div className="matchnum" role="status" aria-live="polite">
        <b className="num" data-testid="match">{qr?.match ?? ''}</b>
        <span>{phase === 'claiming' ? 'Signing in' : 'Scan with your phone, then pick this number'}</span>
      </div>
      <div className="clock" aria-hidden="true">
        <i style={{ transform: `scaleX(${left})`, transition: 'transform 500ms linear' }} />
      </div>
      <p hidden data-code={qr?.code ?? ''} />
    </div>
  )
}
