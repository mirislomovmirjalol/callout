import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '@/lib/app/theme'
import '@/lib/app/device'
import { installKeyboard } from '@/lib/app/keyboard'
import { startAutoClips } from '@/lib/clips/clips-auto'
import { startDeckAuto } from '@/lib/phone/deck-auto'
import { countVisit } from '@/lib/app/count'
import { startUpdates } from '@/lib/app/updates'
import App from './App.tsx'

installKeyboard()
startAutoClips()
startDeckAuto()
countVisit()
void import('@/lib/clips/clips').then((m) => m.listClips()).catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// The service worker and new builds (production only: in dev it would cache modules and confuse hot reload).
startUpdates()
