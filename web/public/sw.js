// Callout service worker.
//  - Navigations: always the network, never a cached index.html. Offline shows a small static page.
//  - /assets/*: content-hashed by the build, so cache-first is safe and keeps reloads instant.
//  - Everything else (worklets, /ws, /download, API, non-GET) goes straight to the network untouched.
const ASSETS = 'callout-assets-v1'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k !== ASSETS).map((k) => caches.delete(k)))
      await self.clients.claim()
    })(),
  )
})

const OFFLINE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Callout</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f4f3f0;color:#141414;font:16px/1.5 system-ui,sans-serif}
@media(prefers-color-scheme:dark){body{background:#0f0f0e;color:#f4f3f0}}main{padding:24px;max-width:22rem}h1{margin:0 0 8px;font-size:2.25rem;letter-spacing:-.035em}p{margin:0;opacity:.65}</style>
<main><h1>callout</h1><p>You are offline. Voice needs a connection, so reconnect and reload.</p></main>`

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(
        () => new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
      ),
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSETS)
        const hit = await cache.match(request)
        if (hit) return hit
        const response = await fetch(request)
        if (response.ok && response.type === 'basic') cache.put(request, response.clone()).catch(() => undefined)
        return response
      })(),
    )
  }
})
