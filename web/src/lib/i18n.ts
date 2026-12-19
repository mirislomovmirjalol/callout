// The app's languages: English, Russian and Uzbek (Latin). The English text is the key: `t('Replay')` shows the
// translation when there is one and the English otherwise, so an untranslated string is never blank.
// `{name}` in a string is filled from `vars`. Changing the language reloads the page (nothing has to re-render live).
// Only the dictionary in use is downloaded: the await below holds back every module that imports this one (so
// `t()` is right even at module level) until it arrives. index.html preloads it next to the app (vite.config.ts).

export type Lang = 'en' | 'ru' | 'uz'
export const LANGS: Array<{ id: Lang; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'ru', label: 'Русский' },
  { id: 'uz', label: "O'zbekcha" },
]

const KEY = 'callout.lang'

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'en' || saved === 'ru' || saved === 'uz') return saved
  } catch {
    // storage off: follow the browser
  }
  const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []
  for (const l of langs) {
    const base = (l || '').toLowerCase().split('-')[0]
    if (base === 'uz') return 'uz'
    if (base === 'ru') return 'ru'
    if (base === 'en') return 'en'
  }
  return 'en'
}

let current: Lang = detect()
if (typeof document !== 'undefined') document.documentElement.lang = current

let dict: Record<string, string> | null = null
try {
  if (current === 'ru') dict = (await import('./i18n-ru')).RU
  else if (current === 'uz') dict = (await import('./i18n-uz')).UZ
} catch {
  // offline or a stale deploy: English rather than nothing
}

export const lang = (): Lang => current

/** Save the choice and reload, so every screen shows it. */
export function setLang(next: Lang): void {
  if (next === current) return
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // not saved: it lasts until the reload below
  }
  current = next
  location.reload()
}

export function t(en: string, vars?: Record<string, string | number>): string {
  const s = dict?.[en] ?? en
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s
}

/** Numbers and money the way the language writes them. */
export const num = (n: number) => n.toLocaleString(current === 'en' ? 'en-US' : current)
