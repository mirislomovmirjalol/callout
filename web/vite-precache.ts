// The service worker's list of what each build needs (public/sw.js). At build time this:
//  - lists every hashed file in /assets/, the two pages, and the audio worklets (public/worklets: fixed names that the
//    app code loads by name, so each build keeps its own copy, checked byte for byte at install);
//  - names the build after all of that (`build`), so any change to a page, a file or a worklet makes a new build;
//  - writes that id into both pages (<meta name="callout-build">, read by lib/updates.ts) and the list into sw.js.
// sw.js changes with every build, and that is how browsers learn there is a new one.
//
// CALLOUT_SW=kill ships web/sw-kill.js as /sw.js instead (the kill switch, see docs/service-worker.md).
// CALLOUT_BUILD_TAG=<word> gives every script a new name with the same code, a second "deploy" for e2e/shell.mjs.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

/** Each built page, by the URL the worker fetches it from and keeps it under. Both servers answer these without a redirect. */
export const SHELLS: Record<string, string> = { 'index.html': '/', 'deck.html': '/deck-tab' }
/** Folders of public/ whose files must always match the app code. */
export const PUBLIC_DIRS = ['worklets']
export const KILL_SWITCH = path.resolve(import.meta.dirname, 'sw-kill.js')

export interface PrecacheFile {
  url: string
  /** Fixed-name files only: the first 16 hex of their SHA-256, checked at install so a page never gets another build's copy. */
  sha?: string
}

export interface Manifest {
  build: string
  /** Page URL -> the /assets/ files it names: a page fetched at install must name them all, or it is another build's. */
  shells: Record<string, string[]>
  files: PrecacheFile[]
}

export const sha16 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex').slice(0, 16)

/** The /assets/ files a page names (scripts, styles, preloads, and the language files in its inline script), once each. */
export function assetRefs(html: string): string[] {
  return [...new Set(html.match(/\/assets\/[\w.-]+/g) ?? [])]
}

/** A short id for a build, from what it is made of (order does not matter). */
export function buildId(parts: readonly string[]): string {
  return sha16([...parts].sort().join('\n')).slice(0, 12)
}

/** The page with the build's id in it. */
export function injectBuild(html: string, build: string): string {
  const tag = `<meta name="callout-build" content="${build}" />`
  if (!html.includes('</head>')) throw new Error('vite-precache: a page has no </head>')
  return html.replace('</head>', () => `  ${tag}\n  </head>`)
}

const MARK = /\/\* precache \*\/[\s\S]*?\/\* \/precache \*\//

/** sw.js with the build's list in place of the placeholder. The kill switch has no list and is left as it is. */
export function fillWorker(source: string, manifest: Manifest): string {
  if (!MARK.test(source)) {
    if (source.includes('callout-sw: kill-switch')) return source
    throw new Error('vite-precache: public/sw.js lost its /* precache */ ... /* /precache */ placeholder')
  }
  // A function, so a `$` in the list is never read as a replacement pattern.
  return source.replace(MARK, () => `/* precache */ ${JSON.stringify(manifest)} /* /precache */`)
}

export function precachePlugin(): Plugin {
  let publicDir = ''
  let outDir = ''
  let manifest: Manifest | null = null
  const tag = () => process.env.CALLOUT_BUILD_TAG?.trim() || ''
  return {
    name: 'callout-precache',
    apply: 'build',
    // After vite:build-html, so the pages in the bundle are final.
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir
      outDir = path.resolve(config.root, config.build.outDir)
    },
    augmentChunkHash() {
      return tag() || undefined
    },
    generateBundle(_options, bundle) {
      const parts: string[] = []
      const files: PrecacheFile[] = []
      for (const out of Object.values(bundle)) {
        if (!out.fileName.startsWith('assets/')) continue
        files.push({ url: `/${out.fileName}` })
        parts.push(out.fileName)
      }
      const shells: Record<string, string> = {}
      const refs: Record<string, string[]> = {}
      for (const [file, url] of Object.entries(SHELLS)) {
        const out = bundle[file]
        if (!out || out.type !== 'asset') continue
        const html = typeof out.source === 'string' ? out.source : new TextDecoder().decode(out.source)
        shells[file] = html
        refs[url] = assetRefs(html)
        parts.push(`${file}:${sha16(html)}`)
      }
      for (const dir of PUBLIC_DIRS) {
        const root = path.join(publicDir, dir)
        if (!existsSync(root)) continue
        for (const name of readdirSync(root).sort()) {
          const full = path.join(root, name)
          if (name.startsWith('.') || !statSync(full).isFile()) continue
          const sha = sha16(readFileSync(full))
          files.push({ url: `/${dir}/${name}`, sha })
          parts.push(`${dir}/${name}:${sha}`)
        }
      }
      if (tag()) parts.push(`tag:${tag()}`)
      const build = buildId(parts)
      for (const [file, html] of Object.entries(shells)) {
        const out = bundle[file]
        if (out?.type === 'asset') out.source = injectBuild(html, build)
      }
      manifest = { build, shells: refs, files }
    },
    // public/ is copied into the output before the bundle is written, so sw.js is there to fill in by now.
    writeBundle(options) {
      const target = path.join(options.dir ?? outDir, 'sw.js')
      if (process.env.CALLOUT_SW === 'kill') {
        writeFileSync(target, readFileSync(KILL_SWITCH))
        this.warn('sw.js is the kill switch (CALLOUT_SW=kill): it clears every cache and unregisters itself')
        return
      }
      if (!manifest || !existsSync(target)) return
      writeFileSync(target, fillWorker(readFileSync(target, 'utf8'), manifest))
    },
  }
}
