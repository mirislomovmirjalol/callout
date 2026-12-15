#!/usr/bin/env bash
# Cross-compiles the Windows helper from macOS/Linux. Output: dist/callout-ptt.exe
# Console build on purpose (no -H windowsgui): gamers see "ready" and the bound key.
set -euo pipefail
cd "$(dirname "$0")"
go vet ./...
GOOS=windows GOARCH=amd64 go vet ./...
go test ./...
mkdir -p dist
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o dist/callout-ptt.exe .
ls -l dist/callout-ptt.exe
