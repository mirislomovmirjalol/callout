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
- `src/api/`: accounts (see "Accounts" below). `src/hub.rs`: one Durable Object per user for friend presence, plus the QR sign-in sockets and rate limits. `src/perm.rs`: who may kick, lock, pass host, add a friend (pure, unit-tested).

## Differences from the Go server

- The web app opens `/ws?space=<space>` (one-line change in `web/src/lib/signaling.ts` and `session.ts`) so the socket can be routed to that space's object before any message arrives. Without `?space=` the Worker still works: it accepts the socket, waits for `join`, then relays to the object. That path cannot hibernate, so it is only for raw clients such as `e2e/channels.mjs`.
- A `join` whose space differs from `?space=` gets `bad_request`.
- Cloudflare Realtime TURN uses `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (the Go server calls them `CF_TURN_*`). See "TURN relay" below.
- `/download/callout-ptt.exe` is served only if the file is in the build (`cloud/dist/download/`).
- Chat, soundboard, colours and rate limits follow `server/chat.go`. Chat history (last 50) and the id counter are stored in Durable Object storage (one write per chat message); rate-limit buckets live in the socket attachments.

## Accounts

Accounts are optional. A guest joins any link with only a name; nothing below changes that. The web app asks `GET /api/config` once and hides every account control when it is not there (the Go server, or a Worker with no database).

- **Sign in.** A club PC shows a QR (`/q/<code>`, single use, 60 s, refreshed up to 9 times in 10 min) and a 2-digit number. A phone that is already signed in scans it, sees which browser and city asks, and has to tap the same number among three; a wrong tap burns the request. The PC then collects its session over `/api/qr/ws` (with a slow poll as fallback). A new user signs up on the phone in the same flow: sign in with a provider, then pick name, colour and glyph.
- **Providers.** Telegram and Google are OpenID Connect code flows with PKCE run by the Worker. Each is on only when both of its secrets are set, and its button is hidden otherwise. Steam is a stub (`501`). A test provider exists only in a build with `--features test-provider` *and* `ENV=dev` (`wrangler.test.toml`); it is never deployed.
- **Sessions.** The cookie holds 256 random bits, D1 holds only their SHA-256. Phone: HttpOnly, SameSite=Lax, Secure, 1 year, renewed at most once a day. Club PC: a browser-session cookie and a fixed 12 hours. `Devices` lists them and a phone can sign any of them out (the account socket of that device is closed too). Every state-changing route checks `Origin`.
- **Squads.** A permanent space (`sq-<id>`) with name, colour, glyph, channels, members and the last 200 chat lines; it survives when everyone leaves. Membership and the host role are read from D1 on every join and every host action, never from the socket. The host can kick, lock (nobody new, even with a link), pass host, and make invite links (7 days). Temporary link spaces are untouched.
- **Friends and presence.** Friends come from sharing a squad or from a friend link (`/f/<code>`). Presence (online, which squad) lives in Durable Objects and never in D1; Home shows friends online or in a squad, with a Join button for squads you are in. A user can appear offline.
- **D1 writes.** The free plan allows 100,000 row writes a day. Session renewals are one write a day per phone; multi-row changes use one `batch`; rate limits, presence, chat and QR sockets are Durable Object state, not D1; a daily cron deletes expired devices, login requests and challenges.

Migrations are in `migrations/` (`0001` accounts, `0002` squad look, `0003` user look).

## Deploy accounts (not done yet: nothing here has been run against a real account)

```sh
cd cloud
npx -y wrangler@4 d1 create callout                  # prints a database_id: paste it into wrangler.toml, replacing 0000...
npx -y wrangler@4 d1 migrations apply DB --remote     # applies migrations/0001..0003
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

Without the `secret put` lines the app deploys with accounts working but no sign-in method, so nobody can sign in: add at least one provider. Local checks:

```sh
source ~/.cargo/env && cargo test
npx -y wrangler@4 d1 migrations apply DB --local --config wrangler.test.toml --persist-to .wrangler-test-e2e
npx -y wrangler@4 dev --config wrangler.test.toml --persist-to .wrangler-test-e2e --port 8109   # needs worker-build on PATH
BASE_URL=http://localhost:8109 node ../e2e/accounts.mjs   # API plus real browsers; NO_UI=1 skips the browsers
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
