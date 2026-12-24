# Game tab, squad map, bomb timer, squad money

Shared types: `web/src/lib/game/game-types.ts` (do not change shapes without saying so in your report).

## Phone deck tabs
- **Room**: voice only. Compact room bar, people (speaking ring, tap for volume), Mute, Deafen, channels only when 2+.
- **Game** (new, first tab when game data is fresh): game data only, nothing else. Top to bottom, as space allows:
  1. Bomb timer when planted (full width, big seconds, marks at 10 s and 5 s left: "No kit: start now" / "Kit: start now"; turns into Defused / Exploded briefly).
  2. Squad map (square, as large as fits): own simple outline of the current map with area names, dots for each squad member (colour, facing arrow), dead = X where they died, me ringed. When I am dead: "Replay" plays the last 10 s of trails.
  3. How I died clip when there is one for this round (ClipCard).
  4. Me: HP, armor (helmet icon), kit, weapon + ammo, grenades.
  5. Squad money: each member's money and primary, team total, buy call (Eco / Force / Full buy) and my minimum next round money if we win / lose.
  6. Me this match: K / A / D, round damage, MVPs.
  Before game data: one line "Connect CS2 on the PC (Settings, Game)".
- **Chat**, **Sounds**, **Audio** as now. Clip button lives on the Game tab.

## Server (cloud) — branch `game-server`
- Config adds `"player_position" "1"`, `"player_weapons" "1"`, `"map_round_wins" "1"` (keep the rest). Connect again keeps the same key (already true); the file just needs rewriting once.
- `live` carries every `GameMe` field (`tScore` stays the name of the T score on the wire; the PC maps it to `t`), throttled to 2/s and only on change.
- New `pos` event `{x,y,z,yaw,at}` at most 4/s, only while alive and in a live map, only when the player is the provider (not spectating).
- `bomb` event when `round.bomb` changes: `{state: planted|defused|exploded, at}`.
- Room relay: a member's room socket may send `{t:"game", ...}` (max 4/s per member, max 2 KiB); the Space DO forwards it to the other members in the same room (all channels) with `from` set. No storage.
- Pure parsing and diffing stays in `core/gsi.rs` with unit tests.

## PC (web/src/lib) — branch `game-pc`
- `game.ts`: handle the richer `live`, `pos`, `bomb`; keep a 10 s trail of my positions; death position.
- `squad-game.ts` (new): send my state to the room (`{t:'game', me: GameMe-lite (team, alive, health, money, primary, name), pos}` at 3/s while CS2 is live), receive teammates', keep `SquadMember[]` (drop after 15 s silent).
- `econ-core.ts` (new, pure + node tests): loss bonus from `wins` (1400, +500 per loss, max 3400), next round minimum money for win (3250 + kill rewards ignored) / loss, buy call for the squad (full buy if average >= 4000, force if >= 2500 and loss bonus low, else eco; keep it simple and documented).
- `bomb-core.ts` (pure + tests): 40 s clock, defuse cut-offs 10 s / 5 s.
- `deck-host.ts`: `DeckState.game` becomes `DeckGameState` (update `lib/phone/deck-protocol.ts`), sent on change, at most 4/s.

## Phone (web/src/deck) — branch `game-deck`
- New Game tab as above; Room tab voice only. Use only `DeckGameState` from `lib/game/game-types.ts` (do not edit lib/).
- Map outlines: `web/src/deck/maps/*.ts`, one per map: de_mirage, de_inferno, de_dust2, de_nuke, de_ancient, de_anubis, de_train (and a plain grid fallback). Each: `{ posX, posY, scale }` (the game's overview transform: px = (x - posX) / scale, py = (posY - y) / scale on a 1024 grid) plus simplified SVG paths of the playable area and area labels, drawn by us (not Valve's images). Accuracy: recognisable, not perfect.
- Fits on Duo outer 466x678 (right inset), iPhone 402x874, SE 375x667, landscape 874x402.

## Rules
Stay in your files. Small testing budget: type-check, unit tests for pure cores, one build, at most one screenshot sheet. No deploy, no broad pkill, no dev servers left running. Commit with "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", push your branch.
