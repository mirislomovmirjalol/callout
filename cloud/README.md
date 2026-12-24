# Callout on Cloudflare Workers

The signaling server from `server/` (Go), rewritten in Rust with
[workers-rs](https://github.com/cloudflare/workers-rs). Voice still goes
peer to peer; this only does joining, presence, mute state, channels and
WebRTC signal relay, and serves the web app.

- `src/core.rs`: the protocol logic (a port of `hub.go`, `space.go`, `names.go`), pure Rust, unit-tested with `cargo test`. `src/core/tests.rs` ports the cases of `hub_test.go`.
- `src/space.rs`: one Durable Object per space, using the WebSocket Hibernation API. Members live in the socket attachments, the password and channel list in storage while the space has members. `{"t":"ping"}` is answered by the runtime without waking the object.
- `src/gateway.rs`: compatibility path for sockets opened without `?space=`.
- `src/ice.rs`: STUN, an optional static TURN, and Cloudflare Realtime TURN when its two secrets are set.
- `src/lib.rs`: routing (`/ws`, `/healthz`, `/download/*`, `/api/*`, everything else from static assets).
- `src/api/`: accounts (see "Accounts" below). `src/hub.rs`: one Durable Object class for the small live jobs: friend presence (`user-<id>`), the QR sign-in sockets, rate limits and the password work (`pw-<username>`). `src/password.rs`: username and password rules, argon2id, the failure counter (pure, unit-tested). `src/perm.rs`: who may kick, lock, pass host, add a friend (pure, unit-tested).

## Differences from the Go server

- The web app opens `/ws?space=<space>` (one-line change in `web/src/lib/call/signaling.ts` and `session.ts`) so the socket can be routed to that space's object before any message arrives. Without `?space=` the Worker still works: it accepts the socket, waits for `join`, then relays to the object. That path cannot hibernate, so it is only for raw clients such as `e2e/channels.mjs`.
- A `join` whose space differs from `?space=` gets `bad_request`.
- Cloudflare Realtime TURN uses `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (the Go server calls them `CF_TURN_*`). See "TURN relay" below.
- `/download/callout-ptt.exe` is served only if the file is in the build (`cloud/dist/download/`).
- A new space has the Lobby only (same as the Go server); `team-1` and friends are made with `create_channel`. At the limit of 12 channels, empty made channels are reclaimed, and a squad room that empties keeps only its Lobby (`Space::tidy_empty` in `core.rs`).
- Chat, soundboard, colours and rate limits follow `server/chat.go`. Chat history (last 50) and the id counter are stored in Durable Object storage (one write per chat message); rate-limit buckets live in the socket attachments.

## Accounts

Accounts are optional. A guest joins any link with only a name; nothing below changes that. The web app asks `GET /api/config` once and hides every account control when it is not there (the Go server, or a Worker with no database).

- **Sign in.** A club PC shows a QR (`/q/<code>`, single use, 60 s, refreshed up to 9 times in 10 min) and a 2-digit number. A phone that is already signed in scans it, sees which browser and city asks, and has to tap the same number among three; a wrong tap burns the request. The PC then collects its session over `/api/qr/ws` (with a slow poll as fallback). A new user signs up on the phone in the same flow: sign in with a provider, then pick name, colour and glyph.
- **Username and password.** `POST /api/auth/password/{signup,login,change}`, no email and no provider keys needed, so this is the sign-in that works without any secrets. The password is hashed with argon2id (m=19456, t=2, p=1) and kept in `identities` (`provider='password'`, `provider_id` = the lower-case username). A free-plan Worker request has 10 ms of CPU, a Durable Object 30 s, so the hashing runs in the Hub object named `pw-<username>`: one object per name, so somebody guessing one name only ever waits on that name's object. That object also holds the name's failure counter in its own storage (8 wrong guesses, then one more every 2 minutes; an alarm deletes the stored count once it has drained, so names nobody owns leave nothing behind), handles one request at a time (parallel guesses cannot all pass the counter before the first failure is written), and checks an unknown name against a dummy hash so it costs the same and answers the same (`wrong_login`). Per address: 30 logins at once then one every 4 s, 10 sign-ups then one every 30 s, plus 200 sign-ups then one every 15 s for everybody. Locally a login takes about 25 ms. A password change signs every other device out and closes their account sockets. The password and the hash never appear in a URL, a log or a response.
- **Saved data.** `GET /api/data` and `PUT /api/data/:key` keep the keys `rooms`, `places` and `prefs` of a signed-in person (table `user_data`, at most 12 kB each, one D1 row write per save, 20 saves at once per person). `at` is the server's clock and only moves forward; a write must name the `at` it last saw (`base`) or gets `409 stale` with what is stored, decided by one `INSERT … ON CONFLICT DO UPDATE … WHERE at IS ?base RETURNING at`. `here` (in the `GET`) is the first 16 hex of SHA-256 over the user id and the visitor's network, so a page can tell "the club I was at before" without the server keeping any address.
- **Room names.** `POST/PUT /api/name` and `GET /api/name/:name` map a word (`billz`) to a room id, for 24 hours after the room's last use (table `room_names`, migration `0007`); the same routes are in the Go server. The six-digit codes (`/api/code`) still work for old clients. Rules and the reserved list: `docs/protocol.md`, "Room names".
- **Peek.** `GET /api/peek?rooms=a,b` tells the Home screen who is in up to 8 rooms. It asks each room's Space object, which answers from its open sockets only (an empty room is one call that touches no storage; a room with people reads its password flag once). Rooms with a password give only a count, squad rooms answer only to members (one D1 query for all of them), peers carry no ids.
- **Providers.** Telegram and Google are OpenID Connect code flows with PKCE run by the Worker. Each is on only when both of its secrets are set, and its button is hidden otherwise. Steam is a stub (`501`). A test provider exists only in a build with `--features test-provider` *and* `ENV=dev` (`wrangler.test.toml`); it is never deployed.
- **Sessions.** The cookie holds 256 random bits, D1 holds only their SHA-256. Phone: HttpOnly, SameSite=Lax, Secure, 1 year, renewed at most once a day. Club PC: a browser-session cookie and a fixed 12 hours. `Devices` lists them and a phone can sign any of them out (the account socket of that device is closed too). Every state-changing route checks `Origin`.
- **Squads.** A permanent space (`sq-<id>`) with name, colour, glyph, channels, members and the last 200 chat lines; it survives when everyone leaves, keeping its chat but only its Lobby (channels people made are dropped when it empties, so they cannot pile up). Membership and the host role are read from D1 on every join and every host action, never from the socket. The host can kick, lock (nobody new, even with a link), pass host, and make invite links (7 days). Temporary link spaces are untouched.
- **Friends and presence.** Friends come from sharing a squad or from a friend link (`/f/<code>`). Presence (online, which squad) lives in Durable Objects and never in D1; Home shows friends online or in a squad, with a Join button for squads you are in. A user can appear offline.
- **Hardening.** Every mutating route checks `Origin` (and the account sockets refuse a foreign one); request bodies are read as a capped stream (16 KiB, `Content-Length` checked first); JSON answers carry `no-store` and `nosniff`; every SQL value is a bound parameter (the only `format!` builds a list of `?` or names a constant column list); per-visitor limits count an IPv4 address as is and an IPv6 address by its /64. A wrong login and an unknown name are indistinguishable. Known trade-off: wrong guesses are counted per username, so anybody can keep one name's password login slowed down with a guess every two minutes; QR sign-in and signed-in devices are not affected.
- **D1 writes.** The free plan allows 100,000 row writes a day. Session renewals are one write a day per phone; multi-row changes use one `batch`; rate limits, presence, chat and QR sockets are Durable Object state, not D1; a daily cron deletes expired devices, login requests and challenges.

Migrations are in `migrations/` (`0001` accounts, `0002` squad look, `0003` user look, `0004` saved data).

## Deploy accounts (not done yet: nothing here has been run against a real account)

```sh
cd cloud
npx -y wrangler@4 d1 create callout                  # prints a database_id: paste it into wrangler.toml, replacing 0000...
npx -y wrangler@4 d1 migrations apply DB --remote     # applies migrations/0001..0005
# Optional providers. Redirect URIs to register: https://<your host>/api/auth/google/callback and /api/auth/telegram/callback
npx -y wrangler@4 secret put GOOGLE_CLIENT_ID
npx -y wrangler@4 secret put GOOGLE_CLIENT_SECRET
npx -y wrangler@4 secret put TELEGRAM_CLIENT_ID
npx -y wrangler@4 secret put TELEGRAM_CLIENT_SECRET
# Optional: extra pages allowed to call the API (comma separated origins), e.g. a custom domain
npx -y wrangler@4 secret put ALLOWED_ORIGINS
cd ../web && pnpm exec vite build --outDir ../cloud/dist --emptyOutDir
cd ../cloud && npx -y wrangler@4 deploy
```

Without the `secret put` lines the app still has username and password sign-in (no keys needed); the provider buttons are hidden until their secrets are set. Local checks:

```sh
source ~/.cargo/env && cargo test
npx -y wrangler@4 d1 migrations apply DB --local --config wrangler.test.toml --persist-to .wrangler-test-e2e
npx -y wrangler@4 dev --config wrangler.test.toml --persist-to .wrangler-test-e2e --port 8109   # needs worker-build on PATH
BASE_URL=http://localhost:8109 node ../e2e/accounts.mjs   # API plus real browsers; NO_UI=1 skips the browsers (and still covers password, data and peek)
```

## New-player step counts

`POST /api/count {step}` adds one to today's number for a step (`opened`, `shared`, `scanned`, `replay`, `back`). Each
device sends a step at most once a day (`web/src/lib/app/count.ts`); only the totals are kept, no id or IP. Read them:

```sh
npx -y wrangler@4 d1 execute DB --remote --command "SELECT day, step, n FROM counts ORDER BY day DESC, step"
```

## Build and run

```sh
rustup target add wasm32-unknown-unknown && cargo install worker-build
cd web && pnpm install --frozen-lockfile && pnpm exec vite build --outDir ../cloud/dist --emptyOutDir
cd ../cloud
cargo test
npx -y wrangler@4 dev --port 8106      # local
npx -y wrangler@4 deploy               # workers.dev, Worker name "callout"
BASE_URL=http://127.0.0.1:8106 node ../e2e/channels.mjs
```

Updates reach players through the service worker, never during a call. If a bad build is ever stuck on devices, the kill switch is a build with `CALLOUT_SW=kill`: see [docs/service-worker.md](../docs/service-worker.md).

## TURN relay (strict networks)

Without a relay, two players who are both behind strict NATs may not connect. Cloudflare Realtime TURN fixes that. It is optional and billed by Cloudflare (a free monthly allowance applies, check current pricing). Without the secrets below the Worker hands out STUN only.

1. In the Cloudflare dashboard open Realtime, then TURN Server, and choose Create. Give it a name. Copy the **TURN Key ID** and the **API Token** it shows (the token is shown once).
2. Set them as secrets on the Worker:

```sh
cd cloud
npx -y wrangler@4 secret put TURN_KEY_ID
npx -y wrangler@4 secret put TURN_KEY_API_TOKEN
```

3. Join a space and look at `iceServers` in the `welcome` message: besides STUN there is now a `turn:`/`turns:` entry with a username and credential.

The Worker asks Cloudflare for credentials valid for one hour and reuses them for five minutes per space. If Cloudflare cannot be reached it keeps the last credentials it had, or falls back to STUN. For local `wrangler dev`, put the two values in `cloud/.dev.vars` (do not commit it).
