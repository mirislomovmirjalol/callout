#!/usr/bin/env bash
# Development: signaling server on :8101 (no tunnel) plus Vite with hot reload.
# Stays off :8080 so it can run next to a real Callout. Override with PORT=...
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8101}"
TMP="$(mktemp -d)"

cd "$ROOT/web"
pnpm install --frozen-lockfile
cd "$ROOT/server"
go build -o "$TMP/callout" .
"$TMP/callout" -tunnel=false -addr "127.0.0.1:$PORT" &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; rm -rf "$TMP"' EXIT

cd "$ROOT/web"
CALLOUT_WS="ws://127.0.0.1:$PORT" pnpm dev
