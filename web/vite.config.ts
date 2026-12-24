import path from 'node:path'
import preact from '@preact/preset-vite'
import { defineConfig } from 'vite'
import { tokensPlugin } from './vite-tokens.ts'
import { precachePlugin } from './vite-precache.ts'

// Which startup file a module belongs in (see codeSplitting below), or null to leave it to the default split.
// A module goes in one page's startup file only when the other page can never load it, not even later through an
// import(), and the same holds for everything it imports (a group takes a module's imports along): otherwise the
// other page would download, and run, that page's whole startup file.
type Info = { importedIds: readonly string[]; dynamicallyImportedIds: readonly string[] } | null
const UI_LIB = /node_modules[\\/](preact|react|react-dom|scheduler)[\\/]/
let place: Map<string, string> | null = null
function startChunk(id: string, ctx: { getModuleInfo(id: string): Info }): string | null {
  if (!place) {
    const entries: Array<[string, number]> = [
      [path.resolve(import.meta.dirname, 'src/main.tsx'), 1],
      [path.resolve(import.meta.dirname, 'src/deck/main.tsx'), 2],
    ]
    const stat = new Map<string, number>()
    const any = new Map<string, number>()
    const walk = (from: string, bit: number, map: Map<string, number>, dynamic: boolean) => {
      const todo = [from]
      while (todo.length) {
        const m = todo.pop()!
        if ((map.get(m) ?? 0) & bit) continue
        map.set(m, (map.get(m) ?? 0) | bit)
        const info = ctx.getModuleInfo(m)
        if (!info) continue
        todo.push(...info.importedIds)
        if (dynamic) todo.push(...info.dynamicallyImportedIds)
      }
    }
    for (const [file, bit] of entries) {
      walk(file, bit, stat, false)
      walk(file, bit, any, true)
    }
    place = new Map()
    for (const [m, bits] of stat) if (bits === 3 || UI_LIB.test(m)) place.set(m, 'start-both')
    for (const [bit, name] of [[1, 'start'], [2, 'start-deck']] as const) {
      const other = 3 - bit
      const ok = new Set([...stat].filter(([m, bits]) => bits === bit && !((any.get(m) ?? 0) & other)).map(([m]) => m))
      // Drop modules that import something that may not come along, until nothing changes.
      for (let changed = true; changed; ) {
        changed = false
        for (const m of ok) {
          const deps = ctx.getModuleInfo(m)?.importedIds ?? []
          if (deps.every((d) => ok.has(d) || place!.get(d) === 'start-both')) continue
          ok.delete(m)
          changed = true
        }
      }
      for (const m of ok) place.set(m, name)
    }
  }
  const at = place.get(id) ?? null
  return at === 'start-both' && UI_LIB.test(id) ? null : at
}

export default defineConfig({
  plugins: [
    // Preact in place of React: the same API (the code still imports 'react'), a tenth of the size.
    preact(),
    // startChunk's map is per build (a watch rebuild sees a new module graph).
    { name: 'start-chunks', buildStart: () => void (place = null) },
    tokensPlugin(),
    // The service worker's list of this build's files (public/sw.js), and the build id in each page.
    precachePlugin(),
    {
      // The phone deck page (/d/<space>/<code>) and the deck tab (/deck-tab) are their own entry, not the main app.
      name: 'deck-route',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url?.startsWith('/d/') || req.url === '/deck-tab') req.url = '/deck.html'
          next()
        })
      },
      // `vite preview` serves the built files the same way, so the deck page can be measured there.
      configurePreviewServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url?.startsWith('/d/') || req.url === '/deck-tab') req.url = '/deck.html'
          next()
        })
      },
    },
    {
      // lib/i18n/index.ts downloads only the language in use, after the app's code. This starts that download at once,
      // beside the app's code, with the same rule i18n.ts uses to pick the language.
      name: 'preload-lang',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(_html, ctx) {
          const files: Record<string, string> = {}
          for (const out of Object.values(ctx.bundle ?? {})) {
            const m = out.type === 'chunk' && out.facadeModuleId?.match(/lib\/i18n\/(ru|uz)\.ts$/)
            if (m) files[m[1]] = '/' + out.fileName
          }
          if (!files.ru && !files.uz) return
          const js =
            `try{var l=localStorage.getItem('callout.lang');if(!l){var n=navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language];` +
            `for(var i=0;i<n.length;i++){var b=(n[i]||'').toLowerCase().split('-')[0];if(b=='uz'||b=='ru'||b=='en'){l=b;break}}}` +
            `var f=${JSON.stringify(files)}[l];if(f){var k=document.createElement('link');k.rel='modulepreload';k.href=f;document.head.appendChild(k)}}catch(e){}`
          return [{ tag: 'script', children: js, injectTo: 'head-prepend' }]
        },
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@shared': path.resolve(import.meta.dirname, '../shared'),
    },
  },
  build: {
    outDir: '../server/dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: { main: path.resolve(import.meta.dirname, 'index.html'), deck: path.resolve(import.meta.dirname, 'deck.html') },
      output: {
        // What a page needs to start comes in a few files rather than dozens of small ones (lib/i18n/index.ts's await
        // would otherwise cut it into ~50): Preact on its own, as it changes least and stays cached across deploys,
        // then the rest of the startup code by page: the app's, the phone page's, and what both start with.
        codeSplitting: {
          groups: [
            // Higher priority captures first. A group also takes its modules' imports, so what is shared goes before
            // what is one page's own.
            { name: 'preact', test: UI_LIB, priority: 4 },
            { name: (id, ctx) => (startChunk(id, ctx) === 'start-both' ? 'start-both' : null), debugName: 'start-both', priority: 3 },
            { name: (id, ctx) => (startChunk(id, ctx) === 'start-deck' ? 'start-deck' : null), debugName: 'start-deck', priority: 2 },
            { name: (id, ctx) => (startChunk(id, ctx) === 'start' ? 'start' : null), debugName: 'start', priority: 1 },
          ],
        },
      },
    },
  },
  server: {
    fs: { allow: ['..'] },
    // Point the dev proxy at your own test server: CALLOUT_WS=ws://127.0.0.1:8101 pnpm dev
    proxy: { '/ws': { target: process.env.CALLOUT_WS ?? 'ws://127.0.0.1:8080', ws: true } },
  },
})
