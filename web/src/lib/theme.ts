import { settingsStore } from './settings'

const query = window.matchMedia('(prefers-color-scheme: light)')

let timer = 0
let first = true
let wasLight = false

function apply() {
  const choice = settingsStore.get().theme
  const light = choice === 'light' || (choice === 'system' && query.matches)
  const root = document.documentElement
  // A soft crossfade when the theme changes, not on first paint.
  if (!first && light !== wasLight && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.body.classList.add('tt')
    window.clearTimeout(timer)
    timer = window.setTimeout(() => document.body.classList.remove('tt'), 450)
  }
  first = false
  wasLight = light
  root.classList.toggle('light', light)
  root.classList.toggle('dark', !light)
  // The browser bar takes the page colour, read from the same variables the page uses.
  const background = getComputedStyle(root).getPropertyValue('--background').trim()
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove())
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = background
  document.head.appendChild(meta)
}

apply()
settingsStore.subscribe(apply)
query.addEventListener('change', apply)
