# Callout PTT helper (Windows)

Push-to-talk that keeps working while CS2 is in focus. Browsers can't see key
presses in other windows, so this tiny program watches your keyboard and mouse
and tells the open Callout tab when your PTT key is held.

## Use it

1. Download `callout-ptt.exe` from Callout (Settings > Push-to-talk).
2. Double-click it. A window opens and says **"Callout PTT ready"** with your key.
3. Keep that window open (minimize it) while you play.
4. In Callout, set transmit mode to **Push-to-talk**.

Default key: **Mouse 4** (the side "back" button). To change it, press **Rebind**
in Callout's Push-to-talk settings and then press any key or mouse button. Esc
cancels. The choice is saved in `%APPDATA%\Callout\ptt.json`.

No installer, no admin rights. Close the window to stop it.

## Is it safe with VAC / anti-cheat?

It works like Discord's or TeamSpeak's push-to-talk: it only *observes* key and
mouse presses through the standard Windows input hooks. It never injects input,
never blocks or changes your binds, and never touches or reads CS2. It only
talks to your own browser on `127.0.0.1` (your PC, not the internet), and only
accepts pages from Callout (`*.trycloudflare.com`, localhost, or origins you
allow). If it can't be sure you released the key, it lets go after 60 seconds.

## Windows SmartScreen

The exe is not code-signed, so Windows may say "Windows protected your PC".
Click **More info**, then **Run anyway**. You only do this once.

## Options

```
callout-ptt.exe -port 47115 -origin https://callout.example.com -verbose
```

- `-port` WebSocket port on 127.0.0.1 (default 47115).
- `-origin` extra allowed page origin; repeatable or comma-separated. Also read
  from the `CALLOUT_ORIGIN` environment variable.
- `-config` settings file path. `-verbose` prints every press/release.

"Port already in use" means the helper is already running; close the other window.

## Protocol (for developers)

WebSocket on `ws://127.0.0.1:47115`. Helper to page: `{t:"hello",version,key}`
(on connect), `{t:"ptt",down}` (also sent on connect with the current state),
`{t:"bind",key}` (after a rebind, cancel or timeout). Page to helper:
`{t:"bind_start"}`, `{t:"bind_cancel"}`. All tabs get every message.

## Build and test

```
./build.sh            # vet (both OSes), go test, then dist/callout-ptt.exe
go run . -port 8105   # on macOS/Linux: type "d" / "u" + Enter (or "d F9") to simulate presses
```
