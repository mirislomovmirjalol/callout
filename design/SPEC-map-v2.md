# Map v2: radar map, timers, edge warnings, tactics board

User decisions (2026-12-17):
- Valve radar images (web/public/radar/*.webp, from the game's overviews). Done: `web/src/deck/maps/index.ts` (`mapFor`, `floorOf`, `MAPS`).
- Trails: lines with a gradient (old = faint, new = bright) showing where me and each teammate have been **this round**.
- Grenade timers: estimate from the throw moment. Must match the game closely; the user will test in game. If unusable we remove it.
  Keep every timing constant in ONE file (`web/src/lib/game/nades-core.ts`) so it can be tuned.
- Warnings are SILENT: no sound, no vibration. Only pulsing screen borders.
- Bomb clock, round clock, edge warnings, round history: yes.
- Tap-to-ping: NO. Instead a **tactics board**: draw on the real radar, colours, easy erase, shared with the room.
- UI must adapt to phone portrait, phone landscape, iPad, and the iPhone foldable (wide inner screen).

## What CS2 gives a player (no spectator data)
Own position/yaw (4/s), HP, armor, weapons incl. grenades held and which is active, round phase (freezetime|live|over),
round.bomb (planted|defused|exploded), map.mode, map.round_wins (round -> "ct_win_elimination" | "t_win_bomb" | "ct_win_defuse" | "ct_win_time" ...).
No enemy positions, no grenade landing spots. Teammates only through Callout (room relay).

## Timings (CS2, tunable)
- Bomb: 40 s from plant. Defuse 10 s, 5 s with kit.
- Round: 1:55 (competitive/premier), 2:15 casual, wingman 1:30. Clock starts when roundPhase becomes `live`.
- Freeze time: learn it — measure the last freezetime length this match; no number on the first one.
- Smoke: pops ~1.5 s after the throw (when it settles), lasts ~20 s incl. fade. Warn in the last 3 s.
- Molotov / incendiary: pops on landing, at most 2 s after the throw (assume ~1.2 s), burns ~7 s. Warn in the last 2 s.
- Throw detection: a grenade type's count drops by one while alive, and that grenade was the active weapon in the previous state.

## Edge pulses (silent, on every deck tab)
- red, faster as it gets closer: bomb <= 10 s; extra hard flash at the defuse cut-off (10 s no kit / 5 s kit, for CTs)
- amber: round clock last 10 s, no plant
- white/grey: my or a teammate's smoke, last 3 s
- orange: molotov, last 2 s
- prefers-reduced-motion: a steady border, no pulse.
