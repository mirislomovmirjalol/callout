// One source for colours: ../shared/tokens.json. This plugin turns it into the CSS variables (inlined in
// index.html, so there is no flash), the theme script, the favicon and the web manifest.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { classify, marks } from './src/lib/app/layout-core.ts'
import { splashLinks } from './splash-sizes.ts'

interface Palette {
  background: string
  surface: string
  raised: string
  raisedPressed: string
  border: string
  text: string
  muted: string
  scrim: string
  btn: string
  btnText: string
  ok: string
  warn: string
  bad: string
}

interface Tokens {
  people: string[]
  objects: Record<string, string>
  onPerson: string
  dark: Palette
  light: Palette
  radius: { control: number; row: number; panel: number }
}

/** The names the page uses before and beside the stylesheet (ui/tokens.css holds the rest). */
const NAMES: Record<keyof Palette, string[]> = {
  background: ['background'],
  surface: ['surface'],
  raised: ['raised'],
  raisedPressed: ['raised-p'],
  border: ['border'],
  text: ['text'],
  muted: ['muted'],
  scrim: ['scrim'],
  btn: ['btn'],
  btnText: ['btn-t'],
  ok: ['ok'],
  warn: ['warn'],
  bad: ['bad'],
}

const vars = (palette: Palette) =>
  (Object.keys(NAMES) as Array<keyof Palette>)
    .flatMap((key) => NAMES[key].map((name) => `--${name}:${palette[key]}`))
    .join(';')

/** Dark is the default; the theme script adds `.light` before first paint. */
function tokensCss(t: Tokens): string {
  const people = t.people.map((c, i) => `--person-${i}:${c}`).join(';')
  const radius = Object.entries(t.radius)
    .map(([key, px]) => `--r-${key}:${px}px`)
    .join(';')
  const objects = Object.entries(t.objects)
    .map(([name, c]) => `--c-${name}:${c}`)
    .join(';')
  return `:root{${people};${objects};--on-person:${t.onPerson};${radius};${vars(t.dark)};color-scheme:dark}:root.light{${vars(t.light)};color-scheme:light}`
}

const THEME_SCRIPT = `try{var t=JSON.parse(localStorage.getItem('callout.settings.v2')).theme;var d=document.documentElement;var l=t==='light'||(t==='system'&&matchMedia('(prefers-color-scheme: light)').matches);d.classList.add(l?'light':'dark');if(l)d.classList.remove('dark')}catch(e){document.documentElement.classList.add('dark')}`

/** data-layout, data-short, data-big and data-input before first paint. The same functions lib/app/layout.ts uses. */
const LAYOUT_SCRIPT = `(function(){var classify=${classify.toString()};var marks=${marks.toString()};var d=document.documentElement;var l=classify(innerWidth,innerHeight);var m=marks(l,innerWidth,innerHeight);d.dataset.layout=l;if(m.short)d.setAttribute('data-short','');if(m.big)d.setAttribute('data-big','');d.dataset.input=matchMedia('(hover: hover) and (pointer: fine)').matches?'mouse':'touch'})()`

function favicon(t: Tokens): string {
  const bars = t.people
    .slice(0, 5)
    .map((c, i) => {
      const heights = [6, 13, 19, 11, 4]
      const h = heights[i]
      return `<path d="M${8 + i * 4.5} ${16 - h / 2}v${h}" stroke="${c}"/>`
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="${t.dark.background}"/><g fill="none" stroke-width="3" stroke-linecap="round">${bars}</g></svg>`
}

function manifest(t: Tokens): string {
  return JSON.stringify(
    {
      name: 'Callout',
      short_name: 'Callout',
      description: 'Low-latency voice chat for your squad.',
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      display_override: ['standalone'],
      orientation: 'any',
      lang: 'en',
      categories: ['social', 'utilities'],
      background_color: t.dark.background,
      theme_color: t.dark.background,
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  )
}

export function tokensPlugin(): Plugin {
  const file = path.resolve(import.meta.dirname, '../shared/tokens.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8')) as Tokens
  const generated = (t: Tokens): Record<string, { type: string; body: string }> => ({
    '/favicon.svg': { type: 'image/svg+xml', body: favicon(t) },
    '/manifest.webmanifest': { type: 'application/manifest+json', body: manifest(t) },
  })
  return {
    name: 'callout-tokens',
    transformIndexHtml() {
      const t = read()
      return [
        // The browser bar follows the system until lib/app/theme.ts replaces these with the chosen theme's colour.
        { tag: 'meta', attrs: { name: 'theme-color', content: t.dark.background, media: '(prefers-color-scheme: dark)' }, injectTo: 'head-prepend' },
        { tag: 'meta', attrs: { name: 'theme-color', content: t.light.background, media: '(prefers-color-scheme: light)' }, injectTo: 'head-prepend' },
        // `default` is the system's own bar: black with white text in dark, white with black text in light. (black-translucent would put white text on a white page.)
        { tag: 'meta', attrs: { name: 'apple-mobile-web-app-status-bar-style', content: 'default' }, injectTo: 'head' },
        ...splashLinks().map(({ media, href }) => ({ tag: 'link', attrs: { rel: 'apple-touch-startup-image', media, href }, injectTo: 'head' as const })),
        { tag: 'style', children: tokensCss(t), injectTo: 'head-prepend' },
        { tag: 'script', children: THEME_SCRIPT, injectTo: 'head-prepend' },
        { tag: 'script', children: LAYOUT_SCRIPT, injectTo: 'head-prepend' },
      ]
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const hit = generated(read())[req.url?.split('?')[0] ?? '']
        if (!hit) return next()
        res.setHeader('Content-Type', hit.type)
        res.end(hit.body)
      })
      server.watcher.add(file)
      server.watcher.on('change', (changed) => {
        if (changed === file) server.ws.send({ type: 'full-reload' })
      })
    },
    generateBundle() {
      for (const [url, { body }] of Object.entries(generated(read()))) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: body })
      }
    },
  }
}
