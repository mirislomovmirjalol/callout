# Highlights from past matches, through a Steam or FACEIT link

Research note, 2026-12-20. Question from the owner: players do not want live recording or the live CS2 connection; they would rather **link a Steam or FACEIT account and get highlights from previous matches**. What is possible, what does it cost, and what is the smallest thing worth building?

**How to read the tags.** `[verified]` = a page I read says it (link given). `[summary]` = I only had a model summary of a long page. `[community]` = a community project or secondary site says it, not Valve or FACEIT. `[not verified]` = I could not confirm it from a source. Many official pages blocked or truncated my fetches (Valve's developer wiki and FACEIT's terms returned HTTP 403), so the list of "not verified" items is long on purpose. **Nothing here was tested with a real account, a real demo or a real API key.**

---

## 0. The short answer

1. **Steam path (Premier / Competitive).** The Steam Web API only gives you the *next share code* of a player. A share code is not a demo. To turn a share code into a demo file you need a **Steam account logged in to the CS2 Game Coordinator** (that is how CS Demo Manager does it, using the user's own Steam client). That means a **bot account** for a server, and the main Node library for it has an open April 2026 issue where match lists come back empty. **Treat the Steam path as a spike, not a plan.**
2. **FACEIT path.** The free Data API gives match history and per-match stats from a developer key. It also shows a `demo_url`, but downloading the demo needs the separate **Downloads API, and FACEIT currently says the application form is closed**. So FACEIT today = **stats-based highlights only, no demo**.
3. **No demo is needed for a first version of highlights** if FACEIT's stats include multi-kill counts (aces, 4-kills, 3-kills). I could not confirm the exact stat names from the docs (the schema leaves them open), so **one live call with a free key settles it**.
4. **Parsing a demo does not need a server.** A fork of `demoparser2` compiled to WASM already parses a demo **entirely in the browser** and draws a 2D radar replay (`cs2-replays.pages.dev`). So the free path is "get the demo file on the player's PC, parse it there".
5. **Video clips** (like Allstar) need CS2 itself to render, so they cost GPU machines. Not a free slice.
6. **Hosting.** A free-plan Cloudflare Worker cannot parse demos (10 ms CPU, 128 MB memory) but **can stream-proxy** a file because waiting on the network does not count as CPU. Cloudflare Containers need the $5/month Paid plan. Several "free" hosts turned out not to be free for this job (details in section 7).
7. **Existing services.** Leetify has a public API since July 2025, but since January 2026 it returns data **only for people registered at Leetify**, with attribution and cache rules. Allstar has no public API that I found.

**Cheapest slice worth building first (details in section 9):** *Match cards from FACEIT stats + a "drop your demo" page that parses in the browser.* Zero servers to run, zero cost, one free FACEIT key. The Steam link comes after a one-week spike on the Game Coordinator.

---

## 1. What the player has to give, per path

| Path | The player gives | We hold | Notes |
|---|---|---|---|
| **Steam, via match history** | Their SteamID64 (Steam sign-in or typed), a **match-history authentication code** they generate on a Steam help page, and **one known match share code** from CS2 (Watch → Your Matches → copy share code). | Steam Web API key (ours), their auth code (secret) | Per Leetify's onboarding: "Log in to Steam … generate [the code] from that page"; after one valid share code "Leetify then will fetch all subsequent matches automatically" [Leetify onboarding](https://leetify.com/home/onboarding) `[community: a third party describing Valve's flow]`. Valve's wiki says users can revoke codes and should not approve untrusted sites ([Valve wiki, read only through a search summary; direct fetch gave 403](https://developer.valvesoftware.com/wiki/Counter-Strike:_Global_Offensive_Access_Match_History)). |
| **FACEIT, stats only** | Their FACEIT nickname (public data). No login. | A FACEIT server-side API key | The Data API gives "all publicly available information on faceit.com" ([FACEIT docs](https://docs.faceit.com/docs/data-api/)) `[verified]`. |
| **FACEIT, with login** | "Sign in with FACEIT" (OAuth2). | A FACEIT OAuth client id + secret | **FACEIT Connect**: "account linking and Single Sign On … based on the OAuth2 standard", Authorization Code with PKCE, set up in App Studio, scopes supported `email`, `membership`, `openid`, `profile` ([docs](https://docs.faceit.com/getting-started/authentication/oauth2), [discovery document](https://api.faceit.com/auth/v1/openid_configuration)) `[verified]`. A login only proves *who they are*; the match history is public anyway, so login is optional. |
| **Either, demo drop** | Their own demo file (`.dem`) from their PC. | nothing | See section 3.4. |

The repo already has the plumbing for account linking in `cloud/src/api/` (Telegram, Google, username + password), and **Steam sign-in is a stub that returns 501** (`cloud/src/api/oidc.rs:176`). A Steam sign-in would give the SteamID64 (Steam's OpenID 2.0 flow; I did not read Valve's page for it `[not verified here]`).

---

## 2. CS2 match history through the Steam Web API

**What the call is.** `GET https://api.steampowered.com/ICSGOPlayers_730/GetNextMatchSharingCode/v1/` with `steamid` (uint64, "The SteamID of the user"), `steamidkey` ("Authentication obtained from the SteamID"), `knowncode` ("Previously known match sharing code obtained from the SteamID"), all required ([xpaw's Steam API list](https://steamapi.xpaw.me/ICSGOPlayers_730)) `[verified]`. That page marks the method **UNDOCUMENTED** and lists no response fields; the site's author says "I do not know how they work".

**What the status codes mean.** Generic Web API codes: 400 missing/incorrect parameters, 401 invalid or missing API key, 403 key lacks permission, **429 "you are being rate limited"** ([xpaw](https://steamapi.xpaw.me/)) `[verified]`. From Valve's wiki, via a search summary only: 403 when the `steamidkey` is not valid, **412 Precondition Failed when the share code is invalid or does not belong to the user** `[summary]`. The meaning of the value that says "no newer match" (`n/a`) and the HTTP 202 case: `[not verified]`.

**Rate limits.** Valve's terms: "limited to one hundred thousand (100,000) calls to the Steam Web API per day" ([Steam Web API terms](https://steamcommunity.com/dev/apiterms)) `[verified]`. xpaw: "Many API methods have undocumented rate limits", shown as HTTP 429 `[verified]`. Per-method limit for this call: `[not verified]`.

**Terms of use** (same page, `[verified]`): keep the key confidential and do not share it; "only retrieve Steam Data about a Steam end user as requested by the end user"; do not build anything that gives "an unfair competitive advantage when playing multiplayer versions of any Steam game"; no unsolicited marketing; "Valve may change, suspend or discontinue the Steam Web API at any time … without notice". The terms are dated July 2010. They cover the Web API, **not** the Game Coordinator.

**Which matches are covered.** The in-game share code comes from Watch → Your Matches ([csstats.gg](https://csstats.gg) says in-game "you're only able to see your past 8 matches unless you downloaded the demo" `[community]`). That list contains matchmaking games; whether *Premier* and *Competitive* are both covered by the Web API call: `[not verified]`. Secondary sites say Premier history is also visible on the Steam website when signed in `[community]`.

**What you get at the end of this path:** a list of share codes (match ids). **Not** kills, rounds or a demo. For those you need section 3.

**Steam key requirements.** A Steam Web API key is created at `steamcommunity.com/dev/apikey` (that page needs sign-in, I could not read it). Whether a **limited account** (one that never spent $5) can create a key: `[not verified]`; Valve's limited-account help page returned only navigation text.

---

## 3. From a share code to a demo file

### 3.1 It needs the Game Coordinator

- A share code decodes to `matchId`, `reservationId` (also called `outcomeId`) and `tvPort` ([csgo-sharecode](https://github.com/akiver/csgo-sharecode)) `[verified]`.
- To fetch a match's data, `node-globaloffensive` has `requestGame(shareCodeOrDetails)`: "Either a share code as a string, or an object containing properties `matchId`, `outcomeId`, `token`" (v2.2.0+), and you "listen for the `matchList` event" ([README](https://raw.githubusercontent.com/DoctorMcKay/node-globaloffensive/master/README.md)) `[verified]`. It needs `steam-user` v4.2.0+ and Node 14+, and the GC connection starts by launching the game via the client: `client.gamesPlayed([730])` `[verified]`. The README describes the module as "to connect to and interact with the CS2 game coordinator. Mostly used to get item data", and says of `matchList`: "the exact behavior is unknown" `[verified]`.
- **Open problem:** issue **#121, opened 2026-04-25**: "matchList is returned successfully, but the matches array is empty"; "every match entry is empty"; no maintainer reply visible ([issues](https://github.com/DoctorMcKay/node-globaloffensive/issues)) `[verified: title and body of an open issue; I did not read the thread or the closed issues]`. A fork, `nombersDev/node-cs2`, has 2 stars and the same README `[verified]`. I could not tell whether the library works for CS2 matches today. **A one-day spike with a real share code answers this.**
- **Where the demo URL lives.** The protobuf `CDataGCCStrike15_v2_MatchInfo` has `repeated CMsgGCCStrike15_v2_MatchmakingServerRoundStats roundstatsall = 5`, and that round-stats message has `optional string map = 3` ([SteamDatabase protobufs](https://raw.githubusercontent.com/SteamDatabase/Protobufs/master/csgo/cstrike15_gcmessages.proto)) `[verified]`. **There is no field named for a demo URL.** That the replay URL is the `map` string of the last `roundstatsall` entry is what community tools did in the CS:GO era `[community, not verified for CS2 today]`. The scheme (`http://` or `https://`), the host pattern, and the file extension of Valve's replay files: `[not verified]`. The one hint I have: the in-browser viewer accepts `.dem` and `.dem.bz2` files ([cs2-replays](https://cs2-replays.pages.dev/about/)) `[verified]`, which suggests `.bz2` is common.

> **Why the scheme matters.** If Valve's replay URL is plain `http://`, an `https://` page cannot fetch it from the browser at all (mixed content), whatever the CORS headers are. Either way a proxy is needed. I could not confirm either property.

### 3.2 What CS Demo Manager tells us (the best evidence of how it works)

[CS Demo Manager](https://github.com/akiver/cs-demo-manager) (MIT, 2.1k stars) is a desktop app that downloads and analyses demos. Its docs ([downloads](https://cs-demo-manager.com/docs/guides/downloads), [demos analysis](https://cs-demo-manager.com/docs/guides/demos-analysis)) `[verified]` say:
- Valve downloads go through the **Steam Game Coordinator**; they need Steam running and connected to the user's account, and "CS2 will be briefly launched in the background".
- "**Only the last 8 matches** are available because the Steam Game Coordinator only provides this data."
- "The demo's download link for a match expires **1 month** after the match ends." ("usually expire after around one month.")
- It accepts a pasted share code ("Pending Downloads → Share Code → paste → Download").
- "CS:DM does not — and will never — ask for your Steam credentials."
- It can also download FACEIT demos, and archives (zip, gz, bz2, zst) can be auto-extracted.
- I did not find a "highlights" feature in it. Its "match" view has players, teams, positions and stats.

**What this means for Callout:** the *user's own* Steam client can do the GC step. A **web app on a club PC cannot** (no Steam login to our page, and apps are blocked or unwanted in clubs, see the owner's notes). So a web product has two options: (a) a **bot account** on our side, or (b) the player downloads the demo in CS2 and drops the file into our page.

### 3.3 Bot account: what we do not know

- **Terms and bans.** Whether Valve allows a third-party program to log a normal Steam account into the CS2 GC, what happens to the account (ban risk, rate limits on logins and GC requests): `[not verified]`. I found no Valve page on it. The Steam Web API terms do not cover it.
- **Account requirements** (must it own CS2, Prime status, limited account rules): `[not verified]`.
- **Does the bot need to be friends with the player, or can it request any share code?** `[not verified]`. The README's `requestGame` takes only the code or its parts.
- **Load.** One bot, one match at a time, probably fine for a few hundred matches a day; real limits `[not verified]`.
- **Size and CORS.** The brief says "about 100 MB"; I found **no source for a CS2 demo size** `[not verified]`. CORS headers on Valve's replay servers: `[not verified]`.

### 3.4 No bot: the player drops the demo file

In CS2, Watch → Your Matches lists the last matches with a download button (a client feature; I found it described by CS Demo Manager and csstats.gg, not on a Valve page `[community]`). The file lands on the player's disk. They drag it onto our page. This is exactly what `cs2-replays.pages.dev` does for free: "a local demo is parsed entirely in your browser with nothing uploaded", accepts `.dem` and `.dem.bz2`, runs a Rust crate forked from demoparser2 compiled to WASM inside a Web Worker, draws a Canvas 2D radar at full 64-tick resolution, and its Share button uploads "the parsed replay data (not the raw .dem)" ([About](https://cs2-replays.pages.dev/about/)) `[verified]`. I could not find its source repository or licence `[not verified]`.

**Club PC caveat.** In a club the PC may be wiped on reboot or shared. The demo is only on disk if the player downloaded it on that PC. This is a product question for the owner (do players play on the same PC each day?).

---

## 4. FACEIT

### 4.1 Data API (free, key)

- **Base URL** `https://open.faceit.com/data/v4`, header `Authorization: Bearer <api_key>` ([docs](https://docs.faceit.com/docs/data-api/)). Keys are created in an app's "API Keys" panel in the Developer Portal (App Studio) ([API keys](https://docs.faceit.com/getting-started/authentication/api-keys)). **Server-side** keys are for apps whose code is not exposed; **client-side** keys "can be copied by others" (restrictions can be set in App Studio). Use a server-side key in the Worker `[verified]`.
- **Endpoints that matter.** I downloaded the public OpenAPI file ([swagger.json](https://open.faceit.com/data/v4/docs/swagger.json)) and listed its paths `[verified]`: `GET /players` (query parameters `nickname`, `game`, `game_player_id`), `GET /players/{player_id}`, `GET /players/{player_id}/history` (`game`, `from`, `to`, `offset`, `limit`), `GET /players/{player_id}/games/{game_id}/stats`, `GET /players/{player_id}/stats/{game_id}`, `GET /matches/{match_id}`, `GET /matches/{match_id}/stats`. The docs page says `from` defaults to "1 month ago if not specified" `[summary]`.
- **Nickname lookup exists, so no login is needed.** `GET /players?nickname=<name>` returns the player's details including the id; `GET /players?game=cs2&game_player_id=<steam64>` is the same lookup from a Steam id (the schema names the parameters; I did **not** call it, so the exact response shape and whether `game` must be `cs2` are `[not verified]`).
- **Rate limits.** "No numbers found": the reference only lists a `429 Too many requests` response `[verified]`.
- **Terms.** The terms page returned HTTP 403 to my fetch; commercial use, storage and attribution rules are `[not verified]`. Read them in a browser before launch.

### 4.2 Match stats and multi-kills

The OpenAPI schema types the per-player statistics (`player_stats`) as **an object with arbitrary keys** (`"type": "object", "additionalProperties": {}`), under `MatchStats.rounds[].teams[].players[]`; the per-match list from `/players/{id}/games/{game_id}/stats` is also an untyped `stats` object `[verified in the file]`. None of "Triple Kills", "Quadro Kills", "Penta Kills", "MVPs", "K/D Ratio", "Headshots %", "ADR", "Clutch" appear in the schema, so **the docs do not promise them** `[verified absence in the schema]`. Community projects use such keys in responses `[community, from memory, not read]`. **Action: one `curl` with a free key on one real match settles it.** If multi-kill counts are there, "highlights" (an ace in round-unknown, a 4k, a high-MVP game) are possible from stats alone, with no demo.

### 4.3 Demos on FACEIT

- The match object has `demo_url`, an array of strings ([OpenAPI](https://open.faceit.com/data/v4/docs/swagger.json)) `[verified]`. These are **private cloud URLs**: "Downloadable content on FACEIT's Cloud infrastructure is private by default and can only be accessed with a signed URL."
- The **Downloads API**: `POST /download/v2/demos/download` with `{"resource_url": "<cloud url>"}` returns `{"payload": {"download_url": "<signed_url>"}}`; it "requires authentication with an exclusive Access Token that has a Downloads API scope", **and the guide says: "We're reviewing how third-party access to FACEIT APIs is managed"; the application form is closed; pending applications are on hold** ([Download API guide](https://docs.faceit.com/getting-started/Guides/download-api)) `[verified]`. So **a new app cannot get demo downloads today.** Signed-URL lifetime: `[not stated]`.
- Demo format: the guide's example URL ends `.dem.gz` (`https://demos.faceit.com/csgo/...dem.gz`) `[verified: one example]`. A `.gz` file can be unpacked in the browser with the native `DecompressionStream('gzip')` (a web standard; I did not read a support page in this session `[not verified here]`). `.bz2` has no native decoder, so it needs a small JS/WASM library (the in-browser viewer does this).
- A "Match Demo Ready" webhook exists (same guide).
- **Leetify side door** (not for us): Leetify has an endpoint that accepts a presigned FACEIT demo URL and returns a match report ([Leetify blog, 2025-08-04](https://leetify.com/blog/faceit-demo-upload-api/)) `[verified]`.
- **Workaround today:** the player downloads the demo from the FACEIT match page themselves and drops it into our page (section 3.4).

---

## 5. Demo parsers

| Parser | Language | Licence | CS2 | Speed (as stated by its own README) | Runs in a browser? | Notes |
|---|---|---|---|---|---|---|
| [demoparser2](https://github.com/LaihoE/demoparser) (LaihoE) | Rust core; Python, JS (`@laihoe/demoparser2`), WASM (`demoparser2`) | MIT | "a replay parser for Counter-Strike 2" | 50 demos / 4.6 GB: **6.14 s on a 12-core Ryzen 5900X (749 MB/s), 14.00 s on a 4-core laptop i5-1335G7 (328 MB/s)**; "Python/JS are roughly as fast" | **Yes**, the README lists a WASM package; the live proof is cs2-replays (a fork) | Query-style API (`parse_event`, `parse_ticks`): per-tick player x/y/z, health, angles, round state. No tagged releases on the page; 756 stars. I could not open the npm pages (403), so the WASM package's size and version are `[not verified]`. |
| [demoinfocs-golang](https://github.com/markus-wa/demoinfocs-golang) (markus-wa) | Go | MIT | v5+ is CS2-only; current v6 | "~25 min of gameplay per second" for one 85,000-frame demo on a **2016 i7-6700K** (0.89 s); 8 in parallel 2.06 s. Demo size not stated. | README lists "JavaScript (browser / Node.js) support via WebAssembly"; the demoinfocs-wasm repo linked from the README is an example, 13 stars, **likely stale for CS2** `[not verified]` | Events: kills (with headshot and wallbang flags), shots, round start/end, footsteps, grenade trajectories, game state, chat; per-tick positions via entity access, not listed as a feature. README says it needs a very new Go version (as reported: 1.27). |
| [cs-demo-analyzer](https://github.com/akiver/cs-demo-analyzer) (akiver) | Go CLI `csda` (+ Node wrapper that calls the Go binary) | MIT | Yes | not stated | No | Output `csv`/`json`/`csdm`, `-positions` flag. |
| [awpy](https://github.com/pnxenopoulos/awpy) (pnxenopoulos) | Python on a Rust parser (PyO3, Polars) | MIT | CS2 only | not published in what I read | No | Rich events: rounds, kills, damages, bomb, grenades, flashes, shots, economy; **KAST, ADR**; per-tick snapshots. Python 3.11+. |
| [source2-demo](https://github.com/Rupas1k/source2-demo) | Rust | not read | Dota 2, Deadlock, CS2 | not read | README says it can build for WASM (mimalloc may need disabling) `[summary]` | A library, not a ready CS2 highlights tool. |
| [csgo viewer](https://github.com/shuji-koike/csgo) | Go → WASM | not read | "limited and experimental" for CS2 | — | Yes | A UI reference. `[summary]` |
| [CS Demo Manager](https://github.com/akiver/cs-demo-manager) | desktop app | MIT | Yes | — | No | A product, not a library. |

**Maturity read.** demoparser2 and demoinfocs-golang are the two serious, actively used options; awpy is for data analysis in Python. **Only demoparser2 has a working in-browser product proving the WASM route** (cs2-replays). Whether that product's fork is open source: `[not verified]`; the upstream README lists a WASM npm package `[verified listing, not tested]`.

**Can the phone parse?** Possible in theory (WASM runs on iOS Safari) but a 100 MB-class file in a phone tab risks running out of memory; I found **no source for iOS Safari's tab memory limit**, so treat it as unsafe `[not verified]`. **Recommended split:** parse on the club PC in Chrome, send the phone only the small result (a few kB of JSON).

**Matchmaking demo detail.** For official matchmaking demos, chat is encrypted and demoinfocs needs a decryption key for chat (`NetMessageDecryptionKey`) `[summary via search]`. Not needed for kills and positions.

---

## 6. What "highlights" can mean without running the game

All of these come from a parsed demo (or, for the first group, from FACEIT stats alone):

| Highlight | Source of truth | Cost / effort | Looks like |
|---|---|---|---|
| **Stat cards**: K/D, ADR, headshot %, MVPs, 3k/4k/5k counts per match | FACEIT stats (if the keys exist); demo parse (awpy lists KAST, ADR) | Lowest | A card per match in Moments |
| **Multi-kills per round** (double, triple, quad, ace) | Kill events with round and time (demoinfocs: kills with headshot and wallbang flags) | Low | "Ace on Mirage, round 14" |
| **Clutches** (1vX won) | Alive counts at the time of each kill, round winner | Low-medium: rule on events | "1v3 clutch" |
| **Entry kills / opening duels** | First kill of a round, with the side | Low | "Opened 7 of 12 rounds" |
| **Special kills** (headshot, wallbang flags are in demoinfocs; through smoke, noscope, flick need extra rules and aim angles `[not verified as built-in]`) | kill event flags + tick data | Medium | tags on kills |
| **Kill feed** per round | kill events | Low | text list |
| **2D radar replay** of a round or a kill | per-tick x/y positions at up to 64 tick (cs2-replays draws at "full 64-tick resolution") | Medium: **the app already has the radar images and map data**: `web/public/radar/*.webp` (about 20 maps) and `web/src/deck/maps/` (map calibration) used by the squad map `web/src/deck/SquadMap.tsx` | A canvas replay on the phone |
| **Video clip** of a kill, in game graphics | needs CS2 to play the demo and a recorder | **High** (see below) | MP4 |

**Video, how services do it.** Allstar says: "Get your own in-game highlights, magically out of thin air" ([allstar.gg](https://allstar.gg/)) `[verified: tagline only]`. Its help says clips usually appear about 30 minutes after a match ([Allstar help](https://help.allstar.gg/hc/en-us/articles/17552790931735-CS2-FAQ)) `[summary]`, and a competitor's comparison page claims Allstar renders from "demos and game data in the cloud" instead of recording on your PC ([Eklipse comparison](https://eklipse.gg/compare/allstar-alternatives/)) `[community, a competitor's claim]`. I found no Allstar technical page. Leetify, which used Allstar for clips, said in 2026 it moved to another provider, **Dinkem** ([Leetify, 2026-07-30](https://leetify.com/blog/highlights-provider-change/), [2026-12-01](https://leetify.com/blog/highlights-storage/)) `[verified: Leetify's account]`. **Reasoning (mine, not sourced):** rendering a kill as video means running the game client with a GPU per clip (or a farm), plus video encoding, storage and delivery. There is no free tier of that, and it is far beyond a small project. Do not build it. If clips are wanted, **link to a service** or let the player use their own recorder (Callout already has live screen clips for people who want them: `web/src/lib/clips*.ts`).

---

## 7. Hosting a download-and-parse job

Assume (not sourced) a demo of tens to a few hundred MB. The first job is to **move the bytes**, the second to **parse**.

### 7.1 Cloudflare (the stack already in use)

| What | Limit | Source |
|---|---|---|
| Worker CPU per request | **Free 10 ms**; Paid default 30 s, max 5 min | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) `[verified]` |
| Worker memory | **128 MB per isolate** (Free and Paid) | same |
| Subrequests | Free 50, Paid 10,000 | same |
| Duration of an HTTP request | no hard limit while the client stays connected | same |
| Response body size | "Cloudflare does not enforce response body size limits" | same |
| Network wait | "does **not** count toward CPU time" | same |
| Buffering | docs recommend streaming (`TransformStream`); buffering a body bigger than memory errors with "Memory limit would be exceeded before EOF" | same |
| Request body (upload) | Free and Pro plan **domains**: 100 MB | same |
| Durable Object CPU | 30 s per event by default, up to 5 min; memory 128 MB | [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [pricing](https://developers.cloudflare.com/workers/platform/pricing/) `[verified]` |
| DO SQLite storage | Free plan: 5 GB account total, 1 GB per object (FAQ wording) | DO limits `[verified]` |
| Workers Paid | **$5/month** minimum; 10 M requests + 30 M CPU-ms included | pricing `[verified]` |
| Containers | **Workers Paid only**. Instances: `lite` 1/16 vCPU 256 MiB; `basic` 1/4 vCPU 1 GiB; `standard-1` 1/2 vCPU 4 GiB; `standard-2` 1 vCPU 6 GiB; `standard-3` 2 vCPU 8 GiB; `standard-4` 4 vCPU 12 GiB. Included monthly: 25 GiB-hours memory, 375 vCPU-minutes, 200 GB-hours disk. Overage: $0.0000025/GiB-s memory, $0.000020/vCPU-s CPU, $0.00000007/GB-s disk | [Containers](https://developers.cloudflare.com/containers/), [limits](https://developers.cloudflare.com/containers/platform/limits/) `[verified]` |
| R2 | free 10 GB-month, 1 M Class A, 10 M Class B operations per month; **egress free**; $0.0185/GB-month after (rising from $0.015 for new subscribers in 2027, see page); single upload up to 5 GiB | [R2 pricing](https://developers.cloudflare.com/r2/pricing/) `[verified]` |
| Queues / Workflows (free) | Queues 10,000 operations/day; Workflows free: 10 ms compute per step | pricing/limits pages `[verified]` |

**What follows (my reasoning from those limits):**
- **Parsing inside a Worker or Durable Object is out.** Free CPU is 10 ms. Even on Paid, memory is 128 MB and the WASM parsers take the file as a byte buffer (`[not verified]` that they cannot stream). A multi-hundred-MB demo does not fit.
- **A Worker as a streaming proxy is fine** (no CPU while waiting, no body size limit, stream don't buffer). It solves CORS and mixed content (the browser talks to our origin, our Worker talks to Valve or FACEIT). It must only allow known demo hosts (otherwise it is an open proxy / SSRF). Whether a pure pipe of ~100 MB stays inside the 10 ms Free CPU budget in practice: `[not verified, test it]`.
- **Containers** can parse: a `standard-1` (1/2 vCPU, 4 GiB) for **10 s** uses 40 GiB-s + 5 vCPU-s. At the overage prices that is about **$0.0002**; the included allowance (25 GiB-hours = 90,000 GiB-s; 375 vCPU-min = 22,500 vCPU-s) covers on the order of **2,000+ such jobs a month** before any overage. *The 10 s per job is an assumption: demoparser2 reports 328 MB/s on a 4-core laptop, a half-vCPU container will be slower, and download time is mostly waiting.* Container cold start time: `[not verified]`. You still pay the $5 Paid plan.
- **R2** is a good home for parsed results and (briefly) demos: free tier and free egress. Parsed results are tiny (kB) and fit in **D1**, which the account system already uses (`cloud/wrangler.toml`).
- **Do not store raw demos** unless needed. The Steam API terms say to retrieve a user's data "as requested by the end user".

### 7.2 Other hosts (official numbers; all `[verified]` from the pages named)

| Host | Free allowance | Fit for this job |
|---|---|---|
| [Google Cloud Run](https://cloud.google.com/run/pricing), [quotas](https://docs.cloud.google.com/run/quotas) | Request-based billing: 180,000 vCPU-s, 360,000 GiB-s, 2 M requests per month. Instance-based: 240,000 vCPU-s, 450,000 GiB-s. Request timeout up to **60 min**, up to 32 GiB memory, HTTP/1 request/response limit 32 MiB each (none on HTTP/2) | **Best fit for a parse job**: scale to zero, big memory, long timeout. Whether a card is needed for the free tier: `[not verified]`. A Steam bot that must stay logged in does not fit request-based billing. |
| [Fly.io](https://docs.fly.io/about/pricing) | "$1 of credit to start", then "$5 of usage every month once you add a card"; up to 3 machines on the free plan; `shared-cpu-1x` 256 MB = **$2.19/month**; **a card is required for most orgs** | Good for a tiny always-on bot; 256 MB is too small to parse a demo. |
| [Hugging Face Spaces](https://huggingface.co/docs/hub/spaces-overview) | CPU Basic 2 vCPU / 16 GB is free hardware, **but Docker and Gradio Spaces "require a paid plan to create: PRO for personal accounts"**; only static Spaces are free for everyone; outbound only on ports 80, 443, 8080 | **Not free for this.** |
| [Render free](https://render.com/docs/free) | 512 MB RAM, **spins down after 15 min**, 750 h/month, ephemeral disk, "do not use for production" | Too small, and cold starts. |
| [Railway](https://railway.com/pricing) | Free $0 with $5 monthly credit, 0.5 GB per service; services sleep without traffic | Too small. |
| [Deno Deploy](https://deno.com/deploy/pricing) | Free: 1 M requests, 10 h active CPU, 768 MB default memory | **Banner: "Deno Deploy will be sunset in April 2027"**. Skip. |
| [Vercel Hobby](https://vercel.com/docs/functions/limitations) | 300 s, 2 GB memory, **request body 4.5 MB, response 4.5 MB unless streamed** | Cannot carry a demo. |
| [Koyeb](https://www.koyeb.com/pricing) | no free web-service instance listed (only a small free Postgres) | skip |
| [GitHub Actions](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions) | Public repos: free standard runners. Private repos: **$12 of compute per month** on GitHub Free (not 2,000 minutes: Linux 2-core is $0.006/min, so $12 ≈ 2,000 minutes of that runner) | A batch option via `workflow_dispatch` (slow, not interactive; queue and terms not checked). |

**Oracle is excluded by the owner.** Netlify was not checked.

### 7.3 Client-side parsing (the free option)

The player's own PC does the work: download the demo (via our streaming proxy, or from their disk), unpack (`gz` native; `bz2` via a small library), run a **WASM parser in a Web Worker**, keep only a small result. Costs: **$0 for us**. Limits: needs a desktop Chrome with enough RAM; works for the "drop a file" flow today; the Steam fetch still needs a bot (3.3).

---

## 8. Existing services and APIs

| Service | Public API? | Terms I could read | Verdict for Callout |
|---|---|---|---|
| **Leetify** | **Yes.** Announced 2025-07-20: "Leetify finally has a Public API …" ([developer guidelines](https://leetify.com/blog/leetify-api-developer-guidelines/)). Docs are a Swagger UI at `api-public-docs.cs-prod.leetify.com` that my fetch could not read, so **endpoints, auth header and key process are `[not verified]`** (a community Rust client says keys come from `leetify.com/app/developer` `[community]`). | **Attribution** ("Data Provided by Leetify" logo linking to leetify.com); **no implied affiliation** (the name cannot be in your app's name); **show metrics unchanged**; "temporarily cache API responses up to **8 hours**", "may not use the API to build or keep historical records, archives or datasets"; Leetify "reserves the right to cancel, modify or change" the API. **Commercial use is not addressed.** **Since 2026-01-23: "Public API will return data **only for users registered to Leetify**"** ([blog](https://leetify.com/blog/privacy-updates-to-our-api-and-profiles/)). Their rate rule: HTTP 429 means "Wait 300 seconds" (documented on the FACEIT demo endpoint). | Useful **only for players who already use Leetify**, and not for building our own history. Optional later: a "Leetify profile" link. Do not depend on it. |
| **Allstar** | **None found.** Only the home page and help pages. | — | Not an integration target. Clips come "about 30 minutes after a match" and need an account link `[summary]`. |
| **Scope.gg, Skybox, Refrag, CSStats, Medal (CS2 developer page exists), Overwolf** | **Not checked.** I did not read a developer page for any of them. Search results show `scope.gg/guides/scope_clips_en` (clips guide) and `medal.tv/developer/cs2` (Medal's recorder SDK page), not opened. | `[not verified]` | If wanted, a separate small check. None is a free highlights API as far as I know. |
| **FACEIT** | Yes (Data API, section 4). | terms `[not verified]` (403) | The best free source of stats. |
| **Valve** | Web API (section 2) | Steam Web API terms | Share codes only. |

---

## 9. Recommendation

### 9.1 The cheapest slice worth building first

**"My matches": FACEIT stat cards + drop-a-demo, in the browser. No new server, $0.**

1. **FACEIT stats cards** (Worker route + Moments tab). The player types their FACEIT nickname. The Worker calls the Data API with a server-side key, caches the answer, and returns the last N CS2 matches with per-match stats. If the stats have multi-kill counts, show them as highlight cards ("Ace", "4K", "3K") and best MVP games. **Cost: $0, one free key.** *Gates (both cheap, both need only the free key):* (a) one `GET /players?nickname=…` call to confirm the lookup response (the endpoint exists in the OpenAPI file, so no login is needed), (b) one `/matches/{id}/stats` call to see whether multi-kill counts are in `player_stats`.
2. **Drop-a-demo page** (client side only). Player drops a `.dem` (or `.dem.gz`, `.dem.bz2`); a Web Worker with the **demoparser2 WASM** builds a small JSON: rounds, kills (with time, weapon, headshot, wallbang), multi-kills, clutches, entry kills, and the positions of the players around each highlight kill. Draw a **2D radar replay** with the radar images already in `web/public/radar/` and the map data in `web/src/deck/maps/`. Show the result on PC, and let the player send a link or the small JSON to the phone (the phone deck page already pairs with the PC, `web/src/deck/`). **Cost: $0.**
3. **Why this slice:** it needs **no Steam account, no bot, no Valve terms question, no hosting beyond what is deployed**, and it works for both FACEIT and Valve-matchmaking players (anyone can drop a demo). It also answers "is a 2D replay good enough for players?" before building heavier things.
4. **What it does not do:** "link your Steam account and see highlights appear by themselves". That needs section 3.3.

### 9.2 Next step, only after a one-week spike: Steam link

*Spike:* one throwaway Node script with `steam-user` + `globaloffensive` on a test Steam account, one real share code, goal: obtain a demo URL, check scheme, headers, CORS, size, expiry. This answers every `[not verified]` in section 3. If issue #121 blocks it, stop and look at how CS Demo Manager reads the data (its source is MIT) or use the demo-drop path only.

### 9.3 Architecture sketch

```
                       ┌───────────────────────────── Callout Worker (cloud/) ───────────────────────────┐
 Player (club PC,      │                                                                                  │
 Chrome)               │  /api/highlights/faceit?nick=…   ── Bearer FACEIT_KEY ──▶ open.faceit.com Data API│
   │                   │      └─ cache in D1 (a few hours)                                                 │
   │  nickname         │                                                                                  │
   ├───────────────────▶  /api/steam/link  (later)  ─ steamid + auth code + known code ─▶ Steam Web API    │
   │                   │      └─ cron: GetNextMatchSharingCode ─▶ share codes ─▶ queue                    │
   │                   │                                                                                  │
   │  drop .dem        │  /api/demo-proxy?u=…  (later, allow-list of hosts, streams, no buffering)        │
   │  (or fetched via  └──────────────────────────────────────────────────────────────────────────────────┘
   │   proxy)                                         ▲                                  │
   ▼                                                  │ share code                       │ demo bytes (stream)
 Web Worker in the page:                       ┌──────┴─────────────────┐                ▼
  gunzip / bunzip2 → demoparser2 WASM          │ Steam GC bot (later)   │          Valve / FACEIT demo host
  → highlights JSON (kB) → 2D radar replay     │ steam-user +           │
   │                                           │ globaloffensive,       │
   ▼                                           │ one account, always-on │
 phone (deck page) gets the JSON               └────────────────────────┘
```

Parsed results (kB) go to D1 under the player's account (`cloud/migrations/`); raw demos are not stored. If parsing on the player's PC is not acceptable, the same parser runs in a **Cloudflare Container** or **Cloud Run** job. That job **downloads the demo itself**, as a plain GET from the allow-listed host (or through the proxy), and writes the JSON to D1. It should not be sent the demo as a request body: Cloud Run's HTTP/1 request limit is 32 MiB (section 7.2) and Containers default to 100 MiB per outbound request body, both smaller than a large demo.

### 9.4 Keys and accounts the owner must create

| Item | Needed for | Cost | Status / risk |
|---|---|---|---|
| **FACEIT developer account + app + server-side API key** ([docs](https://docs.faceit.com/getting-started/authentication/api-keys)) | slice 1 | **Free** | Terms of use unread (403): read before launch |
| **FACEIT OAuth client** (FACEIT Connect: client id + secret, redirect URL) | only if a "Sign in with FACEIT" login is wanted | Free | Optional; the match data is public without it |
| **Steam Web API key** (`steamcommunity.com/dev/apikey`) | the Steam link (later) | Free | Limited-account rule `[not verified]`; terms: 100,000 calls/day, keep it secret, user-requested data only |
| **A dedicated Steam account for the Game Coordinator bot** | the Steam link (later) | **`[not verified]`**: I assumed CS2 is free to play, so $0, but I did not confirm what the account must own or spend | **ToS and ban risk `[not verified]`. Steam Guard / phone confirmation for the owner `[not verified]`: I did not read how Steam Guard behaves for a bot login.** Use a new account, never a personal one |
| **Cloudflare Workers Paid plan** | only if Containers are used | **$5/month** + tiny usage (about $0.0002 per 10 s job on `standard-1`, with a generous monthly allowance included) | Not needed for slice 1 |
| **R2 bucket** | only if raw demos or big results must be kept | Free tier 10 GB, free egress | Not needed for slice 1 |
| **Google Cloud project + billing account** | alternative to Containers | Free tier covers a small job; **card requirement `[not verified]`** | Only if not using Cloudflare |
| **Leetify API key** | optional | `[not verified]` | Attribution and caching rules apply; only for Leetify users |
| **A hosted copy of the demoparser2 WASM** | slice 2 | $0 (static file in `web/public/`) | **Licence is MIT upstream; the cs2-replays fork's licence is `[not verified]`**; build your own from upstream |

### 9.5 Open questions for the owner

- **How do your players play?** On the club PC every day, or a different one? (A demo on a wiped PC is lost; this decides whether "drop a demo" is realistic.)
- **How many play FACEIT and how many Premier/Competitive?** That decides which slice comes first. I assumed FACEIT is common in the region but have no source.
- **Is a bot account on Steam acceptable to you** (ban risk on that account, phone needed for Steam Guard)? If not, the Steam path is "drop the demo" only.
- **Do you want to ask Valve or FACEIT?** FACEIT support can say whether new Downloads API applications will reopen; there is no Valve contact I know of for the GC.

---

## 10. What I could not verify (one list)

- Valve's developer wiki and FACEIT's terms of use (both HTTP 403 to my fetches). Their content here comes from search summaries or third parties.
- Response fields of `GetNextMatchSharingCode`, the "no newer match" value, and whether Premier and Competitive are both covered.
- That the replay URL is `roundstatsall[last].map`, its scheme (`http`/`https`), host, file extension, CORS headers, typical **size** of a CS2 demo (the brief's "about 100 MB" is unsourced), and Valve's retention (the "1 month" and "last 8 matches" come from CS Demo Manager's docs, not Valve).
- GC account requirements, ToS position and ban behaviour; whether `node-globaloffensive` returns CS2 match data today (open issue #121).
- FACEIT stat key names for multi-kills; FACEIT rate limits; Downloads API signed-URL lifetime; whether the Downloads API will reopen.
- Whether the cs2-replays fork is open source, its licence, and the size/version of the demoparser2 WASM npm package.
- iOS Safari memory limits for WASM parsing of a big file; `DecompressionStream` support (not read in this session).
- Container cold start time; Cloud Run card requirement; Netlify; Scope.gg/Skybox/Refrag/Medal/Overwolf APIs; how Allstar renders its clips.
- Nothing was run: no API call, no parse, no benchmark by me.
