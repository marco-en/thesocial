#!/bin/sh
# Build the Freenet store delegate and put it where the app fetches it.
#
#   npm run build:store
#
# Only a Freenet build needs it: bootstrap.js fetches ./store.wasm when — and
# only when — the page is being served by a node as a web container
# (src/core/freenet-container.js). An ordinary web build never asks for it, so
# this step is not part of `npm run build`, and public/store.wasm is not
# committed: it is a build product of freenet/store, and the two must not drift.
#
# Needs the Rust toolchain with the wasm32-unknown-unknown target.
set -eu

cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"

cd freenet/store
cargo build --release --target wasm32-unknown-unknown --features freenet-main-delegate,contract
cd ../..

cp freenet/store/target/wasm32-unknown-unknown/release/the_social_store.wasm public/store.wasm
echo "public/store.wasm  $(wc -c < public/store.wasm) bytes"
