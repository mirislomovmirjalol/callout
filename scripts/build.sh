#!/usr/bin/env bash
# Builds the web app, then the Go server (which embeds web/dist -> server/dist).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cd "$ROOT/web"
pnpm install --frozen-lockfile || pnpm install
pnpm build

cd "$ROOT/server"
go build -trimpath -ldflags='-s -w' -o "$ROOT/callout" .

# Windows build for friends who host from a PC.
mkdir -p "$ROOT/release"
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o "$ROOT/release/callout-windows-amd64.exe" .

echo "Built: $ROOT/callout and $ROOT/release/callout-windows-amd64.exe"
