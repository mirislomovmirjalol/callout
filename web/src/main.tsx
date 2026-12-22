import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/theme'
import './lib/device'
import { installKeyboard } from './lib/keyboard'
import { startAutoClips } from './lib/clips-auto'
import { startDeckAuto } from './lib/deck-auto'
import { countVisit } from './lib/count'
import { startUpdates } from './lib/updates'
import App from './App.tsx'

installKeyboard()
startAutoClips()
startDeckAuto()
countVisit()
void import('./lib/clips').then((m) => m.listClips()).catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// The service worker and new builds (production only: in dev it would cache modules and confuse hot reload).
startUpdates()
