# Callout

## What it is

Callout is a tiny voice chat for your CS2 squad (up to 10 people in a channel, 40 in a space). Open a link in your browser, type a nickname, press Join, and talk. Nothing to install for players.

## How it works

Voice goes directly from browser to browser. The host's Mac or PC only introduces people to each other (it never carries the voice). So the host's internet speed and location do not add latency. The host must keep Callout running, though, otherwise no new people can join.

## Quick start on Mac

```sh
brew install go node pnpm cloudflared
git clone https://github.com/mirislomovmirjalol/callout.git
cd callout
make start
```

The first run builds everything. When it finishes it prints a box with a link like `https://something.trycloudflare.com/r/squad`. Send that link to your friends. Any room name works: `/r/<name>`.

To run without the internet tunnel (same network only): `./scripts/start.sh --tunnel=false`, then open `http://127.0.0.1:8080/r/squad`.

## Hosting from a Windows PC

1. Install cloudflared: download the Windows installer from Cloudflare's cloudflared downloads page, or run `winget install --id Cloudflare.cloudflared`.
2. Get `callout-windows-amd64.exe`. Someone with a Mac builds it with `./scripts/build.sh`, and it lands in `release/`.
3. Double-click the `.exe` (or run it in a terminal). It prints the invite link, same as on Mac.

On Windows, turn off sleep in Power settings while hosting (the Mac version does this by itself).

## Using it at a game club

- Open the link in Chrome (or Edge). Nothing to install.
- Headphones are recommended, otherwise your mic picks up your friends and they hear an echo.
- Keep the tab open. It keeps working in the background while you play.

## Same network (LAN)

When you and a teammate are on the same local network (the same club, the same router), your voice can stay inside it and never touch the internet. That is the lowest latency you can get. Callout shows what it is using for each person: **LAN**, **Direct** or **Relay**, in the roster row, in the details panel and in the status line ("Connected · LAN").

- **LAN** means both browsers reached each other on private addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x, IPv6 fc00::/7 or fe80::/10, or a `.local` name). Nothing leaves the building.
- **Direct** means peer to peer over the internet (through your router's NAT). Fast, but it takes the long way round.
- **Relay** means a TURN server carries the voice. It always works, and it is the slowest.

You do not have to set anything up. Browsers try the local path first, and the link is picked automatically. The status line shows the worst route in your channel, so one Direct or Relay person is visible at a glance.

**Client isolation.** Some club Wi-Fi and some wired setups stop PCs from talking to each other ("AP isolation", "client isolation", per-port VLANs). Then the LAN path cannot work and Callout falls back to Direct (or Relay) by itself. This costs roughly 150-200 ms extra when the call starts (about 90 ms on the LAN against about 270 ms through the router in our test), and nothing after that. If everybody in the club shows Direct but you expected LAN, ask the staff to turn off client isolation for the gaming VLAN.

**Chrome and `.local` addresses.** Chrome hides your private IP behind a random `.local` name until you have allowed the microphone for the site. Callout asks for the microphone before it connects, so after you click Allow it uses the real address. If a network blocks multicast and the microphone permission was never granted, LAN pairs fail and the call uses Direct. Club admins can make this deterministic with Chrome's `WebRtcLocalIpsAllowedUrls` policy (list the Callout URL).

To measure it on your own machine: `cd e2e && BASE_URL=http://127.0.0.1:8080 pnpm test:lan` opens two browsers, checks the route is LAN and prints the time to connect and the delay estimate (`RUNS=10` for medians, `SCENARIO=isolated` to simulate client isolation).

## Tips for lowest latency

- Use wired ethernet, not Wi-Fi.
- Use Chrome or Edge.
- Keep Fast local voice on (Settings, Delay). Friends on the same network in Chrome or Edge then hear you sooner.
- The AI noise filter adds about 19 ms. Turn it off if your room is quiet.
- The ping column shows the real voice-path latency between you and each person.
- If a connection says "Relay", that person's voice is going through a TURN relay. It works, but it is a bit slower than a direct connection.

## When someone can't connect ("Connecting..." forever)

This usually means a strict NAT or CGNAT (some game clubs and mobile networks). Fix it by adding a free TURN relay, which passes voice through when a direct path is impossible.

**Cloudflare Realtime TURN**

1. In the Cloudflare dashboard, create a TURN key (Realtime, TURN).
2. Copy `.env.example` to `.env` and fill in `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN`.
3. Restart Callout. It prints `STUN + Cloudflare TURN relay` on start.

Check Cloudflare's current pricing and free allowance before relying on it.

**Any other TURN server**

Set `TURN_URLS` (comma-separated), `TURN_USERNAME` and `TURN_CREDENTIAL` in `.env`.

## A permanent link instead of a random trycloudflare one

1. Buy a domain, or move one, to Cloudflare.
2. In Cloudflare Zero Trust go to Networks, then Tunnels, and create a named tunnel. Point a public hostname at `http://127.0.0.1:8080`.
3. In `.env` set `TUNNEL_TOKEN` (the tunnel's token), `PUBLIC_URL` (for example `https://callout.example.com`) and `PUBLIC_HOST` (`callout.example.com`).
4. Run `./scripts/start.sh`.

## Hotkeys

- `M` mute
- `D` deafen
- `` ` `` hold to talk (in push-to-talk mode)
- `1` to `9` jump to a channel
- `?` show all shortcuts

These work while the Callout tab is focused. To use push-to-talk inside a game, run the [Windows helper](ptt-helper/README.md), which you can download in Settings.

## Limitations

- Push-to-talk inside a game needs the Windows helper, because browsers cannot see keys pressed in other windows. Voice activation works without it.
- Maximum 10 people per channel and 40 per space.
- Quick-tunnel links change every time you restart Callout. Use a permanent link (above) to avoid that.

## Development

You need Go, Node and pnpm. `cloudflared` is only for the public link.

| Command | What it does |
|---|---|
| `make start` | Run Callout with a public link. Builds on the first run only. |
| `make build` | Rebuild after you change code |
| `make dev` | Web app with hot reload plus a local server; open the link Vite prints |
| `make check` | Lint, type-check and unit tests |
| `make e2e` | Browser tests with a fake microphone; `make e2e SUITES="chat fun"` runs only some |

[AGENTS.md](AGENTS.md) says where everything is and how to work on it, for people and coding agents alike.

## Documentation

| Read this | To learn |
|---|---|
| [Product overview](docs/product.md) | Who Callout is for and what it does |
| [Main problems](docs/problems.md) | What was hard and what is still open |
| [To do](docs/todo.md) | Unfinished and paused work |
| [Decisions](docs/decisions.md) | What we chose and why |
| [Architecture](docs/architecture.md) | How the code is organized; start here to change it |
| [Live server](cloud/README.md) | The Cloudflare Worker: accounts, deploying, TURN |
| [Design](design/SPEC-room-v2.md) | How screens look and behave; start with this one, then [SPEC-native](design/SPEC-native.md) |
| [Service worker](docs/service-worker.md) | How updates reach players |
| [Signaling protocol](docs/protocol.md) | Messages between the browser and the server |
