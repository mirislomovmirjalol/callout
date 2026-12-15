# Product overview

Callout is voice chat for a small group of friends playing CS2. You open a link, type a
nickname and talk. Accounts are optional (on the Cloudflare Worker only): players install nothing and guests only need a name.

## Who it is for

Friends who play together, sometimes from home and sometimes from PC game clubs. Clubs shape
most of the product:

- You usually cannot install programs on a club PC.
- The people next to you shout, and your microphone hears them.
- Club networks can be strict about what they let through.

## What matters most, in order

1. **Low delay.** A callout that arrives late is useless.
2. **Only your voice is heard.** Not the fans, the keyboard or the next table.
3. **Nothing to install.** If it needs an installer, it does not work at a club.
4. **Simple to use.** One link, one nickname, one button.

When two of these conflict, the higher one usually wins. For example, the strongest noise
filter is not the default, because it adds more delay.

## How it works

One person hosts Callout on their own computer and shares the link. That computer only helps
browsers find each other. The voice then goes straight from player to player.

## What it does

| Area | Features |
|---|---|
| Talking | Voice activation, push-to-talk or open mic; mute and deafen |
| Groups | Spaces with channels (Lobby, Team 1, Team 2, AFK), plus your own channels |
| Clean sound | Four noise levels, a voice gate, and automatic mic volume |
| Setup for loud places | Club check listens to the room and to you, then sets the gate |
| Listening | Volume per person, mute someone just for you, and priority speakers who lower everyone else |
| Trust | Shows the estimated delay and the route (LAN, Direct or Relay) for each person |
| Testing | Voice lab lets you hear yourself and compare noise filters on one recording |
| While playing | A small always-on-top window that shows who is talking |

## What it does not do

- No text chat, video or screen sharing.
- No required accounts. A link space has no history and disappears when the last person leaves; a squad (account holders only) stays, with its last 200 chat lines.
- No large groups: up to 10 people in a channel and 40 in a space.
- No hosting in the cloud: the host's computer must stay on.

## Read next

- [Main problems](problems.md): what was hard, and what is still open
- [Decisions](decisions.md): what we chose and why
- [Architecture](architecture.md): how the code is organized
