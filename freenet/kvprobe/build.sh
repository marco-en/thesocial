#!/bin/sh
# Build the delegate and the probe page, test what can be tested off-network,
# and then run the measurement against a throwaway local node.
#
#   ./build.sh          build, test, and measure
#   ./build.sh --quick  build and test, but skip the browser measurement
#
# Needs: the Rust toolchain with the wasm32-unknown-unknown target, Node 22+,
# `freenet` and `fdev` on PATH, and Chrome (or CHROME_PATH).
set -eu

cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"

WASM=target/wasm32-unknown-unknown/release/the_social_kvprobe.wasm

echo "==> delegate: unit tests (host build, no wasm features)"
cargo test --quiet

echo "==> delegate: build"
cargo build --release --target wasm32-unknown-unknown --features freenet-main-delegate,contract

echo "==> page: build"
[ -d web/node_modules ] || (cd web && npm install)
cp "$WASM" web/public/kvprobe.wasm
(cd web && npx vite build)

if [ "${1:-}" = "--quick" ]; then
  echo "==> skipping the measurement (--quick)"
  exit 0
fi

echo "==> the measurement: one sandboxed page, one delegate, one node restart"
exec node test/probe.mjs "$@"
