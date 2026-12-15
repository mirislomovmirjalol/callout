# Callout on Cloudflare Workers

The signaling server from `server/` (Go), rewritten in Rust with
[workers-rs](https://github.com/cloudflare/workers-rs). Voice still goes
peer to peer; this only does joining, presence, mute state, channels and
WebRTC signal relay, and serves the web app.

- `src/core.rs`: the protocol logic (a port of `hub.go`, `space.go`, `names.go`), pure Rust, unit-tested with `cargo test`. `src/core/tests.rs` ports the cases of `hub_test.go`.
- `src/space.rs`: one Durable Object per space, using the WebSocket Hibernation API. Members live in the socket attachments, the password and channel list in storage while the space has members. `{"t":"ping"}` is answered by the runtime without waking the object.
- `src/gateway.rs`: compatibility path for sockets opened without `?space=`.
- `src/ice.rs`: STUN plus an optional static TURN. TODO for Cloudflare Realtime TURN is in that file.
- `src/lib.rs`: routing (`/ws`, `/healthz`, `/download/*`, everything else from static assets).

## Differences from the Go server

- The web app opens `/ws?space=<space>` (one-line change in `web/src/lib/signaling.ts` and `session.ts`) so the socket can be routed to that space's object before any message arrives. Without `?space=` the Worker still works: it accepts the socket, waits for `join`, then relays to the object. That path cannot hibernate, so it is only for raw clients such as `e2e/channels.mjs`.
- A `join` whose space differs from `?space=` gets `bad_request`.
- No Cloudflare Realtime TURN yet (see `src/ice.rs`). The Go server's `CF_TURN_*` variables are ignored.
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
