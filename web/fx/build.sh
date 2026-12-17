#!/bin/sh
# Builds the WebAssembly module for the voice changer and Replay and copies it to public/worklets/fx.wasm.
# Run it after changing anything in web/fx/src, and commit the .wasm. Needs Rust with the wasm32-unknown-unknown target.
set -eu
cd "$(dirname "$0")"
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
cargo build --release --target wasm32-unknown-unknown
out=target/wasm32-unknown-unknown/release/callout_fx.wasm
cp "$out" ../public/worklets/fx.wasm
size=$(wc -c < ../public/worklets/fx.wasm | tr -d ' ')
echo "fx.wasm: $size bytes"
[ "$size" -lt 30720 ] || { echo "fx.wasm must stay under 30 kB" >&2; exit 1; }
