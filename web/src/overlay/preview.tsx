// Dev-only harness: renders the HUD in a fixed-size box inside a normal page, fed by fake session state.
// Open /src/overlay/preview.html?n=4&speaking=1,2&w=240&h=240
// Params: n (people), speaking (indices, 1-based), muted, deaf,
// w, h, tip (1 = show first-run tip), socket (open|reconnecting|closed), animate (1 = fake audio levels).
import { Profiler, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { sessionStore, levelStore, type PeerView } from '@/lib/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Hud } from './Hud'
import { overlayPrefs, resetTip, updateOverlayPrefs, type OverlayDensity } from './prefs'
import { OverlayButton } from './OverlayButton'

const q = new URLSearchParams(location.search)
const n = Number(q.get('n') ?? 4)
const speaking = new Set((q.get('speaking') ?? '').split(',').filter(Boolean).map(Number))
const w = Number(q.get('w') ?? 320)
const h = Number(q.get('h') ?? 190)

const NAMES = ['Mara', 'Timur', 'kr1ptonite', 'Ø', 'Sasha Volkov', 'bomb_plant', 'Li', 'A very long nickname here']
const ROUTES = ['lan', 'direct', 'direct', 'relay', 'direct', 'lan', 'direct', 'relay'] as const
const DELAYS = [34, 78, 66, 168, 92, 41, 120, 205]

const theme = q.get('theme') ?? 'stealth'
if (q.get('tip') === '1') resetTip()
else localStorage.setItem('callout.overlay.tip.v1', '1')
if (theme === 'dark') document.documentElement.classList.add('dark')
updateOverlayPrefs({ theme: theme === 'stealth' ? 'stealth' : 'app', density: (q.get('mode') ?? 'auto') as OverlayDensity })
;(window as unknown as { overlayPrefs: typeof overlayPrefs }).overlayPrefs = overlayPrefs

const peers = Array.from({ length: Math.max(0, n - 1) }, (_, i) => ({
  id: `p${i + 1}`,
  name: NAMES[i % NAMES.length],
  muted: q.get('peermuted') === String(i + 1),
  deafened: false,
  ptt: false,
  away: false,
  speaking: speaking.has(i + 1),
  level: speaking.has(i + 1) ? 0.6 : 0,
  connectionState: 'connected',
  type: ROUTES[i % ROUTES.length],
  delayMs: i === 6 ? null : DELAYS[i % DELAYS.length],
})) as unknown as PeerView[]

sessionStore.patch({
  phase: 'room',
  space: 'demo',
  channel: 'lobby',
  channels: [
    { id: 'lobby', name: 'Team A', members: [] },
    { id: 'b', name: 'Team B', members: [] },
  ],
  selfId: 'me',
  name: 'you',
  muted: q.has('muted'),
  deafened: q.has('deaf'),
  socket: (q.get('socket') ?? 'open') as 'open',
  localSpeaking: speaking.has(0),
  transmitting: speaking.has(0) || q.has('tx'),
  peers,
})
levelStore.patch({ level: -28, open: true })

if (q.has('animate')) {
  setInterval(() => {
    sessionStore.patch({
      peers: sessionStore.get().peers.map((p) => (p.speaking ? { ...p, level: Math.round(Math.random() * 10) / 10 } : p)),
    })
    levelStore.patch({ level: -50 + Math.random() * 35 })
  }, 100)
}

let renders = 0
;(window as unknown as { __hudRenders: () => number; sessionStore: typeof sessionStore }).__hudRenders = () => renders
;(window as unknown as { sessionStore: typeof sessionStore }).sessionStore = sessionStore

document.body.style.background = 'linear-gradient(135deg,#2c3a2c,#3d4a52)'
createRoot(document.getElementById('stage')!).render(
  <StrictMode>
    <Profiler id="hud" onRender={() => void renders++}>
      {q.has('pip') && (
        <TooltipProvider>
          <div id="pipbtn" style={{ width: 120, margin: 24 }}>
            <OverlayButton showLabel />
          </div>
        </TooltipProvider>
      )}
      <div id="box" style={{ width: w, height: h, margin: 24, borderRadius: 12, overflow: 'hidden', boxShadow: '0 8px 30px rgb(0 0 0 / .5)' }}>
        <Hud />
      </div>
    </Profiler>
  </StrictMode>,
)
