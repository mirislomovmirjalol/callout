#!/usr/bin/env bash
# One command for the browser tests (`make e2e`, or `pnpm e2e` in web/). It builds the current code into a temp folder,
# serves it on a spare port with the Go server, runs the suites one after another, prints one line per suite and stops
# the server. Never touches ./callout or :8080.
#
#   make e2e                          the everyday set: fun chat channels features wordlink settings room-shots
#   ./scripts/e2e.sh chat wordlink    only these suites
#   KEEP=1 ./scripts/e2e.sh           keep the temp folder (build and logs) for a look afterwards
#   SHOTS_DIR=~/shots ./scripts/e2e.sh room-shots   save the room screenshots there (default: a temp folder)
#
# A failing suite prints its failed checks and the end of its log; the exit code is 1 when any suite failed.
# Not in the everyday set: shell.mjs (the service worker: builds three times, run it after changing sw.js or updates.ts),
# accounts.mjs (needs the Worker, see cloud/README.md), deck.mjs, lan.mjs, lane.mjs (run it after changing lib/call/lane*.ts), screens.mjs, clip-check.mjs, and the measurements in e2e/bench/.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-$((8400 + RANDOM % 500))}"
BASE="http://127.0.0.1:$PORT"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/callout-e2e.XXXXXX")"
SERVER=""
cleanup() {
  [ -z "$SERVER" ] || kill "$SERVER" 2>/dev/null || true
  if [ -n "${KEEP:-}" ]; then echo "kept: $TMP"; else rm -rf "$TMP"; fi
}
trap cleanup EXIT

[ -d "$ROOT/web/node_modules" ] || (cd "$ROOT/web" && pnpm install --frozen-lockfile) || exit 1
[ -d "$ROOT/e2e/node_modules" ] || (cd "$ROOT/e2e" && pnpm install --frozen-lockfile) || exit 1
(cd "$ROOT/e2e" && pnpm exec playwright install chromium webkit >/dev/null) || exit 1

echo "building web and server..."
(cd "$ROOT/web" && pnpm exec vite build --logLevel error --outDir "$TMP/dist" --emptyOutDir) || { echo "web build failed"; exit 1; }
(cd "$ROOT/server" && go build -o "$TMP/callout" .) || { echo "server build failed"; exit 1; }
"$TMP/callout" -tunnel=false -addr "127.0.0.1:$PORT" -dist "$TMP/dist" >"$TMP/server.log" 2>&1 &
SERVER=$!
for _ in $(seq 1 50); do curl -sf -o /dev/null "$BASE/healthz" && break; sleep 0.2; done
# Fails here if the port was taken and our server could not start.
curl -sf -o /dev/null "$BASE/healthz" || { echo "server did not start"; cat "$TMP/server.log"; exit 1; }

if [ $# -gt 0 ]; then SUITES=("$@"); else SUITES=(fun chat channels features wordlink settings room-shots); fi
FAILED=0
for s in "${SUITES[@]}"; do
  s="${s%.mjs}"
  log="$TMP/$s.log"
  start=$(date +%s)
  if (cd "$ROOT/e2e" && BASE_URL="$BASE" node "$s.mjs") >"$log" 2>&1; then
    printf '%-10s pass  %3d checks  %3ds\n' "$s" "$(grep -cE '^(PASS|ok) ' "$log")" "$(( $(date +%s) - start ))"
  else
    FAILED=1
    printf '%-10s FAIL  %3ds\n' "$s" "$(( $(date +%s) - start ))"
    grep -E '^(FAIL|not ok) ' "$log" | head -10 | sed 's/^/    /'
    tail -n 8 "$log" | sed 's/^/    | /'
  fi
done
exit $FAILED
