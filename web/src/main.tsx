import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/theme'
import './lib/device'
import { installKeyboard } from './lib/keyboard'
import { startClipAngles } from './lib/clip-angles'
import { startAutoClips } from './lib/clips-auto'
import { startSquadGame } from './lib/squad-game'
import { startDeckAuto } from './lib/deck-auto'
import { countVisit } from './lib/count'
import App from './App.tsx'

installKeyboard()
startAutoClips()
startClipAngles()
startSquadGame()
startDeckAuto()
countVisit()
void import('./lib/clips').then((m) => m.listClips()).catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Production only: a service worker in dev would cache modules and make hot reload confusing.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}
