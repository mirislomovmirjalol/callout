import { settingsStore } from './settings'

const query = window.matchMedia('(prefers-color-scheme: light)')

function apply() {
  const choice = settingsStore.get().theme
  const light = choice === 'light' || (choice === 'system' && query.matches)
  const root = document.documentElement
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
