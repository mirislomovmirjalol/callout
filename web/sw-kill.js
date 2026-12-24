// callout-sw: kill-switch
//
// The emergency service worker. Shipped as /sw.js (build with CALLOUT_SW=kill, see docs/service-worker.md) when a bad
// build is stuck in phones' caches. Browsers fetch /sw.js uncached on every launch, so each device takes this the next
// time it opens Callout, whatever its cached page does. It:
//  1. takes over at once (skipWaiting), with no fetch handler: from now on everything comes from the network;
//  2. deletes every cache this site has;
//  3. unregisters itself, so the next page load is a plain network load;
//  4. reloads each open page, unless that page answers that it is in a call (it then reloads itself after the call).
//     A page that does not answer within 3 s (a broken one) is reloaded.
// It reloads pages only if it found caches to delete. While it stays deployed, a fresh page registers it again, finds
// nothing to delete and just unregisters, so pages never reload in a loop.

self.addEventListener('install', () => self.skipWaiting())

/** Asks a page whether it may be reloaded now (lib/app/updates.ts answers); no answer in 3 s counts as yes. */
function mayReload(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve(true), 3000)
    channel.port1.onmessage = (event) => {
      clearTimeout(timer)
      resolve(event.data?.ok !== false)
    }
    try {
      client.postMessage({ t: 'reload?' }, [channel.port2])
    } catch {
      clearTimeout(timer)
      resolve(true)
    }
  })
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.map((key) => caches.delete(key)))
      await self.registration.unregister()
      if (keys.length === 0) return
      const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      await Promise.all(
        pages.map(async (client) => {
          if (await mayReload(client)) await client.navigate(client.url).catch(() => undefined)
        }),
      )
    })(),
  )
})
