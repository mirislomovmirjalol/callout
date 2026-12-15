// Entry of the phone page (deck.html). Loaded on its own, so the main app's code and styles are not in it.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './deck.css'
import { DeckApp } from './DeckApp'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DeckApp />
  </StrictMode>,
)
