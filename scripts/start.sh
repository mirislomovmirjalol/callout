#!/usr/bin/env bash
# Starts Callout (building first if needed). Extra args go to the server,
# e.g. ./scripts/start.sh --tunnel=false
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

[ -x ./callout ] || "$ROOT/scripts/build.sh"
exec ./callout "$@"
