# Callout on Cloudflare Workers

The signaling server from `server/` (Go), rewritten in Rust with
[workers-rs](https://github.com/cloudflare/workers-rs). Voice still goes
peer to peer; this only does joining, presence, mute state, channels and
WebRTC signal relay, and serves the web app.

- `src/core.rs`: the protocol logic (a port of `hub.go`, `space.go`, `names.go`), pure Rust, unit-tested with `cargo test`. `src/core/tests.rs` ports the cases of `hub_test.go`.
- `src/space.rs`: one Durable Object per space, using the WebSocket Hibernation API. Members live in the socket attachments, the password and channel list in storage while the space has members. `{"t":"ping"}` is answered by the runtime without waking the object.
- `src/gateway.rs`: compatibility path for sockets opened without `?space=`.
- `src/ice.rs`: STUN, an optional static TURN, and Cloudflare Realtime TURN when its two secrets are set.
- `src/lib.rs`: routing (`/ws`, `/healthz`, `/download/*`, everything else from static assets).

## Differences from the Go server

- The web app opens `/ws?space=<space>` (one-line change in `web/src/lib/signaling.ts` and `session.ts`) so the socket can be routed to that space's object before any message arrives. Without `?space=` the Worker still works: it accepts the socket, waits for `join`, then relays to the object. That path cannot hibernate, so it is only for raw clients such as `e2e/channels.mjs`.
- A `join` whose space differs from `?space=` gets `bad_request`.
- Cloudflare Realtime TURN uses `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (the Go server calls them `CF_TURN_*`). See "TURN relay" below.
- `/download/callout-ptt.exe` is served only if the file is in the build (`cloud/dist/download/`).
- Chat, soundboard, colours and rate limits follow `server/chat.go`. Chat history (last 50) and the id counter are stored in Durable Object storage (one write per chat message); rate-limit buckets live in the socket attachments.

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
