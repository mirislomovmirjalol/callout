// Entry of the phone page (deck.html). Loaded on its own, so the main app's code and styles are not in it. It shares
// the app's design foundation (ui/): fonts, tokens, page behaviour, the kit and the frame.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/ui/fonts.css'
import '@/ui/tokens.css'
import '@/ui/base.css'
import '@/ui/kit.css'
import '@/ui/frame.css'
import '@/lib/app/device'
import { installKeyboard } from '@/lib/app/keyboard'
import './deck.css'
import { DeckApp } from './DeckApp'

// The phone follows its own system theme, live: the PC's choice is the PC's.
const light = matchMedia('(prefers-color-scheme: light)')
const theme = () => {
  document.documentElement.classList.toggle('light', light.matches)
  document.documentElement.classList.toggle('dark', !light.matches)
}
theme()
light.addEventListener('change', theme)

installKeyboard()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DeckApp />
  </StrictMode>,
)
