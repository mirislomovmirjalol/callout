# Architecture

Callout has three programs:

| Folder | What it is | Runs on |
|---|---|---|
| `server/` | Go signaling server. Serves the web app and introduces browsers to each other. | The host's computer |
| `web/` | React app. Captures, cleans up, sends and plays voice. | Every player's browser |
| `ptt-helper/` | Optional Go program that watches the push-to-talk key while a game has focus. | A player's Windows PC |

```
 browser A  <======= voice (WebRTC, peer to peer) =======>  browser B
     |                                                          |
     +---- WebSocket /ws ----> Callout server <---- /ws --------+
                          (who is here, offers, ICE)
```

The server never carries voice, so its location does not affect delay. If two networks
cannot reach each other directly, a TURN relay carries the voice (see the README).

## Words used in the code

- **Space**: what `/r/<name>` opens. Up to 40 people. It exists only in memory and disappears when the last person leaves.
- **Channel**: a group inside a space. Up to 10 people, who all hear each other. People in different channels are not connected.
- **Mesh**: every person in a channel has one direct connection to every other person.
- **Gate**: decides from moment to moment whether your mic is sent.
- **Club check**: measures the room and your voice, then sets the gate's threshold.

Some names still say "room" (the `/r/` link, `pages/Room.tsx`, `leaveRoom`); they mean a space.

## Server (`server/`)

| File | Job |
|---|---|
| `main.go` | Flags, routes, startup and shutdown |
| `hub.go` | Handles client messages: join, leave, move, create a channel, relay signals |
| `space.go` | Spaces, channels and their limits |
| `client.go` | One WebSocket connection and its send queue |
| `protocol.go` | Message types and error codes |
| `names.go` | Cleaning nicknames, making channel ids |
| `ice.go` | STUN and TURN servers given to browsers |
| `tunnel.go` | Runs `cloudflared` and prints the invite link |
| `web.go` | Serves the embedded web app and the helper download |
| `awake.go` | Stops a Mac from sleeping while hosting |

One mutex, `hub.mu`, guards all spaces. It is never held during network I/O: messages go into
a queue per client, and a client that cannot keep up is disconnected.

## Web app (`web/src/`)

| Folder | Job |
|---|---|
| `pages/` | Home, Lobby (join screen) and Room |
| `components/` | Feature components; `components/ui/` holds the shadcn primitives |
| `overlay/` | Small floating window that shows who is talking |
| `hooks/` | React hooks |
| `lib/` | Everything that is not UI |
| `../public/worklets/` | Audio code that runs on the audio thread |

Start with these files in `lib/`:

1. `session.ts` runs the call: joining, moving, muting and reacting to the server. `session-state.ts` holds its types, stores and pure helpers.
2. `signaling.ts` is the WebSocket with reconnect; `protocol.ts` has the message types.
3. `mesh.ts` keeps one `peer.ts` link per person.
4. `audio.ts` builds the mic chain; `playback.ts` plays the other people.
5. `settings.ts` is saved in the browser. `session.ts` listens to it and applies changes to the live call.

State lives in small stores (`store.ts`) outside React. Mic level has its own store, so a
moving meter does not re-render the page.

### What happens to your voice

```
mic -> noise suppression -> voice filter -> gate -> makeup gain -> limiter -> WebRTC
       (RNNoise / GTCRN)                  (gate.js)
```

Every step adds delay, so measure before adding buffering. `stats.ts` estimates the delay for
each person and the app shows it.

### Who calls whom

The person entering a channel sends offers to everyone already there. People who stay never
start, so two browsers cannot call each other at the same time.

## Build

`make build` runs three steps, in this order:

1. `ptt-helper/` becomes `callout-ptt.exe`, copied to `web/public/download/`.
2. `web/` is built into `server/dist/`.
3. `server/` embeds `server/dist/` and becomes a single binary, `./callout`.

`server/dist/.gitkeep` lets the server compile before the web app is built. Vite empties that
folder on every build and restores the file from `web/public/.gitkeep`, so keep both.
