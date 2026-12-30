# kvprobe: what a Freenet delegate's secret store can actually do

**Status: measured, and kept.** A throwaway delegate that exposes its secret
store as a key-value store, a page that hammers it, and a runner that publishes
both to a disposable node. It answered the one question that gated Phase 1 —
*is a delegate's secret store a usable local database?* — and the answer was
yes, by a wide margin.

`sh build.sh` builds the delegate; `node test/probe.mjs` runs the whole
measurement. `cargo test` checks the framing off-wasm.

The numbers it produced are tabulated in
[docs/FREENET.md](../../docs/FREENET.md) §9. This README is about why the probe
is shaped the way it is, and it is kept rather than deleted because the next
version of Freenet will change these numbers and somebody will want to re-run
it, not re-derive it.

---

## Why it exists

[docs/FREENET.md](../../docs/FREENET.md) §6.1 listed three ways a Freenet build
could store the app's data, and dismissed the delegate secret store on a claim
that turned out to be wrong — that it was a keyring for a few small secrets
rather than a store. Nothing in the documentation said how large a secret may
be, how fast a write is, how many keys `list_secrets` will return, or whether
any of it survives a restart. Guessing would have decided the architecture of a
whole phase, so it was measured instead.

The design question underneath was *permanence*: if the store could not hold the
app's data, the data had to go into contracts, and contracts cannot be
unpublished. Measuring the store is what dissolved that question rather than
answering it.

## What it does

The delegate ([src/lib.rs](src/lib.rs)) speaks the same shape of framing as the
production store, with three ops that only a probe wants:

| op | | why |
|---|---|---|
| 8 | `SUM` | an FNV-1a digest of a value, computed **in the node**, so corruption is caught on the node's side of the wire rather than only on the page's |
| 9 | `FILL` | write *n* copies of a value in one call, to find where a delegate call is cut off |
| 6 | `WHOAMI` | the origin the node attests, to find out whether one app's store is private from another's |

[test/probe.mjs](test/probe.mjs) publishes the page **twice**, under two
different signing keys, so there are two distinct web contracts carrying
identical code. That is how the privacy question gets a real answer instead of a
plausible one. It also restarts the node mid-run, between writing and reading,
because "persistent" is a word and a restart is a test.

[test/outside.mjs](test/outside.mjs) is a plain Node WebSocket client with no
web contract at all, asking the delegate `whoami`. The node refuses it: "not
supported".

## Two things the probe taught about probing

**Order the phases by what they cost when they fail.** The size ladder ends by
asking for 64 MiB, which the *transport* refuses — `total_chunks 257 exceeds
maximum 256` — and that error kills the socket, taking every phase after it
down. The first version ran the ladder early and reported "the store did not
survive a node restart", which was false: the canary had never been written. The
canary is now written first, the ladder runs last, and each risky phase gets a
socket of its own.

**Pin the digest against known vectors.** The first FNV-1a had a prime of
`0x1000_0000_01b3` — fourteen hex digits where there should be thirteen. The
pinned test vectors caught it in a second. Without them the probe would have
reported every single value as corrupted, and the conclusion drawn from that
would have been the opposite of the truth.

## Cargo features

The same two as the production store, for the same reasons:
`freenet-main-delegate` gates the exported `process` and the manifest link
section, `contract` gates `into_raw`. Both for the wasm, neither for the host
test build, so `default = []`. Build it with `build.sh` and the question does
not come up.
