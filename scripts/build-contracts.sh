#!/bin/sh
# Build the two WASM contracts a Freenet build needs, and put them where the app
# fetches them.
#
#   npm run build:contracts
#
#   public/store.wasm        the delegate the app keeps its data in
#                            (freenet/store, src/core/freenet-kv.js)
#   public/rendezvous.wasm   the contract rooms are addressed by
#                            (freenet/rendezvous, src/net/freenet-room.js)
#
# Only a Freenet build needs them: bootstrap.js fetches each when — and only
# when — the page is being served by a node as a web container
# (src/core/freenet-container.js). An ordinary web build never asks for either,
# so this step is not part of `npm run build`, and neither file is committed:
# both are build products, and a committed copy is a copy that drifts.
#
# The rendezvous contract's exact bytes are a room's address
# (src/net/freenet-room.js), so peers must ship the same build of it. That makes
# this a release artifact to publish and pin rather than something each client
# compiles — see docs/FREENET.md §7.
#
# Needs the Rust toolchain with the wasm32-unknown-unknown target.
set -eu

cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"

build() {
  crate=$1
  artifact=$2
  served=$3
  shift 3
  (cd "freenet/$crate" && cargo build --release --target wasm32-unknown-unknown "$@")
  cp "freenet/$crate/target/wasm32-unknown-unknown/release/$artifact" "public/$served"
  echo "public/$served  $(wc -c < "public/$served") bytes"
}

build store the_social_store.wasm store.wasm --features freenet-main-delegate,contract
build rendezvous the_social_rendezvous.wasm rendezvous.wasm --features contract
