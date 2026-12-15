#!/usr/bin/env bash
# Builds the current code into a temp folder, serves it on a spare port and
# runs the browser tests against it. Never touches ./callout or :8080.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8191}"
TMP="$(mktemp -d)"
SERVER=""
trap '[ -z "$SERVER" ] || kill "$SERVER" 2>/dev/null || true; rm -rf "$TMP"' EXIT

cd "$ROOT/web"
pnpm install --frozen-lockfile
pnpm exec vite build --outDir "$TMP/dist" --emptyOutDir
cd "$ROOT/server"
go build -o "$TMP/callout" .
"$TMP/callout" -tunnel=false -addr "127.0.0.1:$PORT" -dist "$TMP/dist" &
SERVER=$!
sleep 1
# Fails here if the port was taken and our server could not start.
kill -0 "$SERVER"

cd "$ROOT/e2e"
pnpm install --frozen-lockfile
pnpm install-browser
BASE_URL="http://127.0.0.1:$PORT" pnpm test
