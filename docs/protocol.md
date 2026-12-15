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
| `{t:'error', code}` | `bad_request`, `bad_password`, `space_full`, `channel_full`, `already_joined` `too_many_channels` or `slow_down`. |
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

The push-to-talk helper has its own small protocol, described in [its README](../ptt-helper/README.md).
