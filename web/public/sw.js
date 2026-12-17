// Callout service worker.
//  - Navigations: always the network, never a cached index.html. Offline shows a small static page.
//  - /assets/*: content-hashed by the build, so cache-first is safe and keeps reloads instant.
//  - /fonts/*, /icons/*, /radar/* (not the audio worklets: they must always match the app code): fixed names, so stale-while-revalidate (instant from cache, refreshed in the background).
//  - Everything else (/ws, /download, API, non-GET) goes straight to the network untouched.
const ASSETS = 'callout-assets-v2'
const STATIC = /^\/(fonts|icons|radar)\//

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

// System colours on purpose: this page is static, so it cannot read the app's tokens.
const OFFLINE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Callout</title>
<style>:root{color-scheme:dark light}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:Canvas;color:CanvasText;font:16px/1.5 system-ui,sans-serif}
main{padding:24px;max-width:22rem}h1{margin:0 0 8px;font-size:2.25rem}p{margin:0;opacity:.65}</style>
<main><h1>Callout</h1><p>You are offline. Voice needs a connection, so reconnect and reload.</p></main>`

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

  if (STATIC.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSETS)
        const hit = await cache.match(request)
        const fresh = fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') cache.put(request, response.clone()).catch(() => undefined)
          return response
        })
        if (hit) {
          fresh.catch(() => undefined)
          return hit
        }
        return fresh
      })(),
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
