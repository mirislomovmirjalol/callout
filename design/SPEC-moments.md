# Moments, death replay, multi-angle clips, playbook (2026-12-17)

User asks:
1. When I die: the phone shows my death FULL SCREEN at 0.5x speed, once, by default. Tap anywhere skips it.
   With Record on: the death video clip (last ~8 s) slowed to 0.5x. Without Record: the map replay (trail) at 0.5x.
2. Clips: every clip can be saved ("Keep"). Unsaved clips are deleted automatically when the match ends
   (map change, gameover, or next app start with a different match).
3. Saved clip -> also record from other angles: teammates in the room with Record on cut the same moment from their
   own ring buffer and send it to me. Stored as extra Clip records with `parent` = my clip id and `owner` = their name.
4. "Moments": a place (PC app and phone deck) listing all clips, grouped by match, kept ones marked; play, keep, delete,
   switch angles.
5. Playbook: dedicated saved plans per map, roles per plan (Entry, Support, Lurk, AWP, Anchor, IGL…), each role has
   its own drawing on the radar, nades to throw and what to buy. Big buttons to show/switch plans fast; the plan the
   IGL picks shows on everyone's phone. Plans tab auto-detects the game's map. All official maps (maps/index.ts MAPS,
   ACTIVE = first 9).

Clip record (web/src/lib/clips/clips.ts): saved?, match?, parent?, owner? added.
