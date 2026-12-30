# Rendezvous: WebRTC signaling through a Freenet contract

**Status: proven.** Two browsers meet in a Freenet contract and end up talking
directly over a WebRTC data channel, with no tracker and nothing of ours in
between. `./build.sh` builds it and runs the proof.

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
| The merge obeys the laws the network requires | `fdev verify-merge` — the network's own verifier | **245 cases, 0 violations** |
| A fork converges whichever way it arrives | `cargo test` | 8 tests pass |
| The browser and the contract agree on the wire | `node --test` against Rust-generated fixtures | 9 tests pass |
| A browser derives a room's contract key unaided | checked against `fdev get-contract-id` | identical |
| Two browsers meet and talk, with no tracker | `node test/proof.mjs` | **PASS**, 3 runs |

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
room    = blake3("the-social/rendezvous/v1/" || topic)
instance = blake3(blake3(contract.wasm) || room)
```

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

## Layout

| Path | What it is |
|---|---|
| [src/lib.rs](src/lib.rs) | The contract: envelopes, the join, the four entry points |
| [examples/gen_states.rs](examples/gen_states.rs) | Writes the signed fixtures the verifier replays |
| [web/src/envelope.js](web/src/envelope.js) | Signing, verifying, and the CBOR the contract reads |
| [web/src/rendezvous.js](web/src/rendezvous.js) | Deriving a room, joining it, publishing, subscribing |
| [web/src/main.js](web/src/main.js) | The proof scenario: hello, offer, answer, data channel |
| [test/proof.mjs](test/proof.mjs) | The end-to-end run: a node, a published page, two tabs |
| [test/api-behaviour.md](test/api-behaviour.md) | **Four client-API behaviours that cost real time** |
| [test/fixtures/](test/fixtures/) | States written by the Rust side, read by the JS tests |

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

**This was proven with two browsers against one node.** That exercises the
contract, the subscription, the signatures and the whole WebRTC handshake, which
is what the open question was. It does not exercise contract state moving
*between* nodes on the real network. That is the next thing to measure, and the
remaining risk is latency rather than feasibility: a rendezvous is only useful if
an answer comes back in seconds.

**Nothing here prunes.** A room's state keeps one envelope per (sender,
recipient) pair forever. That is bounded by participation rather than by time,
which is fine for a proof and wrong for deployment; a real version needs a TTL,
and a TTL that does not break the merge needs care (the same trap the log design
falls into). `validate_state` does cap a payload at 16 KiB.
