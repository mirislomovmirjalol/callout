#!/usr/bin/env bash
# Builds everything into one binary: the Windows push-to-talk helper, then the
# web app (which bundles the helper as a download), then the Go server (which
# embeds the web app from server/dist).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

"$ROOT/ptt-helper/build.sh"
mkdir -p "$ROOT/web/public/download"
cp "$ROOT/ptt-helper/dist/callout-ptt.exe" "$ROOT/web/public/download/"

cd "$ROOT/web"
pnpm install --frozen-lockfile
pnpm build

cd "$ROOT/server"
# Build next to the target and rename, so a Callout that is running right now is not overwritten in place.
go build -trimpath -ldflags='-s -w' -o "$ROOT/callout.new" .
mv "$ROOT/callout.new" "$ROOT/callout"

# Windows build for friends who host from a PC.
mkdir -p "$ROOT/release"
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o "$ROOT/release/callout-windows-amd64.exe" .

echo "Built: $ROOT/callout and $ROOT/release/callout-windows-amd64.exe"
