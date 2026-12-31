#!/bin/sh
# Build the contract and the proof page, run everything that can be run, and
# finish with the two-browser proof.
#
#   ./build.sh          build, test, and run the proof
#   ./build.sh --quick  build and test, but skip the browser proof
#
# Needs: the Rust toolchain with the wasm32-unknown-unknown target, Node 22+,
# `freenet` and `fdev` on PATH, and Chrome (or CHROME_PATH).
set -eu

cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"

WASM=target/wasm32-unknown-unknown/release/the_social_rendezvous.wasm

echo "==> contract: build"
cargo build --release --target wasm32-unknown-unknown --features contract

echo "==> contract: unit tests"
cargo test --quiet

echo "==> contract: fixtures"
cargo run --quiet --example gen_states -- test/fixtures
cp "$WASM" test/fixtures/contract.wasm
fdev get-contract-id --code test/fixtures/contract.wasm --parameters test/fixtures/params.bin 2>/dev/null \
  | tail -1 > test/fixtures/contract-id.txt
echo "    contract id: $(cat test/fixtures/contract-id.txt)"

echo "==> contract: the merge laws, checked by the network's own verifier"
fdev verify-merge --wasm "$WASM" --params test/fixtures/params.bin \
  --state test/fixtures/s0_empty.cbor \
  --state test/fixtures/s1.cbor \
  --state test/fixtures/s2.cbor \
  --state test/fixtures/s3.cbor \
  --state test/fixtures/s4.cbor \
  --state test/fixtures/s5_fork.cbor \
  --state test/fixtures/s6_all.cbor \
  --state test/fixtures/s7_crowd_a.cbor \
  --state test/fixtures/s8_crowd_b.cbor \
  --state test/fixtures/s9_crowd_full.cbor \
  --transition test/fixtures/t1_base.cbor test/fixtures/t1_result.cbor \
  --transition test/fixtures/t2_base.cbor test/fixtures/t2_result.cbor \
  --transition test/fixtures/t3_base.cbor test/fixtures/t3_result.cbor \
  --max-cases 2000 2>/dev/null | grep -E "case\(s\) run|held|violation|not checked"

echo "==> page: build"
[ -d web/node_modules ] || (cd web && npm install)
cp "$WASM" web/public/rendezvous.wasm
(cd web && npx vite build)

echo "==> wire and key tests"
node --test test/wire.test.js test/key.test.js

if [ "${1:-}" = "--quick" ]; then
  echo "==> skipping the browser proof (--quick)"
  exit 0
fi

echo "==> the proof: two browsers, one node, no tracker"
exec node test/proof.mjs "$@"
