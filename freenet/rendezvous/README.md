# Rendezvous: WebRTC signaling through a Freenet contract

**Status: proven, and in use.** Two browsers meet in a Freenet contract and end
up talking directly over a WebRTC data channel, with no tracker and nothing of
ours in between. `./build.sh` builds it and runs the proof.

The app does this for real since docs/FREENET.md §6 Phase 2: this contract is
what a Freenet build of The Social finds its peers through, and the client that
drives it is [src/net/freenet-signaling.js](../../src/net/freenet-signaling.js).
Every room goes through it, including a pairing room — so linking a second
device works in a container too, which docs/FREENET.md had concluded it could
not (§3.B).
What is still *proof* here is the page under `web/` and the two-browser run —
kept because it is the smallest thing that demonstrates the claim, and because
it exercises the contract without the app around it.

---

## What this is for

The Social introduces two browsers by publishing a session description where the
other will look for it. On the open web that place is a WebTorrent tracker —
public infrastructure the project does not run, and the single dependency
[DESIGN.md](../../docs/DESIGN.md) §1 calls "the one unavoidable compromise".

Inside Freenet's web sandbox a tracker is not merely undesirable but
unreachable: the shell refuses every outbound socket except one to the local
node ([docs/FREENET.md](../../docs/FREENET.md) §2). But WebRTC works there, and
so does STUN. Only the introduction is missing — and a contract can be the place
peers look.

So this is two claims at once. The narrow one: a Freenet build of The Social can
find peers. The broader one: the compromise does not have to be *moved* to
Freenet, it can be *removed*, for anyone who runs a node, on the open web too.

## What was proven, and how

| Claim | How it was checked | Result |
|---|---|---|
| The merge obeys the laws the network requires | `fdev verify-merge` — the network's own verifier | **417 cases, 0 violations** |
| A fork converges whichever way it arrives | `cargo test` | 16 tests pass |
| A full room admits the same peers in any order | `cargo test`, and overfull states in the verifier's corpus | holds |
| The browser and the contract agree on the wire | `node --test` against Rust-generated fixtures | 9 tests pass |
| A browser derives a room's contract key unaided | checked against `fdev get-contract-id` | identical |
| Two browsers meet and talk, with no tracker | `node test/proof.mjs` | **PASS**, 3 runs |
| *The app itself* meets itself, in a container | [test/e2e/freenet-rendezvous.js](../../test/e2e/freenet-rendezvous.js) | **PASS**, ~1.2 s |

The proof's own output:

```
PASS  two browsers met through a Freenet contract and talked over WebRTC.
PASS  the only socket either opened was to the node (2 in total).
PASS  both derived the same room contract: HM2ZeA78j2CCPwXLtBYvtWSvVhMm26p86tmVJ8SeStRc
```

With `--stun stun:stun.l.google.com:19302` the tabs gather `host, srflx`
candidates: the sandbox reaches a STUN server and gets a server-reflexive
address back, which is what the same code would need between two machines rather
than two tabs.

### Why "no tracker" is a measurement and not an assurance

Each tab wraps `window.WebSocket` before any other script runs and records every
URL asked for. The proof fails if any of them points anywhere but the node. In
every run the total is two — one socket per tab, both to `127.0.0.1`. The CSP
and the shell bridge make anything else impossible in the first place
([docs/FREENET.md](../../docs/FREENET.md) §2), so the session descriptions cannot
have travelled any way but through the contract; the recording is there so the
claim rests on evidence from the run rather than on that argument.

## How a room works

One contract instance is one room. The room id is the contract's **parameters**,
so two peers who agree on a topic derive the same contract key without being
told it — the same property an info-hash gives a tracker swarm, and the reason
this can replace one:

```
room     = blake3("the-social/rendezvous/v1/" || epoch || "/" || topic)
instance = blake3(blake3(contract.wasm) || room)
```

The `epoch` is the current half hour, and it is how a room expires: see
[Bounding a room](#bounding-a-room) below.

Peers put signed envelopes in the room and subscribe to it. An envelope carries
an opaque payload — the contract never reads a session description — with a
signature over bytes that commit to the room, the sender, the recipient and a
sequence number. Nobody can forge an offer from somebody else, replay one into
another room, or re-aim a directed answer, and the node holding the state cannot
alter it undetectably.

Neither peer is told which part to play: they announce themselves, and whichever
public key sorts lower makes the offer. A rendezvous that needs someone
designated as the offerer needs a coordinator, which is the thing being removed.

### The state is a join-semilattice, by construction

Freenet requires a merge that is associative, commutative and idempotent, and
deprioritises contracts that do not have one. That rules out the obvious design
— a growing log of offers, capped at N — because "the newest N of the union" is
not a function of the union once anything has been dropped: merging A and B and
then C can evict an envelope that merging all three at once would keep, and the
two orders then disagree forever.

So the state is not a log. It is a map from **(sender, recipient)** to that
pair's single latest envelope, and merge is the per-key maximum under a total
order. Per-key max of a totally ordered set is a join-semilattice for free, with
no eviction rule to get wrong — and it is all a rendezvous needs, since nobody
wants the offer before last.

The total order is `(seq, blake3-ish id)`. The id exists only to break a tie
between two envelopes sharing a `(from, to, seq)` — a signer misbehaving. Without
it the merge would depend on arrival order in exactly the case that most needs
to converge.

### Bounding a room

A rendezvous has to forget: a peer that left an hour ago is worse than no peer
at all, because somebody dials it and waits for a timeout. Both halves of the
bound are deliberate, and one of them is deliberately *not* in the contract.

**Caps, in the contract.** Thirty-two peers per room and thirty-two directed
messages, capped separately — one shared cap lets a room fill with offers and
leave no slot for a hello, which is a room nobody new can enter, or the reverse,
a room where no handshake completes. One sender may hold four directed slots.
When a group is full the envelopes with the smallest `blake3(room ‖ sender ‖
recipient)` stay: eviction by a total order on *keys* is a function of the
union, where "keep the newest N" is not, which is the trap the log design falls
into. The room is in the hash, so every room draws again and a key ground out to
win one room's lottery wins nothing in the next. A full room is at most 36
envelopes and about 1.2 MB.

**Expiry, from outside the state.** The room id carries the half hour it belongs
to, so a topic's peers move to an empty contract twice an hour and the one they
left goes unsubscribed. The contract never knows, and the merge needed no change
for it.

That was the third design tried. A clock in the merge — `freenet_stdlib::time`
exists — makes the merge stop being a function of its inputs: the state it
produces, lawful when produced, is one the same contract rejects minutes later.
Dated envelopes keep the merge pure and converge, and hand every peer a
room-wipe, since one envelope dated far enough ahead expires everybody else.
Both are `cargo test` cases here rather than paragraphs, because a rejected
design that is only written down is a design somebody re-proposes:
`a_clock_in_the_merge_makes_the_contracts_own_output_illegal_later` and
`a_sender_declared_expiry_would_let_one_peer_empty_the_room`.

**Rate limiting is the client's.** A contract has no memory of earlier updates
and may not read a clock, so it cannot pace anybody; what it can do is cap. The
app's side allows a dozen publishes per topic, refilled one per ten seconds
([src/net/freenet-signaling.js](../../src/net/freenet-signaling.js)).

## Layout

| Path | What it is |
|---|---|
| [src/lib.rs](src/lib.rs) | The contract: envelopes, the join, the caps, the four entry points |
| [examples/gen_states.rs](examples/gen_states.rs) | Writes the signed fixtures the verifier replays |
| [test/proof.mjs](test/proof.mjs) | The end-to-end run: a node, a published page, two tabs |
| [web/src/main.js](web/src/main.js) | The proof scenario: hello, offer, answer, data channel |
| [web/src/rendezvous.js](web/src/rendezvous.js) | Joining one room, publishing, subscribing |
| [test/api-behaviour.md](test/api-behaviour.md) | **Four client-API behaviours that cost real time** |
| [test/fixtures/](test/fixtures/) | States written by the Rust side, read by the JS tests |

Two modules the proof used now live in the app, and the proof imports them from
there — the wire format and the key derivation have to agree with this contract
exactly, and two copies of a thing that must agree exactly is how it stops
agreeing:

| Path | What it is |
|---|---|
| [src/net/freenet-envelope.js](../../src/net/freenet-envelope.js) | Signing, verifying, and the CBOR the contract reads |
| [src/net/freenet-room.js](../../src/net/freenet-room.js) | Deriving a room's id and contract key, and the epoch |
| [src/net/freenet-signaling.js](../../src/net/freenet-signaling.js) | The app's discovery mechanism built on all of it |

So `test/wire.test.js` tests the app's codec, not a copy of it, and the proof
addresses the rooms the app addresses.

## Running it

```sh
./build.sh              # build, test, verify the merge laws, run the proof
./build.sh --quick      # everything but the two browsers
node test/proof.mjs --stun stun:stun.l.google.com:19302
```

The proof starts its own local-only node on port 7512, with its own config, data
and log directories in a temporary folder, and removes them afterwards. An
installed network node is never touched and nothing is published to the public
network.

Needs the Rust toolchain with `wasm32-unknown-unknown`, Node 22+, `freenet` and
`fdev` on `PATH`, and Chrome (or `CHROME_PATH`).

## Things worth knowing before building on this

**Read [test/api-behaviour.md](test/api-behaviour.md) first.** Four client-API
behaviours do not match the shape of the API — most importantly, the `subscribe`
flag on `get` and `put` does not deliver notifications, and asking both that way
and explicitly leaves a peer with none at all. The code here looks arbitrary
without that page.

**The room address depends on the exact WASM bytes.** `instance` is derived from
`blake3(contract.wasm)`, and a Rust build is not bit-reproducible across
toolchain versions — so a peer that compiled the contract itself, with a
different compiler, derives a *different* room and meets nobody. Peers must ship
byte-identical contract code. That is why `test/fixtures/contract.wasm` is
committed next to the id it hashes to: the key test is only meaningful if both
halves of the pair are fixed. For a real deployment the contract is a build
artifact to publish and pin, not something each client compiles.

That is no longer advice, it is enforced in three places. **`public/rendezvous.wasm`
is committed** and `freenet/rendezvous/pinned.sha256` holds its digest;
`scripts/build-contracts.sh` refuses to overwrite the committed copy with a
rebuild whose bytes differ, since a toolchain difference alone is enough to cause
that and means nothing changed; and every release records the hash it went out
with, so `npm run release:freenet` refuses a release whose contract differs from
the last one's unless it is told to move every room on purpose (docs/FREENET.md
§6 Phase 4, §12.6).

The reason it is enforced now and was advice before: the contract used to be
loaded only inside a container, so its bytes were a detail of one build. Every
copy of the app may now use it — the open-web build talks to a node when it finds
one — so those bytes are the protocol, and two builds disagreeing about them is
the network splitting in two (docs/FREENET.md §12).

**This was proven with two browsers against one node.** That exercises the
contract, the subscription, the signatures and the whole WebRTC handshake, which
is what the open question was. It does not exercise contract state moving
*between* nodes on the real network. That is the next thing to measure, and the
remaining risk is latency rather than feasibility: a rendezvous is only useful if
an answer comes back in seconds.

**A room's address depends on the clock as well as the bytes.** Two peers meet
only if they agree on which half hour it is, give or take the five-minute
overlap each of them keeps (see below). A clock wrong by more than that meets
nobody.
