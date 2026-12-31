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
# Needs the Rust toolchain with the wasm32-unknown-unknown target.
#
# # The two are not alike, and the difference is which ones are committed
#
# `store.wasm` is a build product and is gitignored. It is loaded only inside a
# container, nothing outside that container cares what is in it, and a copy in
# git would only drift.
#
# `public/rendezvous.wasm` **is committed**, and this script will not overwrite
# it with different bytes without being told to. A room's address is
# blake3(blake3(contract.wasm) || room) — the bytes *are* the address
# (src/net/freenet-room.js) — so two peers running different builds of this
# contract are in different rooms and never meet. That is not a detail of the
# container build: since the open-web build now also talks to a node when there
# is one (src/net/freenet-node.js), every copy of this app has to address rooms
# the same way, or the app is two networks again (docs/FREENET.md §12).
#
# So the contract is a pinned release artifact, not something each build
# compiles: the committed bytes are the ones that are published, the live site
# serves exactly those, and `freenet/rendezvous/pinned.sha256` records them.
# Rust toolchains are not expected to be byte-reproducible across versions, so
# the pin is what is authoritative, not a rebuild.
#
# To change the contract on purpose — a real change to its logic — rebuild with
#
#   MOVE_ROOMS=1 npm run build:contracts
#
# which overwrites the committed copy and rewrites the pin. Every room moves the
# moment that ships, and peers on the older build stop meeting peers on the
# newer one until they update, so this is a protocol change: `npm run
# release:freenet` refuses a release whose rendezvous hash differs from the last
# one unless it is passed `--move-rooms` (scripts/lib/freenet-release.js).
set -eu

cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"

PIN=freenet/rendezvous/pinned.sha256

sha() {
  # Whichever of the two is on this machine; both print the digest first.
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1"; else sha256sum "$1"; fi | awk '{print $1}'
}

build() {
  crate=$1
  artifact=$2
  shift 2
  (cd "freenet/$crate" && cargo build --release --target wasm32-unknown-unknown "$@")
  echo "freenet/$crate/target/wasm32-unknown-unknown/release/$artifact"
}

# --- the delegate: a build product, copied over whatever was there ------------
store=$(build store the_social_store.wasm --features freenet-main-delegate,contract)
cp "$store" public/store.wasm
echo "public/store.wasm  $(wc -c < public/store.wasm) bytes"

# --- the rendezvous contract: pinned -----------------------------------------
built=$(build rendezvous the_social_rendezvous.wasm --features contract)
built_hash=$(sha "$built")
pinned=$(cat "$PIN" 2>/dev/null || echo '')

if [ "$built_hash" = "$pinned" ]; then
  cp "$built" public/rendezvous.wasm
  echo "public/rendezvous.wasm  $(wc -c < public/rendezvous.wasm) bytes  (matches the pin)"
elif [ "${MOVE_ROOMS:-}" = "1" ]; then
  cp "$built" public/rendezvous.wasm
  printf '%s\n' "$built_hash" > "$PIN"
  echo "public/rendezvous.wasm  $(wc -c < public/rendezvous.wasm) bytes  (PIN REWRITTEN)"
  echo "  was $pinned"
  echo "  now $built_hash"
  echo "  Every room moves when this ships. Release with --move-rooms, and expect"
  echo "  peers on the older build to be unreachable until they update."
else
  echo "This build of the rendezvous contract is not the published one." >&2
  echo "  pinned ($PIN): ${pinned:-none}" >&2
  echo "  built:                             $built_hash" >&2
  echo >&2
  echo "public/rendezvous.wasm was left alone, because its bytes are the address of" >&2
  echo "every room (src/net/freenet-room.js): shipping these would move every room" >&2
  echo "and cut this build off from every peer running the published one." >&2
  echo >&2
  echo "A different Rust toolchain is enough to cause this and means nothing changed;" >&2
  echo "the committed copy is authoritative. If the contract really did change, say so:" >&2
  echo "  MOVE_ROOMS=1 npm run build:contracts" >&2
  exit 1
fi
