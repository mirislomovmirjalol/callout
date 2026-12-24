// Callout service worker.
//
// KILL SWITCH: if phones ever get stuck on a bad version, build with CALLOUT_SW=kill and deploy as usual, e.g.
//   cd web && CALLOUT_SW=kill pnpm exec vite build --outDir ../cloud/dist --emptyOutDir   (then wrangler deploy)
// That ships web/sw-kill.js as /sw.js. Browsers fetch /sw.js uncached on every launch, so each device takes it the next
// time it opens Callout: it deletes every cache, unregisters itself and reloads the pages that are not in a call (a page
// in a call reloads itself after the call). Leave it out there a week or two, then deploy a normal build again.
// Step by step, and how to check it worked: docs/service-worker.md.
//
// How it works
//  - Every build has its own cache, callout-build-<id>, filled at install with everything that build needs: the two
//    pages (/ and /deck-tab), every hashed file in /assets/, and the audio worklets (fixed names that must match the app
//    code, so each build keeps its own copy). Files that did not change are copied from the older cache, not downloaded.
//    web/vite-precache.ts writes the list below at build time.
//  - Pages open from that cache at once, with no network wait. Navigation preload still asks the network in parallel;
//    that answer is only read in the background, to notice a new deploy sooner (or used when nothing is cached).
//  - A new build installs in the background and then waits. It never takes over by itself: the page decides when
//    (web/src/lib/app/updates.ts), never during a call. A fresh launch gets the newest installed build.
//  - The previous build's cache stays, so a tab still running it (say, in a call) keeps finding its files after the
//    server dropped them. Worklets go to each page from its own build's cache.
//  - /fonts, /icons, /radar: fixed names, stale-while-revalidate. /api, /ws, /download and other files: network only.

// Filled in at build time. An unbuilt copy (vite dev) has no build and precaches nothing.
const MANIFEST = /* precache */ { build: 'dev', shells: {}, files: [] } /* /precache */

const BUILD = MANIFEST.build
const STATIC = 'callout-static'
const META = 'callout-meta'
/** The one cache of the service worker before builds had their own. */
const LEGACY = 'callout-assets-v2'
const cacheOf = (build) => `callout-build-${build}`
const STATIC_PATH = /^\/(fonts|icons|radar)\//
const NETWORK_PATH = /^\/(api|download|ws|healthz)(\/|$)/

// ---- small stores in the META cache (they outlive this worker's memory) --------------------------------------------

const metaKey = (key) => new Request(`/__meta/${key}`)

async function metaGet(key) {
  try {
    const hit = await caches.match(metaKey(key), { cacheName: META })
    return hit ? await hit.text() : null
  } catch {
    return null
  }
}

async function metaPut(key, value) {
  const cache = await caches.open(META)
  await cache.put(metaKey(key), new Response(value))
}

/** Which build each open page runs, so its worklets come from the same build. */
const clientBuilds = new Map()

function rememberClient(id, build) {
  if (!id || !build) return Promise.resolve()
  clientBuilds.set(id, build)
  return metaPut(`client/${id}`, build).catch(() => undefined)
}

async function buildOfClient(id) {
  if (!id) return null
  return clientBuilds.get(id) ?? (await metaGet(`client/${id}`))
}

// ---- calls going on (lib/app/updates.ts tells each worker of the registration) ----------------------------------------

/** Pages in a call. Install downloads wait for them, so they never compete with a voice on slow club Wi-Fi. */
const busyPages = new Set()

async function callGoingOn() {
  for (const id of busyPages) if (!(await self.clients.get(id))) busyPages.delete(id)
  return busyPages.size > 0
}

/** Waits until no page is in a call. After four minutes the install gives up (browsers stop one that runs much
 *  longer); the next check starts it again. Files copied from an older cache never wait: they use no network. */
async function quiet() {
  const giveUp = Date.now() + 4 * 60_000
  while (await callGoingOn()) {
    if (Date.now() > giveUp) throw new Error('precache: a call is going on')
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
}

// ---- install: fill this build's cache ------------------------------------------------------------------------------

const isHtml = (response, url) => (response.headers.get('Content-Type') || '').startsWith('text/html') && !url.endsWith('.html')

async function digest16(response) {
  const bytes = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
}

/** A redirected response cannot answer a navigation, so keep a plain copy. */
async function plain(response) {
  if (!response.redirected) return response
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
}

async function inPool(items, size, work) {
  let next = 0
  const run = async () => {
    while (next < items.length) await work(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run))
}

async function keepFile(cache, { url, sha }) {
  if (await cache.match(url)) return
  if (!sha) {
    // A hashed name: any cached copy has the same bytes.
    const old = await caches.match(url)
    if (old && !isHtml(old, url)) return cache.put(url, old)
  }
  // Two at a time, at low priority, and never during a call: this runs in the background.
  await quiet()
  const response = await fetch(url, { cache: sha ? 'no-cache' : 'default', priority: 'low' })
  if (!response.ok || isHtml(response, url)) throw new Error(`precache ${url}: HTTP ${response.status}`)
  if (sha && (await digest16(response.clone())) !== sha) throw new Error(`precache ${url}: another build's copy`)
  await cache.put(url, response)
}

async function precache() {
  if (BUILD === 'dev') return
  await metaPut('installing', BUILD)
  const cache = await caches.open(cacheOf(BUILD))
  for (const [url, refs] of Object.entries(MANIFEST.shells)) {
    await quiet()
    const response = await fetch(url, { cache: 'no-cache' })
    if (!response.ok) throw new Error(`precache ${url}: HTTP ${response.status}`)
    // During a deploy one edge may still answer with the old page. Never keep another build's page.
    const html = await response.clone().text()
    if (!refs.every((ref) => html.includes(ref))) throw new Error(`precache ${url}: another build's page`)
    await cache.put(url, await plain(response))
  }
  await inPool(MANIFEST.files, 2, (file) => keepFile(cache, file))
  // Complete: a launch may now open this build, even before it takes over.
  await metaPut('installed', BUILD)
}

// No skipWaiting here: the page says when (lib/app/updates.ts).
self.addEventListener('install', (event) => event.waitUntil(precache()))

// ---- activate: take over, keep one build back --------------------------------------------------------------------

async function tidy() {
  const previous = await metaGet('active')
  const keep = new Set([cacheOf(BUILD), STATIC, META])
  if (previous && previous !== BUILD) keep.add(cacheOf(previous))
  if (!previous) keep.add(LEGACY)
  // A newer build that is installing or waiting keeps its cache.
  for (const key of ['installing', 'installed']) {
    const build = await metaGet(key)
    if (build) keep.add(cacheOf(build))
  }
  // And so does any build an open tab still runs.
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const live = new Set(open.map((c) => c.id))
  for (const id of live) {
    const build = await buildOfClient(id)
    if (build) keep.add(cacheOf(build))
  }
  await metaPut('active', BUILD)
  for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key)
  const meta = await caches.open(META)
  for (const request of await meta.keys()) {
    const id = new URL(request.url).pathname.split('/__meta/client/')[1]
    if (id && !live.has(id)) await meta.delete(request)
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Navigation preload: the network request for a page starts while this worker boots, instead of after.
      await self.registration.navigationPreload?.enable().catch(() => undefined)
      await tidy().catch(() => undefined)
      await self.clients.claim()
    })(),
  )
})

// ---- messages from pages -----------------------------------------------------------------------------------------

self.addEventListener('message', (event) => {
  const data = event.data || {}
  // A page of this very build: it runs our code already, nothing to reload.
  if (data.t === 'adopt' && data.build === BUILD) self.skipWaiting()
  // A page at a safe moment (hidden, no call): take over, it reloads itself.
  else if (data.t === 'skip') self.skipWaiting()
  else if (data.t === 'build') event.ports[0]?.postMessage({ build: BUILD })
  else if (data.t === 'hello' && typeof data.build === 'string' && event.source?.id) event.waitUntil(rememberClient(event.source.id, data.build))
  // A page joined or left a call.
  else if (data.t === 'busy' && event.source?.id) {
    if (data.busy) busyPages.add(event.source.id)
    else busyPages.delete(event.source.id)
  }
})

// ---- fetch -------------------------------------------------------------------------------------------------------

// System colours on purpose: this page is static, so it cannot read the app's tokens.
const OFFLINE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Callout</title>
<style>:root{color-scheme:dark light}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:Canvas;color:CanvasText;font:16px/1.5 system-ui,sans-serif}
main{padding:24px;max-width:22rem}h1{margin:0 0 8px;font-size:2.25rem}p{margin:0;opacity:.65}</style>
<main><h1>Callout</h1><p>You are offline. Voice needs a connection, so reconnect and reload.</p></main>`

const offline = () => new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })

/** Which cached page answers a navigation: the phone deck's, the app's, or none (go to the network). */
function shellFor(pathname) {
  if (pathname.startsWith('/d/') || pathname === '/deck-tab') return '/deck-tab'
  if (NETWORK_PATH.test(pathname)) return null
  // A file (og.png, manifest.webmanifest...) opened directly.
  if (pathname.slice(pathname.lastIndexOf('/') + 1).includes('.')) return null
  return '/'
}

/** The newest complete build's page: one installed and waiting to take over, else ours. */
async function cachedShell(event, shell) {
  const builds = []
  if (self.registration.waiting) {
    const installed = await metaGet('installed')
    if (installed && installed !== BUILD) builds.push(installed)
  }
  builds.push(BUILD)
  for (const build of builds) {
    const response = await caches.match(shell, { cacheName: cacheOf(build) })
    if (!response) continue
    event.waitUntil(rememberClient(event.resultingClientId, build))
    return { response, build }
  }
  return null
}

/** Reads the network's copy of the page in the background; a page of another build means a deploy: look for it now. */
async function checkDeploy(preload, served) {
  try {
    const response = await preload
    if (!response || !response.ok) return
    const build = (await response.text()).match(/<meta name="callout-build" content="([\w-]+)"/)?.[1]
    if (build && build !== served && build !== (await metaGet('installed'))) await self.registration.update()
  } catch {
    // offline: nothing to learn
  }
}

async function page(event, url) {
  const shell = shellFor(url.pathname)
  if (shell) {
    try {
      const hit = await cachedShell(event, shell)
      if (hit) {
        event.waitUntil(checkDeploy(event.preloadResponse, hit.build))
        return hit.response
      }
    } catch {
      // Trouble with the cache: the network below.
    }
  }
  try {
    // Never fetch a navigation twice: the preload is this very request, already on its way.
    return (await event.preloadResponse) || (await fetch(event.request))
  } catch {
    return offline()
  }
}

/** Hashed files: from any build's cache (an older tab may still ask for its own), else the network. */
async function asset(event, request) {
  const hit = await caches.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok && response.type === 'basic' && !isHtml(response, request.url)) {
    const copy = response.clone()
    event.waitUntil(caches.open(cacheOf(BUILD)).then((cache) => cache.put(request, copy)).catch(() => undefined))
  }
  return response
}

/** Worklets: the copy of the build the asking page runs. */
async function worklet(event, request) {
  const builds = [await buildOfClient(event.clientId), BUILD].filter(Boolean)
  for (const build of builds) {
    const hit = await caches.match(request, { cacheName: cacheOf(build) })
    if (hit) return hit
  }
  return fetch(request)
}

/** Fixed names that may change: instant from the cache, refreshed in the background. */
async function fresh(event, request) {
  const cache = await caches.open(STATIC)
  const hit = await cache.match(request)
  const update = fetch(request).then(async (response) => {
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone()).catch(() => undefined)
    return response
  })
  if (!hit) return update
  event.waitUntil(update.catch(() => undefined))
  return hit
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.mode === 'navigate') event.respondWith(page(event, url))
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(event, request))
  else if (url.pathname.startsWith('/worklets/')) event.respondWith(worklet(event, request).catch(() => fetch(request)))
  else if (STATIC_PATH.test(url.pathname)) event.respondWith(fresh(event, request))
})
