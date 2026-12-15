import { settingsStore } from './settings'

const query = window.matchMedia('(prefers-color-scheme: dark)')

function apply() {
  const choice = settingsStore.get().theme
  const dark = choice === 'dark' || (choice === 'system' && query.matches)
  document.documentElement.classList.toggle('dark', dark)
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove())
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = dark ? '#0f0f0e' : '#f4f3f0'
  document.head.appendChild(meta)
}

apply()
settingsStore.subscribe(apply)
query.addEventListener('change', apply)
