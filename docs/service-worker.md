# The service worker: updates and the kill switch

The service worker (`web/public/sw.js`) makes Callout open at once, even on slow club Wi-Fi or with no network, and
moves players to a new build without a prompt and without ever touching a call.

## What a player gets

- **Opening Callout.** The page comes from the device's cache at once. At the same time the browser asks the network
  for the page (navigation preload). That answer is only read in the background, to notice a new deploy sooner. When
  nothing is cached yet (the first visit), the same request is used as the page, so a page is never fetched twice.
- **Offline.** A second visit opens offline. Voice still needs a network, of course.

## How a new build reaches a player, step by step

1. **You deploy.** `/sw.js` changes with every build: `web/vite-precache.ts` writes the build's id and its file list
   into it.
2. **The browser notices.** Browsers fetch `/sw.js` themselves, not through the old worker, each time a page opens.
   An open page also asks when it comes back into view (at most every 30 minutes, and never during a call), and the
   worker asks at once when the page it gets from the network names another build.
3. **The new build downloads in the background.** Only what is new: hashed files that did not change are copied from
   the older cache. Two files at a time, at low priority, and paused while any tab is in a call. Each page and audio
   worklet is checked to really be from the new build (during a deploy, one server may still answer with the old one;
   then the install fails and is tried again later).
4. **It waits.** Nothing is shown. Nothing reloads.
5. **It takes over at a safe moment:**
   - **Next launch** (the common case on iPhone): the page opens straight from the new build's cache and the new build
     takes over at once. The page is already the new build, so nothing reloads.
   - **A page that stays open** (a Home Screen app that only ever resumes, a club PC tab): when the page is out of sight
     (another app or tab in front) and not in a call or recording, the new build takes over and the page reloads while
     hidden. At most once in 10 minutes, so it can never loop.
   - **A page in a call** keeps its own build to the end of the call. The worker keeps that build's files, even after
     the server no longer has them. After the call the page moves to the new build the next time it is out of sight,
     or at the next launch.
6. **Old caches are deleted** when a build takes over. Kept: the new build, the one before it, and any build that an
   open tab still runs. So there are one or two builds in the cache, rarely three.

Page side: `web/src/lib/app/updates.ts` (rules in `update-core.ts`). Worker side: `web/public/sw.js`.

## The kill switch

Use it if a bad build is ever stuck on players' devices and a normal deploy does not fix it. (A normal deploy should
reach everyone as above; this is the last resort.)

1. **Build with the kill switch in place of the worker, and deploy as usual:**

   ```sh
   cd web && CALLOUT_SW=kill pnpm exec vite build --outDir ../cloud/dist --emptyOutDir
   cd ../cloud && npx -y wrangler@4 deploy
   ```

   The build prints a warning saying `sw.js is the kill switch`. For the Go server, build into its `-dist` folder the
   same way. Without a build at hand: copy `web/sw-kill.js` over `sw.js` in the deployed folder (`cloud/dist/sw.js`)
   and deploy.

2. **Check it is out there:** `curl -s https://<host>/sw.js | head -1` prints `// callout-sw: kill-switch`.

3. **What each device does** the next time Callout opens (an open tab: at its next check, see step 2 above):
   the kill switch takes over at once, deletes every cache of the site, unregisters itself, and reloads each open page
   that is not in a call. A page in a call answers "not now" and reloads itself after the call, when it is out of
   sight. A page that does not answer in 3 seconds (a broken one) is reloaded. From then on, Callout loads from the
   network like a plain website.

4. **Check a device:** in Chrome, DevTools, Application: no service worker, Cache storage empty. In the console,
   `await caches.keys()` gives `[]` and `await navigator.serviceWorker.getRegistrations()` gives `[]`.

5. **Leave it deployed for a week or two**, so devices that open Callout rarely get it too. While it is deployed, a
   page registers it again, it finds nothing to delete and just unregisters, so pages never reload in a loop.

6. **Then deploy a normal build.** Pages register the normal worker again.

Why it always gets through: the browser fetches `/sw.js` itself, so no cached page or old worker can stop it, and
both servers send `/sw.js` with `Cache-Control: no-cache` (browsers also skip their HTTP cache for it). The only
thing it cannot reach is a device that stays offline.

## Server notes

- `/sw.js` and the pages are never cached without asking: the Go server sends `Cache-Control: no-cache`
  (`server/web.go`); on Cloudflare `/sw.js` gets `no-cache` from `web/public/_headers` and the pages get Cloudflare's
  default `max-age=0, must-revalidate`. Hashed files in `/assets/` are cached for a year.
- `/deck-tab` and `/d/...` answer with the deck page on both servers.
- A missing `/assets/` file is a 404 on the Go server. Cloudflare may answer it with the app page (single-page
  application mode); the worker never keeps a page in place of a script, so that is harmless.
- Page requests carry `Service-Worker-Navigation-Preload: true`. Nothing needs to read it.

## Debugging

- Chrome DevTools, Application: the worker, and the caches `callout-build-<id>` (one per build), `callout-meta`
  (small notes: which build is active, installed, and run by each open tab) and `callout-static` (fonts, icons, maps).
- The page's own build: `document.querySelector('meta[name=callout-build]').content`.
- `?perf=1` logs slow taps and long frames in the console (`[perf] ...`); `await __callout.perf()` sums them up.
- Test: `node e2e/shell.mjs` (offline second visit, a deploy during a call, the kill switch).
