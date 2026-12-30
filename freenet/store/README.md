# store: The Social's storage, as a Freenet delegate

**Status: shipped.** This is where a Freenet build of The Social keeps
everything — identity keys, posts, blobs, chats, groups. It is a Freenet
*delegate*: a WebAssembly module the node runs on the device, with a persistent
secret store the node encrypts at rest.

`sh ../../scripts/build-store-delegate.sh` builds it to `public/store.wasm`,
which `npm run build:freenet` then bundles. `cargo test` checks the framing and
the authorisation rule off-wasm.

---

## Why a delegate and not a contract

Freenet's web sandbox withholds IndexedDB ([docs/FREENET.md](../../docs/FREENET.md)
§2.1), so the app needs somewhere else to put its data. There were two candidates
and the obvious one is wrong.

A **contract** is the network's shared, replicated state. It is also permanent:
published is published, and the address *is* the hash, so nothing can be
withdrawn. The Social is local-first — a profile is deleted by deleting it, and
a post is unpublished by removing it from a log — and that model cannot be built
on a store that only ever accumulates. §6.1 of the Freenet document works
through this at length; the conclusion is that nothing of the app's own state
belongs in a contract, not even the parts that are public and signed anyway.

A **delegate's secret store** is the opposite: local to the device, encrypted by
the node, and deletable. That is exactly IndexedDB's shape, which is why the
~28-method backend interface ports onto it without the app noticing.

## The interface

One request in, one response out, both raw bytes:

```
request:  u8 op | u32 LE id | u16 LE keyLen | key | value
response: u32 LE id | u8 status | body
```

`id` travels inside the payload because a `DelegateResponse` names the delegate,
not the request it answers — the client needs it to pair the two up
([freenet-kv.js](../../src/core/freenet-kv.js)).

| op | | op | |
|---|---|---|---|
| 1 | `GET` | 6 | `WHOAMI` |
| 2 | `SET` | 7 | `LEN` |
| 3 | `DEL` | 8 | `SET_MANY` |
| 4 | `HAS` | 9 | `DEL_MANY` |
| 5 | `LIST` (by prefix) | | |

Status is `0` ok, `1` not found, `2` error, `3` forbidden.

`SET_MANY` and `DEL_MANY` exist because a round trip costs 0.3 ms and a write
costs 14 ms whether it arrives alone or in company: batching is what makes a
flush of 300 records cost 16 calls instead of 300. They are capped at 128 per
call — 500 in one call completed in 7 s, 1,000 were killed with "execution
timeout", and that error arrives at connection level and takes the socket with
it. The measurements are in [docs/FREENET.md](../../docs/FREENET.md) §9.

## What makes the store the app's own

A delegate is shared by every app on the node that knows its bytes — this was
measured, not assumed: a second web contract carrying the same delegate read the
first one's keys and listed all of them. So the delegate is parameterised by the
contract instance id of the app allowed to use it, and checks that against the
origin the *node* attests:

```rust
pub fn authorised(parameters: &[u8], origin: Option<&MessageOrigin>) -> bool {
    if parameters.len() != 32 { return false; }
    match origin {
        Some(MessageOrigin::WebApp(id)) => id.as_bytes() == parameters,
        _ => false,
    }
}
```

Two deliberate choices in four lines. Empty or short parameters refuse
*everyone*: a build that forgot to parameterise the delegate locks the app out
of its own data, loudly, rather than opening it to every app on the node,
quietly. And every origin that is not a web app is refused, including another
delegate — a plain WebSocket client with no web contract is refused by the node
before it even gets here.

The origin cannot be forged by the page, because the page does not supply it.
`WHOAMI` returns it so the app can see which store it is talking to.

## Tests

`cargo test` runs 8 of them, all off-wasm, because `answer()` is split out from
the `#[delegate]` entry point for exactly that reason: the owning app is
allowed, another app and a caller the node did not attest are refused, a store
with no owner configured refuses everyone, a request round-trips through the
framing, and a truncated request — or a batch cut short — is refused rather than
read past its end.

Note the two cargo features. `freenet-main-delegate` gates both the exported
`process` and the manifest link section, and `contract` is what
`freenet-stdlib` needs for `DelegateInterfaceResult::into_raw`. Build the wasm
with **both** — without the first, the build silently produces a 95-byte module
with no exports — and with **neither** for a host `cargo test`, which is why
`default = []`. `Cargo.toml` says this again at the point where it matters.
