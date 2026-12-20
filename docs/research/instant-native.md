# Making Callout feel instant and native

Research note, 2026-12-20. Scope: the Preact + Vite web app in `web/`, the service worker `web/public/sw.js`, the Cloudflare Worker in `cloud/` (the Go server in `server/` is only for local runs and tests). No app code was changed.

**How to read the tags.** Every claim has a link. `[verified]` means the page itself says it. `[summary]` means I only had a model summary of a long page, not the exact text. `[not verified]` means I could not confirm it from a primary source. Where two sources disagree I say so. Many MDN pages showed their "Baseline" line but not the per-browser table, so Safari version numbers come from WebKit's own release posts, Chrome's pages, or caniuse when named.

---

## 0. The short answer

The app is already further along than most web apps: it has instant mute/deafen, a room-entry flow that keeps Home on screen while the call connects, idle preloading of the room code, immutable hashed assets, a split-by-page startup bundle, a 16 px input rule, haptics, and nearly all the touch CSS. What is **missing** is mostly on the loading side and in a few "wait for the server" spots:

1. **Navigations always wait for the network.** `sw.js` answers every page load with `fetch(request, { cache: 'no-store' })` and never uses navigation preload. So every launch pays: service-worker start-up + a full network round trip for `index.html` before the first byte of JavaScript can even be requested. (Section 3.)
2. **Chat, your own soundboard clip and channel moves wait for the server's reply.** Mute/deafen and room entry do not. (Section 1.)
3. **The View Transition is on, but nothing styles it.** `router.ts` sets `data-vt`, and no CSS anywhere targets it or any `::view-transition-*` selector, so every service switch is the browser's default 0.25 s root cross-fade. (Section 4.)
4. **There is no field measurement.** No INP, no Long Animation Frames. Everything in section 5 is "measure first".

**Reactions do not exist in this app** (there is no reaction message in `web/src/lib/protocol.ts`). The brief lists them; I cover them as a design note only.

Known numbers from the owner (local, 2026-12-18): Home JS 134 kB gzip, Room 141 kB, phone page 67 kB, Room largest paint 136 ms. I did not re-measure.

---

## 1. Optimistic updates

**What it is.** Show the result of an action at once, before the server confirms; reconcile when the confirmation arrives; roll back or mark "failed, retry" if it does not. The two sources I trust for the pattern both say the same three things: mark the item as pending, replace it by the confirmed one, and keep the original so you can restore it on error. React's [`useOptimistic`](https://react.dev/reference/react/useOptimistic) marks optimistic items `pending: true` and says "If the Action throws an error, the Transition still ends, and React renders with whatever `value` currently is" `[verified]`. TanStack's guide snapshots the previous value in `onMutate`, restores it in `onError`, and refetches in `onSettled` ([guide](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates)) `[verified]`.

**Preact note.** `preact/compat` on main exports `startTransition`, `useTransition`, `useDeferredValue`, `flushSync`, `useSyncExternalStore` but I did **not** find `useOptimistic` or `ViewTransition` in its named exports ([compat source](https://raw.githubusercontent.com/preactjs/preact/main/compat/src/index.js); it also does `export * from 'preact/hooks'`, which I did not read, so "not found" is not "proven absent") `[partly verified]`. It does not matter here: the app keeps state in its own stores (`sessionStore`), so the optimistic part is a plain "patch the store first" and needs no hook.

| Action | Optimistic today? | Evidence | Gain | Where it would go |
|---|---|---|---|---|
| **Mute / deafen** | **Yes.** The store is patched, the cue plays, then `applyMute()` runs. | `web/src/lib/session.ts:384-402` (`toggleMute`, `toggleDeafen`) | Already instant | — |
| **Settings changes** | **Yes**, local store first, persisted after. | `settingsStore`, `updateSettings` in `web/src/lib/settings.ts` | Already instant | — |
| **Joining a room** | **Mostly yes.** The tapped Home card is cloned and flies into the room header, Home stays on screen while the call connects (`stayHome`), the AudioContext is created inside the click, the socket opens before the mic is ready, the code is preloaded on idle. | `web/src/lib/travel.ts`, `web/src/App.tsx:55-68`, `web/src/lib/join.ts:6-33`, `session.ts:264-310` | Already good. Remaining wait is the mic prompt and the first `welcome`. | Possible extra: see 2.1 (open the socket earlier) |
| **Chat send** | **No.** `sendChat` only sends. Your own line appears when the server echoes it back (`addChat(message)` in the `chat` case). The draft is cleared at once, so there is a short gap where your text has vanished and not yet appeared. | `session.ts:434-438`, `session.ts:586-596`, `web/src/components/ChatPanel.tsx:159-166` | One network round trip (usually tens of ms on good Wi-Fi, a few hundred on a bad club network) | Needs a client id echoed by the server: `web/src/lib/protocol.ts` (`ClientMessage` chat, `ServerMessage` chat), `server/chat.go`, `cloud/src/core.rs`, then `session.ts` + `ChatPanel.tsx` + `web/src/lib/chat.ts` |
| **Own soundboard clip** | **No.** The comment in `onSound` says: "The server echoes my own clip back too, so it is played here and nowhere else." | `session.ts:~455-470` (`onSound`), `sendSound` at `session.ts:~440` | The press-to-sound delay is a full round trip. For a soundboard this is the thing people feel most. | Play locally in `sendSound` when the socket is open, and ignore the self echo in `onSound`. No protocol change needed. Risk: the server rate-limits sounds; mirror the limit client side or a clip would play only for you. |
| **Channel move** | **No.** `moveToChannel` sends `move` and "the switch happens when its `moved` reply arrives". | `session.ts:~405-410` | One round trip on a UI list; audio cannot be made optimistic (the offers wait for `moved`: `pendingEnter`) | Optimistic highlight in `web/src/components/` channel list, with rollback on an `error` reply or a timeout |
| **Reactions** | **Do not exist.** | no message type in `protocol.ts` | — | If added: send + draw locally, ignore the self echo, no rollback needed (a lost reaction is harmless) |

### 1.1 Chat: the pattern to copy

1. On send, create `{ id: crypto.randomUUID(), text, pending: true }` in the chat store and clear the draft.
2. Send `{ t: 'chat', text, cid }`. The server echoes `cid` back in the broadcast.
3. On the echo, replace the pending line with the real one, matched by `cid` (the same idea as the React example, which keeps the same `id`).
4. If the socket is not open (`signaling.send` returns false) keep the draft and do not add a line (the code already does this: it only clears the draft when `sendChat` returns true).
5. If no echo arrives in a few seconds, show the line as "not sent, tap to retry". Never silently drop it.

Files: both servers must pass `cid` through, so this is **not** a web-only change: `web/src/lib/protocol.ts`, `server/chat.go`, `cloud/src/core.rs` (and the protocol note in `docs/protocol.md`). Old clients that do not send `cid` keep working if the field is optional.

### 1.2 What I would *not* make optimistic

Joining the call audio, kicking, locking a room, password changes, host transfer: the server can refuse them (`cloud/src/perm.rs` rules), and a visible rollback of a moderation action is worse than a short wait.

---

## 2. Warm-up

### 2.1 Open the signaling WebSocket early

- **What.** `new Signaling(...).connect()` runs inside `joinSpace` (`session.ts:291` and `:363`), after the click, but before `audio.start()` finishes, so the handshake already "hides behind mic startup" (comment at `session.ts:~286`). The URL carries `?space=` so the Worker can route to that space's Durable Object (`cloud/README.md`).
- **Preconnect does not help here.** The socket is same-origin and MDN says preconnect "has no benefit on same-origin requests because the connection is already open" ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/rel/preconnect)) `[verified]`. (The page does not mention `wss:` at all; "same-origin so already open" is my inference.)
- **A pre-opened socket needs a known space.** Because the space is in the URL, you can only pre-open once the user has typed or tapped a room (Lobby, or a Home card on `pointerdown`). Cloudflare says a Durable Object is created "in a data center close to where the initial `get()` request is made" and does not move ([docs](https://developers.cloudflare.com/durable-objects/reference/data-location/)) `[verified]`, and an idle hibernating DO is "evicted from memory" and its constructor re-runs on the next event ([docs](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)) `[verified]`. No official cold-start number is published (I looked) `[not verified]`.
- **Expected gain.** Probably small, because the handshake already overlaps the mic prompt. It is largest when the mic is already allowed and fast (a returning player). **Measure the gap between click and `welcome` before building** (the repo already has latency tooling, `e2e/`).
- **In the codebase?** No (the socket is created in `joinSpace`).
- **Where.** `web/src/lib/session.ts` (make `Signaling` creatable from a `warmSocket(space)` and adopt it in `joinSpace`), triggered from `web/src/pages/Lobby.tsx` mount and `Home.tsx` card `pointerdown`. Cost to check: an open but un-joined socket on the Worker; the `core.rs` / `space.rs` path "accepts the socket, waits for `join`" only for the no-`?space=` gateway, so test that a `?space=` socket with no `join` is cheap and times out sanely.

### 2.2 Gather ICE early

- **What.** `RTCPeerConnection({ iceCandidatePoolSize })` "specifies how many sets of ICE candidates to gather in advance, before `setLocalDescription()` is called"; they are "used only for the first offer/answer exchange"; leftovers are discarded; "Candidates gathered in advance use resources on the STUN and TURN servers" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/RTCPeerConnection)) `[verified]`.
- **In the codebase?** **Deliberately not.** `web/src/lib/peer.ts:165`: "iceCandidatePoolSize stays 0: measured no gain (the offer is created in the same tick as the connection), see README." Also the ICE servers (including the Cloudflare TURN credentials) only arrive inside `welcome` (`session.ts:494-498`), and the mesh creates one `RTCPeerConnection` per peer (`peer.ts:159`), so there is no single connection to pool before you know who is in the room.
- **Verdict.** Do not repeat it. `[recommendation, based on the code comment; I did not re-measure]`.

### 2.3 Check the microphone permission state early

- **What.** `navigator.permissions.query({ name: 'microphone' })` returns `granted`, `prompt` or `denied` without opening the mic. The method is Baseline "widely available" since September 2022 ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Permissions/query)) `[verified]`; caniuse lists Safari 16.0+ for the API in general ([caniuse](https://caniuse.com/mdn-api_permissions_query)) `[verified]`. **Support for the specific name `microphone` in Safari and in iOS Home Screen mode is not shown in anything I could read** `[not verified]`; MDN says the promise "will reject with a `TypeError` if the permission name is not supported", so wrap it in try/catch.
- **Do not open the mic early to "warm" it.** That would show the recording indicator before the user asked to talk. Only read the state.
- **In the codebase?** Only the PTT code queries permissions (`web/src/lib/ptt.ts:93`). The mic is first opened in `joinSpace` → `audio.start` and in the Lobby meter (`web/src/lib/preview.ts:34`).
- **Use.** On Home or Lobby: if `granted`, show "mic ready" and skip the explainer; if `denied`, show the fix steps before the user taps Join (today the failure comes back as `lobbyError` after the tap, `session.ts:~300`); if `prompt`, ask in the Lobby, not at the join tap. Where: `web/src/lib/mic-doctor.ts` / `web/src/pages/Lobby.tsx`.
- **Gain.** Mostly removes a failed-join round trip and makes the first join clearer; small for returning players.

### 2.4 Prewarm the AudioContext

- **Rule.** "Create or resume context from inside a user gesture"; created inside a click it is `running`, created outside it is `suspended` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices)) `[verified]`; Chrome says the same ([autoplay policy](https://developer.chrome.com/blog/autoplay)) `[verified]`. For Safari I only found the media-element policy ([WebKit 2016](https://webkit.org/blog/6784/new-video-policies-for-ios/)), not an AudioContext statement `[not verified]`. `AudioContext.state === 'interrupted'` on Safari is `[not verified]` (the app already re-resumes on `pointerdown`, `keydown`, `visibilitychange`: `web/src/lib/audio.ts:420` and `:685`).
- **In the codebase?** Already right where it matters: the AudioContext is created in the click (`session.ts:264-270`, comments in `Home.tsx:138`, `Lobby.tsx:113`). Do **not** move it earlier; a suspended context made at page load saves little and breaks the "same tick as the click" rule that makes sound start.
- **What *is* worth warming (new):** the noise-suppression `.wasm` bytes. `loadRnnoiseWasm()` / `loadGtcrnWasm()` (`audio.ts:173-185`) are only called from `createSuppressor`, i.e. after the click and the mic. `preloadRoom()` (`join.ts:24`) loads the JS but never touches them. A first-ever visit therefore downloads the wasm during the join. Fetching those bytes on idle (an exported `warmSuppressor()` called from `preloadRoom`) is a few lines. After the first visit the service worker serves `/assets/*` from cache, so the gain is for **first-time** players only. Where: `web/src/lib/audio.ts`, `web/src/lib/join.ts`.

### 2.5 Preload the room code while on Home

**Already done.** `preloadRoom()` runs from `App.tsx:34` on idle (3 s timeout; falls back to `setTimeout(800)` because "Safari has no requestIdleCallback", `join.ts:27`), and loads the session, Lobby and Room chunks. `App.tsx:36-41` also idles in the tray steps and Moments. Vite adds `<link rel="modulepreload">` for entry chunks and direct imports ([Vite](https://vite.dev/guide/features)) `[verified]`, and `vite.config.ts` adds one for the language file.

---

## 3. Loading

### 3.1 The service worker is the biggest gap

Today (`web/public/sw.js`):

| Request | What the SW does | Comment |
|---|---|---|
| Navigation (`/`, `/r/x`) | `fetch(request, { cache: 'no-store' })`, offline page on failure | Never cached. No navigation preload. |
| `/assets/*` (hashed) | cache-first | Good. |
| `/fonts`, `/icons`, `/radar` | stale-while-revalidate | Good. |
| Everything else (`/ws`, `/api`, non-GET) | not intercepted | Good. |

`index.html` is served by Cloudflare static assets with the default `Cache-Control: public, max-age=0, must-revalidate` and an ETag ([docs](https://developers.cloudflare.com/workers/static-assets/headers/)) `[verified]`; `_headers` only overrides `/assets/*`, `/fonts/*`, `/radar/*`, `/icons/*`, `/sw.js`.

**Problem 1: the SW start-up tax with no preload.** Once a service worker controls a page, a navigation first has to wait for the worker to start. web.dev: boot-up "is usually around 50ms. On mobile it's more like 250ms", and it can exceed 500 ms on slow devices; navigation preload "doesn't block the network request, so the user gets content sooner" ([web.dev](https://web.dev/blog/navigation-preload)) `[verified]`. This SW adds that delay to every launch and gives nothing back for navigations (it always asks the network).

**Fix A: navigation preload (small, safe).**
- Enable in `activate`: `self.registration.navigationPreload?.enable()` inside `event.waitUntil`. In the navigate branch, `event.respondWith((async () => (await event.preloadResponse) || fetch(request))().catch(offline))`.
- Warning from the same page: "Don't enable navigation preload then forget to use it", or navigations are fetched twice `[verified]`. The preload request carries `Service-Worker-Navigation-Preload: true`; if the response differs, send `Vary` for it.
- Support: web.dev lists Chrome 59, Edge 18, Firefox 99, Safari 15.4; MDN calls it Baseline "widely available" since April 2022 ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/NavigationPreloadManager)) `[verified]`.
- Note the existing `{ cache: 'no-store' }` on the SW fetch bypasses the HTTP cache. How a preload request interacts with the HTTP cache and ETag revalidation is not described in the pages I read `[not verified]`; test it.
- **Gain:** removes the 50-250 ms SW-boot delay from the critical path (web.dev's numbers). **Effort:** ~10 lines in `web/public/sw.js`.

**Fix B: app-shell caching (bigger gain, needs care).**
Cache `index.html` and serve it **immediately** from the cache, while a background fetch refreshes it (stale-while-revalidate). Then a launch from the Home Screen does no network wait for HTML; the JS chunks are already cache-first. This is what makes a PWA feel native on a flaky club Wi-Fi.
What the sources warn about, all of which apply here:
- Stale-while-revalidate means "your users won't get the new version of the assets until the next time that path is requested" ([web.dev](https://web.dev/learn/pwa/serving.md.txt)) `[verified]`. I found no source that *recommends* SWR for HTML navigations specifically; Workbox's own navigation example is cache-first, and its docs list "NetworkFirst navigations" as the other recipe `[verified]`. So this is a judgement, not a documented best practice.
- Version skew: with `skipWaiting()` + `clients.claim()` (both in `sw.js` today) "the new worker is likely controlling pages loaded with an older version"; "If this might break things, don't use `skipWaiting()`" ([web.dev lifecycle](https://web.dev/articles/service-worker-lifecycle)) `[verified]`. Cloudflare also notes HTML and its assets "can come from different versions during a deployment" ([docs](https://developers.cloudflare.com/workers/static-assets/)) `[verified]`.
- **Callout-specific risk:** an old cached shell talking to a new server. The signaling protocol is shared (`docs/protocol.md`), so any breaking protocol change needs a version check. A cached HTML that references hashed chunks which a later deploy removed would 404 unless the SW also kept those chunks (it does cache `/assets/*` as visited, but chunks never visited are gone).
- A safe recipe: (1) precache the hashed asset list of the new build at `install` (a generated manifest, or Workbox's precache which handles revisions), (2) serve the cached shell, (3) when a new worker is waiting, show a small "Update" prompt and apply it only when `phase === 'lobby'` (never during a call; `sessionStore.phase`), (4) keep `skipWaiting` out of the automatic path.
- **Where.** `web/public/sw.js` (strategy), `web/vite-tokens.ts` or a small Vite plugin (emit the asset list), `web/src/main.tsx:23-28` (registration and the update prompt), `web/src/components/Notices.tsx` (prompt UI).
- **Gain.** The largest launch gain available: the HTML round trip disappears. I could not find a published number for this app's HTML fetch; measure on a throttled phone before and after. **Effort:** a day, plus a test for "new deploy while an old tab is open".

**iOS storage rule (good news).** WebKit's 7-day cap on script-writable storage (including "Service Worker registrations and cache") applies after seven days of Safari use without interaction, but "Web applications added to the home screen are not part of Safari and thus have their own counter"; WebKit said it does not expect their data to be deleted ([WebKit, 2020](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)) `[verified]`. This is a 2020 statement; I did not find a newer one `[not verified for today]`. Practical meaning: a Home Screen install keeps its cache; a plain Safari tab may lose it after a week unused.

**iOS 26 detail.** "By default, every website added to the Home Screen opens as a web app" and there are "zero requirements for 'installability'" ([WebKit WWDC25](https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-this-fall-in-safari-26-beta/), [Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)) `[verified]`. More players may end up in standalone mode, so SW quality matters more.

### 3.2 `modulepreload` and bundle shape

- `modulepreload` is Baseline "widely available" since September 2023 per MDN ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/rel/modulepreload)) `[verified]`; the exact Chrome/Safari/Firefox versions were `[not verified]`.
- Vite generates `modulepreload` for entry chunks and their direct imports, and rewrites dynamic imports so dependent chunks load in parallel ([Vite](https://vite.dev/guide/features)) `[verified]`. Vite 8's default build target is `chrome111, edge111, firefox114, safari16.4, ios16.4` ([Vite](https://vite.dev/config/build-options)) `[verified]`.
- **In the codebase?** Yes, and carefully: the `codeSplitting` groups in `vite.config.ts` give a few startup files (Preact alone, "start-both", "start-deck", "start") and the `preload-lang` plugin preloads only the language in use. Nothing to add. (The `deck` page is its own entry.)

### 3.3 Font loading

- web.dev: "Safari blocks text rendering indefinitely" while a font loads under the default `block` behaviour; Chromium and Firefox block "for up to 3 seconds"; "preload ignores unicode-range declarations, and if used prudently, should only be used to load a single font format"; the page recommends `font-display: optional` for performance but warns "the web font won't be used if it arrives late"; use `size-adjust` (and the override descriptors) to limit layout shift ([web.dev](https://web.dev/articles/font-best-practices), [size-adjust](https://web.dev/articles/css-size-adjust.md.txt)) `[verified]`. `size-adjust`: Chrome 92 / Firefox 92 / Safari 17 per web.dev's badges.
- **In the codebase?** Good: `index.html` preloads `onest-6.woff2` (the Latin subset, with `crossorigin`), `ui/fonts.css` has seven `unicode-range` subsets, all `font-display: swap`, fonts are `immutable` for a year in `_headers`, and `sw.js` serves them stale-while-revalidate. The `crossorigin` on a font preload is standard practice; the web.dev page I read did not state it `[not verified]`.
- **Gap, low priority:** no fallback metric matching (`size-adjust` / `ascent-override` on a local fallback `@font-face`), so text may shift when Onest swaps in. With one preloaded Latin file and a service worker cache this is rarely visible. Uzbek (Latin) and Russian (Cyrillic) pages use different subsets; only the Latin one is preloaded, so a Russian first visit swaps late. Where: `web/src/ui/fonts.css`, and preload the Cyrillic subset when `lang === 'ru'` (the `preload-lang` plugin in `vite.config.ts` already knows the language).

### 3.4 bfcache

- Chrome since 96, plus Firefox and Safari ([web.dev](https://web.dev/articles/bfcache)) `[verified]`. bfcache is for **browser-managed** back/forward navigations; "bfcache covers browser-managed navigations, not soft navigations within a single-page app" `[summary]`.
- WebSockets: the web.dev page says "Chrome (as of 149) and Safari do no [sic] block on open WebSockets but other browsers do". A Chromium PSA from 2026-04-17 says active WebSockets "no longer prevent a page from entering the Back/Forward Cache" because the browser closes them on entry, with estimated milestone 148 ([blink-dev](https://groups.google.com/a/chromium.org/g/blink-dev/c/52nlr8z3Png)) `[verified]`. **The two sources disagree (148 against 149); I could not settle it** `[not verified]`. WebRTC: the page lists open WebRTC connections as a blocker; no Chrome WebRTC-specific page found `[not verified]`.
- **Does it matter for Callout?** Rarely. It helps a player who leaves to an external page (a Steam or Faceit sign-in, a Discord link) and presses Back. Pages that do not handle the dropped socket "will fail to reconnect when restored" (Adam Rice in the PSA thread, `[verified]` paraphrase). The app already reconnects with backoff (`signaling.ts`) and handles `visibilitychange`. Low priority; if the Steam/Faceit sign-in (see `match-highlights.md`) navigates away, add a `pageshow` handler with `event.persisted` to re-check the session.
- **In the codebase?** There is no `unload` handler (good: it is the classic blocker). `pagehide` is used in `lib/sync.ts:266` and `lib/deck-local.ts:71`.

### 3.5 Speculation Rules

- Chrome 109+, Edge 109+, Firefox "Technology Preview", Safari listed as 27.3 on Chrome's page badges ([Chrome](https://developer.chrome.com/docs/web-platform/prerender-pages)); MDN labels it "Limited availability" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Speculation_Rules_API)) `[verified, badges only]`.
- **It does not help a single-page app.** MDN: it "targets document URLs rather than specific resource files, and so makes sense for multi-page applications (MPAs) rather than single-page applications (SPAs)" `[verified]`. Moving from Home to a room inside Callout is a client-side route change, not a navigation.
- **Possible tiny use:** prerender/prefetch `/r/<code>` from an external page (an invite link inside the club's own site). Not worth it here. **Skip.**

### 3.6 Cloudflare side

- Static assets are served "without invoking Worker code" unless the path is in `run_worker_first` (`cloud/wrangler.toml:14` keeps it to `/ws`, `/healthz`, `/download/*`, `/d/*`, `/deck-tab`, `/api/*`) `[verified]`, so the HTML is already served from the edge with no Worker CPU. Good.
- Early Hints (103) are available "only over HTTP/2 and HTTP/3", only for `.html`/extensionless 200/301/302 responses with `Link: rel=preload|preconnect`, from a cache keyed by URI, and only Chrome M94+ acts on them ([docs](https://developers.cloudflare.com/cache/advanced-configuration/early-hints/)) `[verified]`. **Whether it applies to Workers static assets is not stated** `[not verified]`. Also `_headers` rules "are not applied to responses generated by your Worker code" `[verified]`. Low value: Safari ignores them, and the SW shell fix removes the need.

---

## 4. Transitions

### 4.1 View Transitions (same-document)

- **Support.** Chrome 111 ([Chrome docs](https://developer.chrome.com/docs/web-platform/view-transitions/same-document)); **Safari 18** ("WebKit added support for the View Transitions API in Safari 18" and "By default, the browser applies a cross-fade between the states", [WebKit](https://webkit.org/blog/15865/webkit-features-in-safari-18/)); Firefox 144 per Chrome's badges; MDN: Baseline 2025 "Newly available" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Document/startViewTransition)). `types` and `view-transition-class`: Chrome 125; Safari 18 / 18.2. caniuse for Chrome 111+, Safari 18.0+ ([caniuse](https://caniuse.com/view-transitions)) `[verified]`.
- **How it behaves.** The old state is a screenshot, the new state is live ([Chrome](https://developer.chrome.com/docs/web-platform/view-transitions/same-document), [MDN](https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API/Using)). "During this time, the page is frozen, so delays here should be kept to a minimum" refers to the callback's pending promise. The UA stylesheet sets `animation-duration: 0.25s` on the group. If the page is hidden the transition is skipped. If a new transition starts, the old one "skips to the end". Chrome has no built-in reduced-motion handling in what I read; it recommends turning the animations off yourself under `prefers-reduced-motion` `[verified]`. Whether pointer events are blocked during a transition: not stated `[not verified]`.
- **Preact.** Chrome's page says the React key is `flushSync`, with a warning about that API ([Chrome](https://developer.chrome.com/docs/web-platform/view-transitions/same-document)), and react.dev says "Most of the time, `flushSync` can be avoided. Use `flushSync` as last resort" ([react.dev](https://react.dev/reference/react-dom/flushSync)) `[verified]`. Preact is not mentioned by either; `preact/compat` exports `flushSync`. The router already does this correctly.
- **In the codebase?** Yes, `web/src/lib/router.ts:34-60`: a `startViewTransition(() => flushSync(swap))` with a `data-vt` attribute (`service` or `tab`), skipped under reduced motion, and a plain swap elsewhere. **But there is no CSS for it** (searched all of `web/src`: no `::view-transition*`, no `data-vt` rule). So both service switches and Moments tabs get the default full-page cross-fade, and the fixed AppBar and tray cross-fade with the page too.
- **What to add (small, high feel).**
  1. Give persistent chrome its own name so it is not part of the fade: `view-transition-name: appbar` on `AppBar` (`web/src/components/shell/AppBar.tsx`), and set `::view-transition-group(appbar) { animation: none }`.
  2. Use `:root[data-vt=service]::view-transition-old(root)` / `new(root)` for a short (150-200 ms) fade or slide; make `tab` a horizontal slide.
  3. Add direction with `types` (Chrome 125 / Safari 18) instead of `data-vt` for new code.
  4. Keep the callback synchronous (it already is: `flushSync`); never await a fetch inside it.
  Where: `web/src/ui/screens/shell.css` (or a new `ui/transitions.css`), `router.ts` only if types are added.
- **Do not** use it for the Home-card → room header flight: `travel.ts` already does a hand-built FLIP-like spring (`web/src/lib/spring.ts`) which is more controllable.
- **Gain:** perceptual polish and "one app, not pages", for ~30 lines of CSS.

### 4.2 `@starting-style`

- Chrome 117; Safari 17.5; `transition-behavior: allow-discrete` Safari 17.4 ([WebKit 18.0 post](https://webkit.org/blog/15865/webkit-features-in-safari-18/), [Chrome](https://developer.chrome.com/blog/entry-exit-animations.md.txt)); MDN: Baseline 2024 ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/@starting-style)). Firefox 129 `[not verified]`. Chrome 130 note: `@starting-style` rules must come after the normal declarations. Not needed for CSS keyframe animations.
- **In the codebase?** Only in the phone page (`web/src/deck/deck.css:55`). The main app uses CSS animations/springs for entrances.
- **Use.** For elements that appear from `display: none` or are inserted (notices, a tray, a menu): a transition plus `@starting-style` gives an enter animation with no JS. **Gain:** removes some JS animation code; no speed gain. **Priority:** low, do as you touch each component.

### 4.3 `interpolate-size` / `calc-size()`

- Lets you animate to `height: auto`. Chrome 129; MDN labels it "Limited availability", experimental; Safari was only a Technology Preview and Firefox unsupported on Chrome's 2024 page, and I could not confirm current status ([Chrome](https://developer.chrome.com/docs/css-ui/animate-to-height-auto), [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/interpolate-size)) `[Safari/Firefox status not verified]`. Note: it cannot animate between two intrinsic sizes.
- **In the codebase?** No. **Verdict:** not for iPhone yet. Use it as progressive enhancement only; the cost of a fallback (instant open) is zero. Skip for now.

### 4.4 Scroll-driven animations

- Safari 26.0 lists them (example with `animation-timeline: view()`), WebKit [Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) `[verified]`; Chrome/Firefox versions `[not verified]` (MDN had no table in my fetch). iOS 26 only, so skip for the audience that is on older iPhones.
- **In the codebase?** No (`animation-timeline`: none). A sticky-header fade in the Moments list would be the only natural use. **Skip.**

### 4.5 `content-visibility` and `contain`

- `content-visibility`: Chrome 85, Firefox 125, **Safari 18** ([web.dev](https://web.dev/articles/content-visibility), [WebKit 18.0](https://webkit.org/blog/15865/webkit-features-in-safari-18/)) `[verified]`. web.dev's own demo: "7x rendering performance boost on initial load" (232 ms → 30 ms) and "expected reduction of 50% or more" `[verified]`. It needs `contain-intrinsic-size` (use `auto` to remember the size) or the scrollbar jumps. Off-screen content stays in the accessibility tree. Skipped content must not be forced to render by DOM calls.
- `contain`: Baseline widely available since March 2022; `content` = `layout paint style`, `strict` adds size ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/contain)) `[verified]`.
- **In the codebase?** `contain: paint` once (`ui/screens/cards.css:16`); `content-visibility`: none.
- **Where it could help (measure first):** long scrolling lists: chat history (up to 50 lines from the server plus new ones), the clip grid in Moments, the sounds list, the settings list. `content-visibility: auto; contain-intrinsic-size: auto 64px` on each row/section. **Gain:** only if a page really has hundreds of nodes; on this app's lists it is probably invisible. Add `contain: layout paint` to independent animated panels (speaking rings, level meter) to keep their repaint local; confirm with DevTools "Paint flashing". **Priority:** low until a measurement says otherwise.

---

## 5. Responsiveness (INP)

- **Thresholds.** INP "below or at 200 milliseconds" is good; above 500 ms is poor; judged at the 75th percentile of page loads; only click, tap and key presses count, not scroll or hover ([web.dev INP](https://web.dev/articles/inp)) `[verified]`. An interaction has input delay, processing time and presentation delay ([web.dev](https://web.dev/articles/optimize-inp)) `[verified]`.
- **Measuring on iPhone.** The `onINP()` function in `web-vitals` is listed for Chromium, Firefox and Safari in a summary of its README `[summary]`; MDN's `PerformanceEventTiming` page is Baseline 2025 "newly available" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming)) `[verified]`. So INP is measurable on Safari, but I did not see per-version Safari data. **In the codebase?** No web-vitals, no RUM. `countVisit()` in `main.tsx` is a counter, not a metric.
- **Long Animation Frames (LoAF).** Chrome 123+; Firefox and Safari not supported ([Chrome](https://developer.chrome.com/docs/web-platform/long-animation-frames)) `[verified]`. Use only on desktop Chrome (the club PCs) to find which handler blocks.
- **Yielding.** Break tasks over 50 ms. `scheduler.yield()`: Chrome 129, Firefox 142 per web.dev's and Chrome's badges, **Safari not supported** ([web.dev](https://web.dev/articles/optimize-long-tasks), [Chrome](https://developer.chrome.com/blog/use-scheduler-yield)) `[verified]`. **Disagreement:** the Chrome post's body says "only available in Chromium-based browsers" while its badge says Firefox 142; the badge is probably newer. The recommended fallback is `globalThis.scheduler?.yield ? scheduler.yield() : new Promise(r => setTimeout(r, 0))`. web.dev now says "Don't use `isInputPending()`" (Chrome only) `[verified heading]`. So **iPhone gets nothing from `scheduler.yield`**; `setTimeout(0)` is the Safari path.
- **In the codebase?** Not used. The app's heavy work is audio (in worklets, off the main thread) and rendering. `requestIdleCallback` is used for preloads with a timer fallback.
- **Plan.** (1) Add `web-vitals` (INP, with attribution) behind the existing debug flag in `web/src/lib/debug.ts`, log to console, and look at it on a real iPhone and a club PC. (2) On Chrome desktop, record a Performance trace of: opening the settings tray, a room join, typing in chat, opening Moments, and look for long tasks and LoAF entries. (3) Only then add a small `yieldToMain()` helper in `web/src/lib/utils.ts` and use it in whatever turns out to be slow (a likely candidate is first mount of the settings sections; `warmSettings` already preloads them).
- **Input handling rules that apply to this app:** `touch-action: manipulation` on buttons (done, `base.css:60`); passive listeners are the default for `touchstart/touchmove/wheel` on window/document/body ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener)) `[verified]`, but `haptics.ts:23-26` adds capture listeners on those events with `{ passive: true }`, which is right. Keep per-tap work in handlers tiny: patch the store, play the cue, and let the render happen (the mute path does this).
- **300 ms tap delay.** WebKit removed the delay for viewports with `width=device-width` ([WebKit 2015](https://webkit.org/blog/5610/more-responsive-tapping-on-ios/)), which `index.html` has. Chrome's blog says `touch-action: manipulation` "isn't supported in Safari" while WebKit's 2015 post says WebKit implemented it; **the two disagree and I cannot confirm today's Safari status** `[not verified]`. Both together are harmless.

---

## 6. Touch feel on iPhone

Almost all of this is **already in `web/src/ui/base.css`**, checked line by line:

| Technique | Source | In the codebase? |
|---|---|---|
| `-webkit-tap-highlight-color: transparent` | non-standard, MDN [page](https://developer.mozilla.org/en-US/docs/Web/CSS/-webkit-tap-highlight-color) | **Yes**, `base.css:9` |
| `:active` states | — | **Yes**, `:active` rules in 18 CSS files under `web/src` |
| `touch-action: manipulation` | MDN: "disable additional non-standard gestures such as double-tap to zoom"; Baseline since Sept 2019 ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action)) | **Yes**, buttons, tabs, sliders, `base.css:60` |
| `overscroll-behavior` | — | **Yes**, `none` on `html`/`body`, `contain` on scroll lists (`base.css:10,19,104`) |
| `user-select: none` + `-webkit-touch-callout: none` on chrome, text opts back in | MDN [`-webkit-touch-callout`](https://developer.mozilla.org/en-US/docs/Web/CSS/-webkit-touch-callout) | **Yes**, `base.css:32-33,54-56` |
| 16 px inputs | Widespread developer consensus that iOS Safari zooms into inputs below 16 px; **I found no WebKit/Apple page that states it** `[not verified from a primary source]` | **Yes**: `base.css:88` `input, textarea, select { font-size: max(16px, 1em); }` (I checked this rule; the comment alone was not enough) |
| `user-scalable=no` | MDN: "iOS10+ ignores it by default" ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/viewport)) | Not used (correct; do not add it) |
| Safe areas | `viewport-fit=cover` + `env(safe-area-inset-*)` since iOS 11 ([WebKit](https://webkit.org/blog/7929/designing-websites-for-iphone-x/)) | **Yes**: `viewport-fit=cover` in `index.html`; `--safe-t/r/b/l` in `ui/tokens.css:112-115` |
| `100dvh` | MDN defines `svh/lvh/dvh`; Safari 15.4 `[version not verified from a page I could read]` | **Yes**, `100dvh` appears in 9 CSS files (`ui/frame.css`, `ui/screens/{chat,cards,plan,room,home}.css`, `deck/*.css`) |
| `interactive-widget=resizes-content` in the viewport meta | MDN lists the values; Safari support not stated `[not verified]` | In `index.html`. If Safari ignores it, the keyboard overlays the page; `base.css:40` says it relies on it. **Test on a real iPhone.** |
| `text-size-adjust: 100%` | — | **Yes**, `base.css:7-8` |
| Hover only for mouse | — | **Yes**, `:root[data-input=mouse]` gating (`ui/kit.css`, set by `lib/layout.ts:36`) |

**The remaining touch gap is gestures.** Swipe to dismiss/close, swipe between Moments tabs, edge-swipe back, pull-to-refresh. Browsers do not give these for free in a standalone app. Pointer events with `touch-action: pan-y` on the element (so vertical scroll still works) and spring release are what the `gestures` and `apple-design` skills cover. In this repo, `web/src/lib/spring.ts` already exists. **Where:** `web/src/components/tray/` (swipe-down to close a tray), `web/src/pages/Moments.tsx` (tab swipe). I did not look for existing drag code beyond the file names. **Gain:** high perceived "native" feel, medium effort, must be interruptible and 1:1 with the finger.

### 6.1 Home Screen web app details

| Item | Fact | In the codebase? |
|---|---|---|
| `display-mode: standalone` | Home Screen apps need the `apple-mobile-web-app-capable` meta or a manifest `display` of `standalone`/`fullscreen` ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). **iOS 26:** every site opens as a web app by default ([WebKit](https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-this-fall-in-safari-26-beta/)). | Yes: both metas in `index.html`; manifest generated in `vite-tokens.ts:85` |
| Status bar | `apple-mobile-web-app-status-bar-style` "has no effect unless you first specify standalone mode"; Apple's archived page shows only `black` / translucent black, and lists neither `default` nor `black-translucent` (Apple page is from 2016) ([Apple](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html)) `[verified]` | `default` in `vite-tokens.ts:128`; the phone page `deck.html:10` uses `black-translucent`. `theme-color` is set per colour scheme (`vite-tokens.ts:125-126`) and updated in `lib/theme.ts:25` |
| Splash screens | `apple-touch-startup-image` is a documented tag, but Apple's archived page shows **no media queries**; the per-device `media` strings are community convention `[not verified from a primary source]` | **Yes**: 21 images in `web/public/splash/`, links generated from `web/splash-sizes.ts` into the head via `vite-tokens.ts:129`. Check them on each new iPhone size when a new model ships. |
| Web Push, Badging | iOS/iPadOS 16.4+, Home Screen web apps only, permission must follow a user gesture, manifest `display` must be `standalone`/`fullscreen` ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)) `[verified]` | Not used. Could notify "your squad is in the room" (needs a push service on the Worker). Out of scope here. |
| Install prompt | `BeforeInstallPromptEvent` is non-standard and experimental in MDN; iOS has none `[verified from MDN labels]` | `web/src/lib/install.ts` exists (not read in detail) |
| Wake Lock | MDN: Baseline 2025, "Since March 2025, this feature works across the latest devices" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)); that it works in Home Screen apps is `[not verified]` | `web/src/lib/awake.ts` exists |
| Vibration API | Not available on iOS Safari. MDN labels it "Limited availability" but the table was not captured, so "no iOS" rests on the app's own comment in `haptics.ts` `[partly verified]` | **Yes**, `haptics.ts` |
| Switch haptic | `<input type=checkbox switch>`: Safari 17.4 control ([WebKit](https://webkit.org/blog/15054/an-html-switch-control/)); haptic on iOS in Safari 18.0 ([WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=285120): "introduced in iOS Safari 18.0"); the bug about requiring **user activation** is RESOLVED FIXED, commit 288403@main, 2025-01-03 `[verified]`; I could not read the Safari 18 release-notes page itself `[not verified]` | **Yes**, `haptics.ts`: a hidden switch clicked from script, only inside a trusted pointer/key event. This matches the WebKit fix. |

**What iOS does not allow or that I could not confirm** (so do not design around them): no `beforeinstallprompt`; Vibration API absent; I did not verify Background Sync, Web Bluetooth or fullscreen on iPhone `[not verified]`; persistence of the microphone permission in Home Screen apps `[not verified]` (the WebKit blog index I read had no such post); whether `AudioContext` can resume while the screen is locked `[not verified]`. For a voice app the last one is the real risk and is a product question, not a CSS one: test a locked-screen call on a real iPhone.

---

## 7. Everything in one table

"Done" means the technique is already in this codebase.

| # | Technique | Support | Gain | Done? | Effort | Where |
|---|---|---|---|---|---|---|
| 1 | Navigation preload in the SW | Chrome 59, Safari 15.4, Firefox 99 | Removes 50-250 ms SW boot from every launch (web.dev numbers) | No | **XS** | `web/public/sw.js` |
| 2 | App-shell caching + update prompt | All SW browsers | Biggest launch gain: no HTML round trip | No | **M-L** | `sw.js`, `vite-tokens.ts`/plugin, `main.tsx`, `Notices.tsx` |
| 3 | Optimistic chat with `cid` echo | n/a | One round trip on every message | No | **M** | `protocol.ts`, `server/chat.go`, `cloud/src/core.rs`, `session.ts`, `ChatPanel.tsx`, `chat.ts` |
| 4 | Optimistic own soundboard clip | n/a | One round trip on every clip; no protocol change | No | **S** | `session.ts` (`sendSound`, `onSound`) + a client rate limit |
| 5 | CSS for the existing View Transition | Chrome 111, Safari 18 | Polish: AppBar stays still, shorter, directional | **Half** (JS yes, CSS none) | **XS** | `web/src/ui/screens/shell.css`, `AppBar.tsx` |
| 6 | web-vitals INP + LoAF behind debug flag | Chromium/Firefox/Safari (INP); LoAF Chrome | Finds the real problems | No | **XS** | `web/src/lib/debug.ts`, `main.tsx` |
| 7 | Optimistic channel move | n/a | Small (UI list only) | No | **S** | `session.ts:~405`, channel list component |
| 8 | Prefetch noise-suppression wasm on idle | all | First-ever join only | No | **XS** | `audio.ts`, `join.ts` |
| 9 | Mic permission state check | Safari 16+ for the API; name support unverified | Earlier, clearer failures | Partly (PTT only) | **S** | `mic-doctor.ts`, `Lobby.tsx` |
| 10 | Pre-open signaling socket on Lobby/card press | n/a | Small; measure | No | **M** | `session.ts`, `Lobby.tsx`, `Home.tsx` |
| 11 | Swipe gestures (tray, tabs) | pointer events | High "native" feel | Unknown | **M** | `components/tray/`, `pages/Moments.tsx` |
| 12 | `content-visibility: auto` on long lists | Chrome 85, FF 125, Safari 18 | Only if lists are long | No | **XS** | list CSS in `ui/screens/*.css` |
| 13 | `@starting-style` entrances | Chrome 117, Safari 17.5 | Less JS | Phone page only | **S** | as touched |
| 14 | `scheduler.yield` helper | Chrome 129, FF 142, **no Safari** | None on iPhone | No | **XS** | `lib/utils.ts`, only where measured |
| 15 | Font fallback metrics, Cyrillic preload | Safari 17 for `size-adjust` | Small | Partly | **XS** | `ui/fonts.css`, `vite.config.ts` |
| 16 | ICE pool | all | None measured | **Tried, rejected** (`peer.ts:165`) | — | — |
| 17 | Speculation Rules | Chrome 109 only | None for an SPA | No | — | skip |
| 18 | `interpolate-size`, scroll-driven animations | Chrome 129 / iOS 26 | Niche | No | — | skip for now |
| 19 | bfcache work | Chrome 96, Safari, Firefox | Only after leaving to an external site | No `unload` handler | **XS** | `pageshow` handler if a Steam/Faceit sign-in is added |
| 20 | Early Hints | Chrome M94+ | Small; Workers static assets coverage unknown | No | — | skip |

---

## 8. The 10 best next steps (impact against effort)

1. **Enable navigation preload and use `event.preloadResponse` in `sw.js`.** Ten lines. Removes the SW boot delay that the current code adds to every launch. Do this first and measure launch time on a real iPhone before and after.
2. **Cache the app shell (stale-while-revalidate for `index.html`) with an "update ready" prompt that only applies in the lobby.** The largest launch win. Precache the new build's hashed files so old and new never mix; drop automatic `skipWaiting` for pages that are in a call. Add a test: deploy while a tab is open.
3. **Optimistic own soundboard clip.** No protocol change; play on press, ignore the self echo, mirror the server's "slow down" limit locally (`chatStore.slowDown` in `lib/chat.ts` shows the server already rate-limits chat; I did not read the sound limit). The press-to-sound delay is the most felt latency in the app.
4. **Optimistic chat with a `cid` echo.** Touches both servers, so schedule it with the next protocol change. Pending line, replace by `cid`, "not sent, retry" after a timeout.
5. **Write the missing CSS for the View Transition** (named AppBar, 150-200 ms fade, directional slide for Moments tabs, off for reduced motion). Thirty lines for the biggest "feels like an app" change.
6. **Add `web-vitals` (INP) and a Chrome LoAF logger behind the debug flag** and look at a real iPhone and a club PC for a week. Everything below depends on what this shows.
7. **Optimistic channel move** (highlight at once, roll back on error or after a timeout). Small, contained in the UI list.
8. **Prefetch the noise-suppression wasm on idle** from `preloadRoom()`. Helps first-time players, whose first join is the one that matters.
9. **Mic permission state on Lobby** (`permissions.query` with try/catch): show "mic ready" or the fix steps before the tap.
10. **Swipe gestures:** swipe-down to close trays and swipe between Moments tabs, built with pointer events and the existing `spring.ts`, 1:1 with the finger and interruptible.

**Not recommended:** a new ICE pool, Speculation Rules, `interpolate-size`, scroll-driven animations, Early Hints, an earlier AudioContext.

### Open questions for the owner

- **Update policy:** is it acceptable that a player in a call sees "update ready" and gets it after the call? (Needed for step 2.)
- **Server change window:** can chat get a `cid` field on both servers in one release? (Step 4.)
- **Devices:** what iOS version do the club iPhones run? If many are below 18, View Transitions and the switch haptic do nothing there and the plain swap is what they see (the code already falls back).

---

## 9. What I could not verify

- MDN per-browser tables did not render in my fetches, so some version numbers (modulepreload, `scheduler.yield` on MDN, Safari `dvh`) are missing.
- Safari support for the `microphone` permission name, the `interactive-widget` viewport key, and `touch-action: manipulation` today.
- Persistence of the mic permission on iOS Home Screen apps; AudioContext on a locked screen.
- bfcache with WebRTC; 148 vs 149 for the WebSocket change.
- Whether 103 Early Hints apply to Workers static assets; whether `_headers` can carry `Link`.
- The Firefox version for `@starting-style` and current `interpolate-size` status in Safari/Firefox.
- A Durable Object cold-start figure.
- No WebKit source for the "16 px inputs" rule; the 2020 WebKit statement on Home Screen storage may be out of date.
- I ran no benchmarks. All "gain" statements come from the cited pages or are reasoned from the code and are marked as such.
