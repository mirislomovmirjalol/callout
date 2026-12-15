# Signaling protocol

JSON messages over the WebSocket at `/ws`. Types live in
[`server/protocol.go`](../server/protocol.go) and
[`web/src/lib/protocol.ts`](../web/src/lib/protocol.ts); change both together.

## Browser to server

| Message | Meaning |
|---|---|
| `{t:'join', space, name, password, muted, deafened, channel?, ptt?, away?}` | Enter a space. `channel` defaults to `lobby`. |
| `{t:'move', channel}` | Switch channel. |
| `{t:'create_channel', name}` | Create a channel and move into it. If the name exists, just move there. |
| `{t:'signal', to, data}` | Pass WebRTC data to one person in the same channel. |
| `{t:'state', muted, deafened, ptt?, away?}` | Update what others see about me. |
| `{t:'chat', text}` | Send a text message to the whole space (all channels). Cut to 500 characters. |
| `{t:'sound', sound}` | Play a soundboard clip for everyone in my channel. Only the clip's id travels. |
| `{t:'ping'}` | Measure the round trip. |

## Server to browser

| Message | Meaning |
|---|---|
| `{t:'welcome', id, space, channel, locked, channels, iceServers, chat}` | The join worked. `chat` holds up to 50 recent messages, oldest first. |
| `{t:'space', channels}` | Full list of channels and people, sent whenever anything changes. |
| `{t:'moved', channel}` | Sent only to the person who moved. |
| `{t:'signal', from, data}` | WebRTC data from another person. |
| `{t:'chat', id, from, name, text, at}` | A text message, the sender's own included. `id` grows by one per space, `at` is unix ms. |
| `{t:'sound', from, sound}` | Play this clip now (sent to the sender too). |
| `{t:'error', code}` | `bad_request`, `bad_password`, `space_full`, `channel_full`, `already_joined` `too_many_channels` or `slow_down`. A phone can also get `deck_invalid` or `deck_full`. |
| `{t:'pong'}` | Reply to `ping`. |

`channels` is a list of `{id, name, peers}`, and each peer is
`{id, name, muted, deafened, ptt, away, color}`.

## Rules

- A new space starts with the channels `lobby`, `team-1`, `team-2` and `afk`.
- Limits: 10 people per channel, 40 per space, 12 channels per space, 24 characters per name.
- The first person to join sets the space's password, which may be empty.
- Custom channels disappear when the space empties.
- `color` indexes the teammate colors in [`shared/tokens.json`](../shared/tokens.json) (wrap around with modulo). It stays the same until the person leaves.
- Chat: bursts of 6, then one message a second. Soundboard: bursts of 3, then one every 2 s. Beyond that the sender gets `slow_down`.
- Soundboard ids: `airhorn`, `rimshot`, `sad-trombone`, `ding`, `buzzer`, `crickets`, `fanfare`, `boing`. Unknown ids are ignored.
- Whoever enters a channel sends the offers. On a move, the mover closes its old connections first.

## Phone deck

A phone next to the monitor can show and control one PC client. The voice stays on the PC; the
phone never joins WebRTC. The server only pairs and relays, and phones are not room members: nobody
else sees them and they are not in any `space` snapshot.

1. The PC sends `{t:'deck_open'}` (after `join`). The server answers `{t:'deck_ready', token}`.
   The token is 128 random bits, base64url (22 characters). Sending `deck_open` again returns the same token.
2. The PC shows a QR code for `https://<host>/d/<space>/<token>`. The page opens
   `/ws?space=<space>&deck=<token>`. Cloudflare routes that to the space's Durable Object like any socket.
3. The server looks the token up. Unknown, revoked or its PC is gone: it sends `{t:'error', code:'deck_invalid'}` and closes.
   A third phone for one PC gets `deck_full` (limit: 2 phones per PC).
4. The token lives while the PC socket lives. `{t:'deck_close'}` or a disconnect revokes it, and every paired
   phone gets `{t:'deck_bye'}` and is closed.

| Direction | Message |
|---|---|
| PC to server | `{t:'deck_open'}`, `{t:'deck_close'}` |
| server to PC | `{t:'deck_ready', token}`, `{t:'deck_joined', phone, count}`, `{t:'deck_left', phone, count}` |
| PC to phones | `{t:'deck_state', s}` full snapshot on change, `{t:'deck_levels', l}` speaking levels (small numeric array, at most 15 per second, the server drops anything above ~20 per second), `{t:'deck_chat', ...}` chat history. Relayed as sent. With `to: <phone id>` only that phone gets it (used to answer `deck_joined`). |
| phone to server | `{t:'deck_cmd', action, args}`, `{t:'ping'}` |
| server to PC | `{t:'deck_cmd', from, action, args}` |
| server to phone | `{t:'deck_hello', id, space}` once paired, `{t:'deck_bye'}`, `{t:'pong'}` |

`action` is `[a-z][a-z0-9_]{0,31}`, `args` is any JSON up to 2 KB. A phone may send 10 commands at once, then 5 a second;
more gets `slow_down`. The server does not look inside `deck_state` or `args`: the PC decides what a command means
(`deck_host.ts`: `mute`, `deafen`, `move`, `volume`, `sound`, `chat`, `setting`). Anything else on a phone socket is ignored.

The push-to-talk helper has its own small protocol, described in [its README](../ptt-helper/README.md).
