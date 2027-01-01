# The Social on Freenet

Status: published · Last updated: 2027-01-01
· the app is live on Freenet at contract
  `CkqBAtowq3pd9dFPYCxWtQ7qozKrTNmvFXDAJmP7j5bi` (§7.7)
· §5 the rendezvous is built and proven ([freenet/rendezvous/](../freenet/rendezvous/README.md))
· §6 Phase 0 is done: step 1 shipped, step 2 withdrawn (§6.2)
· §6 **Phase 1 is done**: the app runs on Freenet and keeps its data in the node
  ([freenet/store/](../freenet/store/), [freenet-backend.js](../src/core/freenet-backend.js))
· §6 **Phase 2 is done**: it finds its peers there too, through contracts rather
  than trackers ([freenet-signaling.js](../src/net/freenet-signaling.js))
· §6 **Phase 3 is done**: the build offers nothing it cannot do there, says what
  it cannot, and takes a new version of itself without a service worker
  ([freenet-update.js](../src/freenet-update.js), §7.2, §7.3)
· §6 **Phase 4 is done**: the signing key has somewhere to live and a way to
  check a backup of it, and the release is a program that refuses the mistakes
  that cannot be undone ([freenet-release.js](../scripts/freenet-release.js),
  §7.5, §8.1)
· §9 what that store can hold, measured ([freenet/kvprobe/](../freenet/kvprobe/))
· §10 the bugs that were in the way, four of them the same bug
· §11 how a room forgets, and why that could not be a TTL
· §12 **the app was two networks, and is now one** — the worst mistake in this
  implementation, found by using it rather than by a test, and what a node will
  and will not accept from a page (measured)
· §12.9 **a device links across the boundary**, with no room in common and no
  node involved, because the sandbox withholds sockets and not WebRTC

Whether The Social can also be published on the [Freenet](https://freenet.org/)
network, and what it would take. The short answer: publishing the built site is a
two-minute command that produces a page which **cannot run**, because the Freenet
web sandbox withholds IndexedDB, Web Locks, service workers and every outbound
connection except one to the local node. The same sandbox keeps WebCrypto and
WebRTC, so the interesting question is not whether to publish the bundle but
whether to give the app a second storage backend and a second way to find peers.

Both now exist, and both are wired in. The app starts inside a Freenet
container, makes an identity, posts, and finds both still there after a reload —
kept in a delegate running in the node instead of in IndexedDB (§6 Phase 1, §9).
It finds its peers there too: two copies of the app in a container meet through
a contract and talk over WebRTC, with no tracker in reach (§6 Phase 2, §11) —
and a second device links to one of them the same way, which this document had
twice said was impossible (§3.B). What is left of the sandbox's refusals is two
features, both named where they are missing, and a page that keeps itself up to
date by watching its own contract (§6 Phase 3). Publishing it is one command,
which refuses the four mistakes that cannot be undone (§6 Phase 4).

So the compromise DESIGN.md §1 calls unavoidable is not moved to Freenet, it is
removed — and not only inside the sandbox. Any browser that can reach a node uses
the same two modules on the open web, **alongside** the trackers rather than
instead of them. That last word was wrong for a while, and wrong in the code:
until §12 the app picked one mechanism or the other and so ran as two
disconnected social networks. §12 is the correction, and §12.5 is the measured
limit on how far it reaches.

Everything below was measured against Freenet 1.0.2 running on this machine, not
read off a docs page. §2 says how to repeat it.

---

## 1. Which Freenet this is

Two unrelated projects have used the name. The one installed here —
`/usr/local/bin/freenet`, version 1.0.2 — is the current Rust rewrite (formerly
Locutus): a global key-value store whose keys are WebAssembly programs called
**contracts**. The old anonymous datastore with freesites and CHK keys is now
[Hyphanet](https://www.hyphanet.org/) and is not involved.

The pieces that matter here:

| Piece | What it is |
|-------|-----------|
| **Contract** | WASM that owns a blob of state and decides what a valid change to it is. Addressed by the hash of its code plus its parameters. |
| **Delegate** | WASM that runs on *your* device, holds secrets, and acts for you. The app asks it to sign; the key never leaves it. |
| **Web container** | A contract whose state is a `tar.xz` of a static site, signed by the publisher. This is how a UI is distributed. |
| **The node** | A local daemon. It serves the site to the browser over HTTP on `127.0.0.1:7509` and takes commands over a WebSocket at `/v1/contract/command`. |

A published site lives at `http://127.0.0.1:7509/v1/contract/web/<key>/`, where
`<key>` is derived from the container contract and the publisher's Ed25519 key
and never changes. Losing that signing key means the site can never be updated
again.

## 2. What the sandbox actually permits

The node does not serve a site to the browser directly. It serves a **shell**
page that embeds the site in an iframe:

```html
<iframe id="app" sandbox="allow-scripts allow-forms allow-popups
        allow-popups-to-escape-sandbox allow-downloads allow-modals" ...>
```

Note what is absent: **`allow-same-origin`**. The frame therefore has an opaque
origin, and the browser denies an opaque origin all persistent storage. The
frame's own Content-Security-Policy, read off the wire (here from the probe node
on port 7510 — the origin is whichever port the node serves), confirms the rest:

```
sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox
        allow-downloads allow-modals;
default-src http://127.0.0.1:7510 'unsafe-inline' 'unsafe-eval' blob: data:;
connect-src http://127.0.0.1:7510 blob: data:
```

`connect-src` is the node and nothing else. The shell does inject a `WebSocket`
shim that proxies the app's sockets through the parent frame, which looks like a
way out, but the bridge checks the destination:

```js
// Security: only allow WebSocket connections to the local API server itself.
var httpProto = u.protocol === 'wss:' ? 'https:' : 'http:';
if (httpProto + '//' + u.host !== LOCAL_API_ORIGIN) { /* refuse */ }
```

So there is no outbound socket to anywhere but the node, by design and not by
configuration.

### 2.1 Measured

A probe page exercising the APIs this app relies on, published to a local-only
node and run in headless Chrome inside the real shell:

| API | Result | What depends on it |
|-----|--------|--------------------|
| `isSecureContext` | **yes** | preflight ([bootstrap.js:121](../src/bootstrap.js#L121)) |
| WebCrypto Ed25519 / X25519 | **yes** | every signature and sealed box ([crypto.js](../src/core/crypto.js)) |
| WebRTC data channel | **yes** | the transport ([peer.js](../src/net/peer.js)) |
| STUN, server-reflexive candidate | **yes** | NAT traversal — the frame has real egress |
| Web Worker from a blob | **yes** | image resize, video encode |
| WebAssembly | **yes** | the video encoder |
| BroadcastChannel | **yes** | tab-to-tab signaling ([local-signaling.js](../src/net/local-signaling.js)) |
| `fetch` within the contract | **yes** | bundled assets |
| **IndexedDB** | **denied** — `SecurityError`, "access … is denied in this context" | the entire store and blob store |
| **Web Locks** | **denied** — `SecurityError` | the profile lock and tab handover ([profile-lock.js](../src/profile-lock.js)) |
| **StorageManager** | **denied** — not supported in this context | `persist()`, quota |
| **Service worker** | **denied** — "sandboxed and lacks the `allow-same-origin` flag" | offline start, Web Push |
| **WebSocket to any other host** | **refused by the bridge** | tracker signaling ([tracker-signaling.js](../src/net/tracker-signaling.js)) |
| **`fetch` to any other host** | **blocked by CSP** | `trackers.json`, push endpoints |
| **`getUserMedia`** | **denied** — "Invalid security origin" | recording video from the camera |
| `document.featurePolicy.allowsFeature('camera')` | **false** — so Chromium says no before the call does | which is what the composer asks ([video-record.js](../src/ui/lib/video-record.js)) |
| `PushManager`, `Notification` | **present, and useless**: `Notification.permission` is already `denied` and there is no worker to receive a push | the switch Phase 3 stopped offering ([NoticesCard.jsx](../src/ui/pages/network/NoticesCard.jsx)) |

To repeat it: start a node that touches nothing — `freenet local --ws-api-port
7510 --config-dir <dir> --data-dir <dir> --log-dir <dir>` — then `fdev website
init <name>` and `fdev -p 7510 website publish <dir> --key <name>`. The probe
must post its results to the parent frame; `Runtime.evaluate` lands in the shell,
not in the app.

### 2.2 The consequence

`npm run build && fdev website publish dist/ --key the-social` succeeds. The
bundle is **571 KB** compressed — against a 50 MB ceiling and a 500 KB target,
so size is a non-issue. And the resulting page does not work.

It used not to fail *well* either: preflight checked only `isSecureContext` and
WebCrypto ([crypto.js:16](../src/core/crypto.js#L16)), both of which pass, so the
app cleared its support check and then threw on `indexedDB.open` in
[bootstrap.js:145](../src/bootstrap.js#L145) — a stack trace where a sentence
belongs. **Fixed** (§6, step 1): preflight now opens a database to find out
([support.js](../src/core/support.js)), and a browser that refuses storage is
told so, with the browser's own reason under the explanation. That does not make
the app run here — nothing could, without somewhere to keep an identity — but it
is the difference between a page that explains itself and one that is stuck on
"Starting…".

**And the page does run now.** `npm run build:freenet` produces a bundle that
starts in the container and keeps its data in the node (§6, Phase 1). Getting
there needed the storage backend, a build without the app's own CSP, and three
bug fixes that had nothing to do with storage (§10). The sandbox still withholds
everything §2.1 says it does; what changed is that the app no longer needs the
parts it withholds.

## 3. Three ways to go

### A. Publish the bundle as it stands

Cost: minutes. Result: a broken page. Not worth doing, and worth *not* doing —
a dead copy of The Social at a permanent Freenet address, which can never be
withdrawn because the address is the key, is worse than no copy.

### B. A Freenet build of the existing app

Keep the architecture; replace the two things the sandbox forbids.

**Storage. — Built; see §6 Phase 1 and §9.** `openBackend()` in
[bootstrap.js](../src/bootstrap.js) is the only place a
backend is chosen, and [memory-backend.js](../src/core/memory-backend.js) already
proved the interface is implementable — about 28 methods over messages, metadata,
blobs, chat messages, chat sessions, groups, group chains and strands.
[freenet-backend.js](../src/core/freenet-backend.js) persists through the node
rather than IndexedDB, and it puts *everything* in a delegate's secret store —
not only what must be private. Nothing moves into a contract; §6.1 says why, and
why that is the better answer.

Delegate secrets are stored encrypted on the device, which is the right home for
them. **They do not sync between devices**
([freenet-core#3050](https://github.com/freenet/freenet-core/issues/3050)) — and
for a local replica that is the correct behaviour, not a limitation: local
storage is supposed to be local.

This document concluded from that, twice, that **device linking** was absent in a
Freenet build. It is not, and Phase 3 measured it: linking
([pairing.js](../src/net/pairing.js)) never moves a secret. The new device makes
its own device key, the main device signs a `device` message for it, and the logs
are copied over a connection the two devices make between themselves — a
connection that inside a container comes from a contract, like every other. Two
tabs of one container link in about four seconds
([test/e2e/freenet-rendezvous.js](../test/e2e/freenet-rendezvous.js)). What
#3050 actually prevents is two devices *sharing one delegate store*, which is
something the app never wanted.

**Discovery.** This is the part that is better on Freenet than off it. DESIGN.md
§1 calls tracker signaling "the one unavoidable compromise" — public
infrastructure we do not run, which the app depends on to introduce two browsers.
In the sandbox that compromise is simply unavailable. But WebRTC works and STUN
egress works, so what is missing is only the introduction, and a contract is a
rendezvous: peers put signed offers under a contract keyed by the room hash
([rooms.js](../src/net/rooms.js) already computes those), subscribe to it, and
read answers back as update notifications. The result needs no trackers at all,
and the compromise goes away rather than moving.

What stays lost: Web Push and lock-screen notifications (no service worker),
camera recording (importing a file still works), and the offline start the worker
provides — though the node serves the contract locally, so the site itself is
already offline-first in a way Cloudflare cannot be.

**Also required.** Freenet demands a merge that is an *idempotent commutative
monoid*, and the network deprioritises contracts that violate it. The log model
nearly is one already: entries are signed, `seq`-ordered from 1, and
union-of-entries is commutative and idempotent.

The apparent gap is the fork case — [store.js](../src/core/store.js) reports
`conflict` when two entries share a `seq` with different signatures and keeps
whichever arrived first, which is order-dependent. An earlier draft of this
document concluded that the fix was a deterministic tie-break in `store.js`.
**That was wrong**, and §6.2 says why: picking a winner destroys the evidence
that a fork *is*. The contract does not have to pick. A contract whose state is
the set of signed entries, keyed by `(seq, sig)`, converges by union — both
branches are kept, which is a join-semilattice for free — and the single-writer
rule stays where it belongs, in the client reading that state. Convergence at
the contract layer, policy at the client layer, and no history is rewritten by
either.

### C. A Freenet-native rebuild

Logs as contracts and the follow graph as subscriptions, with no WebRTC layer at
all — the node does the routing. Cleanest fit to the platform, and it discards
the part of this project that is actually novel: that the browser is the whole
node and needs nothing installed. A visitor would have to install Freenet first.

## 4. What I would do

**B — and the "not yet" has mostly been answered by doing it.**

The honest position is that The Social and Freenet solve the same problem twice
and meet badly at the sandbox. What Freenet genuinely adds is a *second* front
door — an address nobody can take away, reachable when `thesocial.website` is
not, which is the one failure the current design has no answer for: the CDN is
replaceable in an afternoon, but only by someone who still has somewhere to
replace it with.

What argues for waiting: the gaps are in Freenet, not in us. No cross-device
delegate secrets means no device linking. No service worker means no
notifications. Both are on their side of the line and both are moving. Neither
stops the app from running, which is now a measured statement rather than a hope
— it runs (§6, Phase 1).

What I would do now, in order, none of it wasted if the answer later is no:

1. ~~**Make the app say what is wrong.**~~ **Done** — preflight now asks about
   storage by opening a database (§6, Phase 0). Worth doing on its own merits:
   private browsing modes hit the same wall.
2. ~~**Fix the fork tie-break** in [store.js](../src/core/store.js).~~
   **Withdrawn** — the step was wrong, and §6.2 says why.
3. ~~**Prove the rendezvous.**~~ **Done** — see §5.
4. ~~**Then decide**, with a measurement instead of an estimate.~~ The
   measurement is §9, and what it decided is §6.1: nothing has to move into a
   contract, so nothing has to become permanent. Storage is built and the app
   runs on it (§6, Phase 1).

Phase 4 is done as well: the signing key has somewhere to live, with the
custody facts measured rather than assumed (§8.1), and the release is a program
that will not publish the wrong bytes to an address nobody can replace (§7.5).
Discovery through contracts is Phase 2's and the shell is Phase 3's, both done.
One thing remains unmeasured throughout — how any of this behaves between two
nodes on the real network, rather than one local one (§7.6).

## 5. Step 3, done: the rendezvous works

Built and proven in [freenet/rendezvous/](../freenet/rendezvous/README.md). Two
browsers meet in a Freenet contract and end up talking directly over a WebRTC
data channel, with no tracker and nothing of ours in between:

```
PASS  two browsers met through a Freenet contract and talked over WebRTC.
PASS  the only socket either opened was to the node (2 in total).
PASS  both derived the same room contract: ErYR3SKcWUh6gXyDhkuoSDAx2grCM9N11WuTnAkP9syL
```

One contract instance is one room, with the room id as the contract's
parameters, so peers derive the same key from a topic without being told it —
the property an info-hash gives a tracker swarm, which is what lets this replace
one. A browser derives it unaided, and the derivation was checked against `fdev
get-contract-id`.

The state had to be designed around Freenet's merge law rather than adapted to
it afterwards. A capped log of offers does **not** converge — "the newest N of
the union" stops being a function of the union once anything is dropped — so the
state is a map from (sender, recipient) to that pair's latest envelope, merged
by per-key maximum, which is a join-semilattice for free. `fdev verify-merge`,
the network's own verifier, runs **245 cases across 14 properties with no
violations**.

What this changes for §4: the load-bearing unknown is retired, and the answer
was yes. One caveat from the proof has since been dealt with — nothing pruned,
and now the room has caps and an expiry (§6 Phase 2, §11). One stays: it was two
browsers against **one** node, which exercises the contract, the subscription,
the signatures and the whole handshake, but not contract state moving between
nodes on the real network. The remaining risk there is latency, not feasibility
(§7.6).

The wider point stands independently of whether a Freenet build ever ships.
DESIGN.md §1 calls tracker signaling "the one unavoidable compromise". For
anyone running a node it is now avoidable, on the open web as much as inside the
sandbox — and that is worth having on its own. Since Phase 2 the app itself does
it, not only the proof.

One thing found along the way that cost the most time, recorded in
[test/api-behaviour.md](../freenet/rendezvous/test/api-behaviour.md): the
`subscribe` flag on `get` and `put` **does not deliver update notifications**,
and asking both that way and explicitly leaves a peer with none at all — a room
that looks joined and is deaf. Three other client-API behaviours there are worth
reading before writing a second Freenet app.

## 6. The implementation, step by step

What follows assumes option B from §3: the existing app, with the two things the
sandbox forbids replaced. Steps are ordered so that each one can be finished and
judged on its own, and so that the first two are worth doing whatever is decided
about Freenet.

### Phase 0 — groundwork that stands alone

**1. Make preflight tell the truth. — Done.**
[bootstrap.js](../src/bootstrap.js) checked `isSecureContext` and WebCrypto,
both of which pass in the sandbox, so the app cleared its support check and threw
at `indexedDB.open`. Preflight now asks about storage by *opening a database*
([support.js](../src/core/support.js)), which is the only way to ask: every
browser has an `indexedDB`, including those that refuse to open one. Both
refusal shapes are handled — thrown by `open()` in a sandboxed frame, reported on
the request elsewhere — and the browser's own words are shown under the
explanation. Covered by [test/support.test.js](../test/support.test.js) and, in
a real browser with the refusal injected, by
[test/e2e/no-storage.js](../test/e2e/no-storage.js).

Web Locks was *not* added to preflight, deliberately. It looks like a peer of
IndexedDB and is not: [profile-lock.js](../src/profile-lock.js) treats it as
optional on purpose — "there the app runs unprotected, as it did before any of
this existed" — so making it a hard requirement would refuse browsers the design
accepts. See §6.2 for the related defect that was found and left alone.

**2. ~~Make the fork tie-break deterministic.~~ — Withdrawn.** This step was
wrong. See §6.2.

### Phase 1 — storage — **done**

**3. Decide what a log *is* on Freenet, and accept what that costs. — Answered,
and the cost turned out to be none.** §6.1: a delegate's secret store is a real
local store, so nothing has to move into a contract and nothing has to become
permanent. The logs stay local and peer replicated, and `purge`/`setRefuse` keep
meaning what they mean.

**4. Write `FreenetBackend`. — Done.** The backend was a single, well-defined
seam — about 28 methods over messages, metadata, blobs, chat messages, chat
sessions, groups, group chains and strands — and
[memory-backend.js](../src/core/memory-backend.js) was the proof it could be
implemented in isolation. It is now implemented twice over, and
[test/freenet-backend.test.js](../test/freenet-backend.test.js) runs one
conformance suite against *both*, so "the same interface" is checked rather than
asserted. Where things go:

| What | Where it goes |
|---|---|
| Signed logs, strands, chat messages, sessions, groups, chains | `t/<table>/<n>`: 16 segments a table, a map of id to record |
| Identity keys, settings, read marks, mutes | `m/<key>`: one secret each, written rarely, read individually |
| Blobs (images, video segments) | `b/<hash>`: one secret each — immutable, and never loaded at startup |

Blobs get a secret each because they are content-addressed and immutable, so a
segment would be rewritten for nothing, and because they are the one big thing
here: the app's own ceiling is a megabyte a blob
([feed.js](../src/core/feed.js) `LIMITS.manifestBytes`), comfortably inside the
store's 16 MiB, so a blob is never split. The identity gets one of its own so
that nothing else is rewritten when it changes.

Three pieces, because each is wanted separately:
[freenet-container.js](../src/core/freenet-container.js) answers "is this a
Freenet page?" and has no dependencies, so every build can ask;
[freenet-kv.js](../src/core/freenet-kv.js) is the delegate client and pulls in
Freenet's WebSocket SDK; [freenet-backend.js](../src/core/freenet-backend.js) is
the interface and takes any store, which is what lets the tests drive it against
a fake one.

**5. Wire it in. — Done.** `openBackend()` in
[bootstrap.js](../src/bootstrap.js) is the one branch, and the Freenet modules
are behind a dynamic `import()`: the SDK is 225 kB, the web build never needs a
byte of it, and the service worker is told not to precache the chunk
([vite.config.js](../vite.config.js) `NOT_PRECACHED_PREFIXES`) — deferring it
would still have downloaded it to everyone at install.

Two more things the wiring needed, both found by running it rather than by
reading:

- **Preflight must not ask about storage here.** It asks by *opening a database*
  (§6 step 1), and in a container the answer is no. It is skipped by where the
  page is served from, not by whether the probe happened to pass, so an ordinary
  browser is still told the truth.
- **Profiles share one store.** A node serves one copy of the app, so
  `?profile=` cannot hand out a separate database the way a browser does. Every
  key carries the profile as a prefix; without it two profiles would quietly
  share one identity.

**Proven end to end**, not only in unit tests:
[test/e2e/freenet-storage.js](../test/e2e/freenet-storage.js) publishes the
build to a throwaway node, lets the app make a profile and post inside the real
sandbox, reloads the page, and finds no welcome form and the post still in the
feed. It is skipped with a line, not a failure, where `freenet`/`fdev` or the
Rust toolchain are missing.

Driving it needed one new thing in the harness. The app runs in a frame
sandboxed without `allow-same-origin`, so Chrome isolates it as a target of its
own and nothing addressed to the tab — neither `Runtime.evaluate` nor
`addScriptToEvaluateOnNewDocument` — reaches inside it. Opening the frame's own
URL instead is no way round it: the shell redirects back to itself.
`openPage(url, { frames: true })` and `page.frame()`
([chrome.js](../scripts/lib/chrome.js)) attach to the frame's target, which is
the only way to see the app at all.

**6. A Freenet build target.** This was Phase 3's, and one part of it could not
wait: inside a container the app must **not** carry its own
Content-Security-Policy. Two policies on one document are enforced as their
intersection, and the app's `script-src 'self'` refuses the node's injected
WebSocket shim — so the shim never loads, the unshimmed socket is refused too,
and the app waits for ever on a store it cannot reach. `FREENET=1` leaves the tag
out (`npm run build:freenet`). It is not a loosening: the node's own policy still
applies to that frame and is stricter than ours.

### Phase 2 — discovery — **done**

**6. Productionise the rendezvous. — Done.** The proof worked and its merge was
verified, but a room kept one envelope per (sender, recipient) pair forever. It
now has both halves of a bound:

*Caps, enforced in the contract.* Thirty-two peers per room and thirty-two
directed messages, capped separately so a room cannot fill with offers and leave
no slot for a hello — a room nobody new can enter — nor the reverse, a room where
no handshake completes. One sender may hold four of the directed slots. When a
group is full, the envelopes with the smallest `blake3(room ‖ sender ‖
recipient)` stay: eviction by a total order on keys is a function of the union,
where "keep the newest N" is the trap the log design falls into. The room is in
the hash, so each room draws again, and a key ground out to win one room's
lottery wins nothing in the next.

*Expiry, from outside the state.* §11 — this is the part that had to be answered
rather than written, and the answer is that a room does not forget, it **stops
being that room**: the room id carries the half-hour it belongs to, so every
topic moves to an empty contract on the hour and the half hour, and the one it
left goes unsubscribed. Two measured dead ends are recorded there as tests
rather than as paragraphs.

*Rate limiting.* A contract cannot do it — it has no memory of earlier updates
and may not read a clock — so what is enforceable there is the caps, and the
pacing is the client's: a dozen publishes per topic, refilled one per ten
seconds, which is several connections' worth and not an unbounded write loop
([freenet-signaling.js](../src/net/freenet-signaling.js)).

**7. Teach the network layer to use it. — Done.**
[freenet-signaling.js](../src/net/freenet-signaling.js) presents the same
discovery interface as [tracker-signaling.js](../src/net/tracker-signaling.js)
and [local-signaling.js](../src/net/local-signaling.js) — `join`, `leave`,
`stop`, `occupancy`, a `peer` event — so [network.js](../src/net/network.js)
treats contracts as a third mechanism beside trackers and tabs, and
[rooms.js](../src/net/rooms.js), the swarm and the transport are unchanged.
Inside a container the "find peers over the internet" setting enables it instead
of the trackers, which is one question either way, since there the trackers are
not a compromise but unreachable.

What it does: one socket to the node for every room; a fresh Ed25519 key per
session rather than the profile's, because a room already says which author it
is about and a long-lived signing key would tie every room a device joins
together; one hello per room, since the contract holds it and a peer arriving
later reads it out of the room's state. Either side may dial, as with a tracker,
and when both dial at once the connection the smaller public key initiated is the
one kept.

Proven twice over: [test/freenet-signaling.test.js](../test/freenet-signaling.test.js)
drives two instances against a stub node, and
[test/e2e/freenet-rendezvous.js](../test/e2e/freenet-rendezvous.js) runs two
copies of the whole app inside a container until each lists the other as a peer
"via freenet" — which in there can only have come from a contract, since no
tracker is reachable and two opaque origins cannot even reach each other over
`BroadcastChannel`. It takes about a second.

### Phase 3 — the shell — **done**

**8. A second build target, and what it must not offer. — Done.** `npm run
build:freenet` does the three things that could not wait (Phase 1): it leaves out
the app's own Content-Security-Policy, it builds the two contracts beside the
site, and it writes no service worker. What Phase 3 added is the trimming — and
the trimming turned out to be about the *interface*, not the bundle:

- **No lock-screen notifications.** `PushManager` and `Notification` are both
  present in the container and `'serviceWorker' in navigator` is true, so the
  feature test said yes and the app offered the switch. Pressing it asks for a
  permission the frame has already refused — `Notification.permission` is
  `denied` before anything is asked, measured — and the answer the card has for
  that is "this browser is refusing notifications. Allow them for this site,
  then try again", said to somebody who was never asked and has nothing to
  allow. `pushSupport()` now answers
  "not here" by *where the page is served from*, and the card drops both push
  switches rather than disabling them — one sentence takes their place
  ([NoticesCard.jsx](../src/ui/pages/network/NoticesCard.jsx)).
- **No recording from the camera.** Already absent, as it happens: the composer
  asks the permissions policy first, and in the container `camera` is denied, so
  the button was never drawn — the same rule the push switch follows
  ([NOTIFICATIONS.md](NOTIFICATIONS.md) §5.2: a feature that cannot work is one
  disabled feature, never an error anybody reads), written there for sites whose
  headers forbid the camera. That is a Chromium answer, though, and a browser
  that exposes no policy API is taken at its word — so the question is now asked
  directly as well ([video-record.js](../src/ui/lib/video-record.js)).
  `getUserMedia` there fails with "Invalid security origin", measured.
- **The bundle is not trimmed**, deliberately. Between them, push (five modules)
  and the recorder (two) are some 77 kB of source, most of it comment, against an
  archive of 680 kB of minified and compressed output — and both are entangled
  with code the build does need: a wake key is a message in a conversation, and a
  recorded clip is prepared by the same encoder an imported one is. Dropping them
  needs a build-time flag, which would then have to be kept in step with the
  runtime check that decides what the interface offers; two answers to one
  question, to shave a fraction off an archive. What matters is that nothing is
  *offered* that cannot work, and that is now true by test.

**9. The update affordance. — Done.** No service worker means the web build's
update path is gone, and §7.3's measurement said what replaces it: a page can
watch its own contract. [freenet-update.js](../src/freenet-update.js) does,
[main.jsx](../src/main.jsx) starts it inside a container and nowhere else, and
the rule for *when* a running page may be replaced is now one module both
mechanisms import ([new-build.js](../src/new-build.js)) rather than two copies of
the same paragraph.

It is not as simple as "reload on the notification", and the reason is §7.2: the
contract's state is new about half a minute before the node serves the new files.
A page that reloads at once gets the build it already had, reads the new version
out of the contract on the way up, and concludes it is current — the update is
not late, it is lost. So the notification starts a wait, and the page reloads
when the `index.html` the node serves it stops being the one it is running.
[test/e2e/freenet-update.js](../test/e2e/freenet-update.js) publishes twice under
a running tab: the tab takes the new build on its own in about 31 s, a tab
somebody has touched stays on the old one, and the next load gets it.

**10. Say what is missing, in the interface. — Done.** A card that appears only
where a node is serving the app
([FreenetCard.jsx](../src/ui/pages/network/FreenetCard.jsx)): three things that
are different — the data is in the node, the peers came from contracts, a new
version arrives by itself — and the two that are missing, each with its reason.
Around it, the words that were wrong there are now right:

- a peer introduced by a contract reads "Freenet" rather than the raw source word
  `freenet`, in all seven languages
  ([StatusCards.jsx](../src/ui/pages/network/StatusCards.jsx));
- the discovery switch, its description, the author-rooms description, the
  "nothing is connected" line and the status card's own title follow the
  mechanism, because inside a container "public WebTorrent trackers" describes
  something that is not switched off but unreachable
  ([DiscoveryCard.jsx](../src/ui/pages/network/DiscoveryCard.jsx)). The switch
  reads what `network.js` dispatches on, so it cannot describe one thing and do
  another;
- and one warning is now *not* shown: WebKit's seven-day sweep of
  script-writeable storage cannot reach a container's data, because there is
  none — it is in the node. A reader on an iPhone was being told their posts
  were at risk in a store that does not hold them
  ([storage-risk.js](../src/ui/lib/storage-risk.js)).

**Device linking is not in the list**, and that is the finding of this phase: it
was expected to be absent (§3.B) and it works. See §3.B for why the inference was
wrong; the e2e now links a second device inside a container so that it stays
true.

### Phase 4 — publishing — **done**

**11. Key custody, then the pipeline. — Done**, and they turned out to be one
thing: [scripts/freenet-release.js](../scripts/freenet-release.js), run as
`npm run release:freenet`, resting on the custody facts §8.1 now measures
instead of assuming.

The release cannot run in CI and never will. Publishing needs a running node and
the signing key, and the key is precisely the thing that must not live in a CI
secret: there is no revoking it, and no moving the address away from whoever
takes it (§7.1). So everything the web release gets from a workflow file
([DEPLOY.md](DEPLOY.md)) had to go somewhere, and it went into the command.

Before it publishes anything, it refuses:

| It refuses | Because that mistake has no undo |
|---|---|
| while a signing key is anywhere git can see | a push publishes it, and nothing can be taken back or moved |
| any commit but the one the remote has (`--pull` takes it first, `--allow-unpushed` overrides) | the web deploy *is* a push ([DEPLOY.md](DEPLOY.md)), so a release of anything else puts a version on Freenet that is on no other machine and in no history — and the record would name a commit nobody can look up. Ahead, behind and diverged are each said by name rather than averaged over |
| a working tree with uncommitted changes (`--allow-dirty` overrides, and the record then says so) | a release is identified by its commit; a build from a dirty tree is identified by nothing |
| a directory that is not a Freenet build | the web build carries its own `Content-Security-Policy`, which refuses the scripts the node injects into that frame — so the page can never reach its node. `fdev` would publish it happily (§10) |
| a rebuilt `rendezvous.wasm` (`--move-rooms` to mean it) | a room *is* that contract's bytes, so a rebuild moves every room, and the people in one then meet nobody but others on that release (§7.1, §11) |
| a build whose tests fail | the web build reaches the edge only if the tests pass; this is the same rule, in the only place it can live here |
| to create a key, ever | `fdev website init` writes the only copy there will ever be. That is a thing to do once, deliberately, having read §8.1 — not something a release does on your behalf |

After it publishes comes the step §7.2's 26 seconds make necessary: it asks the
node for the `index.html` it is serving, every three seconds, until that is the
document just published — and only then reports the release. A command that
returned on the publish would be reporting something that is not yet true, which
is the mistake §7.3 had already made once.

Then it keeps the pair a rollback is made from, `dist-freenet-published/` and
`dist-freenet-previous/` (§7.4), and appends to `freenet/releases.json`, which
is committed. Each entry names the branch and links the commit on GitHub, so a
release is a thing anybody can open rather than a hash to go and resolve. The publish happens on one person's machine, so the history is the
only place an answer to "which version is on Freenet" can live where anybody
else can read it — and the record carries the hashes of both contracts, which is
what makes the rendezvous check above possible at all.

`npm run release:freenet -- --check` answers the same question from the outside,
writes nothing, and is the thing to run before a release and after one.

All of it is exercised rather than trusted: the decisions in
[test/freenet-release.test.js](../test/freenet-release.test.js), and the program
itself — the one a person actually types — against a throwaway node, key and
checkout in [test/e2e/freenet-release.js](../test/e2e/freenet-release.js), which
publishes, updates through `--node-url`, has a web build refused, and rolls back
to a build the node then serves. A publishing tool exercised only when it is
needed is a publishing tool that is broken when it is needed.

### 6.1 The question that had to be answered first — answered

On the open web, a post lives on the devices of people who asked for it. You can
purge it, blocking takes it away, and a thing nobody fetched exists nowhere but
your own machine. That is the model [DESIGN.md](DESIGN.md) is built on, and
`purge`/`setRefuse` in [store.js](../src/core/store.js) are what enforce it.

A Freenet contract is the opposite: state is held by peers chosen by the
network, not by readers, and it persists because the network keeps it. Put the
logs in contracts and "your followers carry you" becomes "the network carries
you" — which is more available and **not forgettable**. There is no purge, and
no unpublish. For signed public posts that may be an acceptable trade. For blobs
it is sharper: every image and video becomes a permanent public object, and the
app's whole eviction design ([blobs.js](../src/core/blobs.js),
[media.js](../src/net/media.js)) exists because storage is finite and local.

This document used to put three options here and say the choice was a product
decision wearing an architecture costume. It was, and it turned out not to have
to be made, because one of the three was dismissed on a claim that was wrong.

The third option — contracts for the rendezvous only, with logs and blobs still
replicated peer to peer — was written off with "needs somewhere for a sandboxed
peer to keep its replica, which the sandbox does not offer". **The sandbox does
offer one.** A *delegate* runs in the node rather than in the frame, and
`freenet-stdlib` gives it a persistent store with `get_secret`, `set_secret`,
`has_secret`, `remove_secret` and `list_secrets(prefix)` — a prefix-listing
key-value store, which is all the ~28-method backend interface needs. Nothing
published says how big or how fast it is, so it was measured: §9.

What that measurement found is that the store is a real one. A value of 16 MiB
goes in and comes back with its digest intact; a read costs about 0.3 ms; the
contents survive a node restart. So the permanence question does not need
answering at all — it dissolves:

> **Nothing moves into a contract.** Logs and blobs stay local and peer
> replicated, kept in the delegate instead of IndexedDB. `purge` and `setRefuse`
> keep working. Blocking still takes a post away. A thing nobody fetched still
> exists nowhere but your own machine. Contracts are used for the one thing they
> are unambiguously better at — the rendezvous (§5) — and for nothing else.

That is what Phase 1 implemented. It also leaves the earlier three options open
rather than closing them: a later decision to publish signed posts into contracts
*as well*, for availability, is an addition to this and not a reversal of it.

Two measured facts shape the implementation, and both are the opposite of what
IndexedDB wants:

- **A write costs about 14 ms and a read about 0.3 ms.** The thing to economise
  is the *number of secrets written*. A secret per record would make a sync
  burst of 300 records cost four seconds.
- **A delegate call is time-boxed.** About 500 writes fit; 1,000 are killed with
  "execution timeout", which arrives as a connection-level error and takes the
  socket down with it.

Hence the shape of [freenet-backend.js](../src/core/freenet-backend.js): each
table is cut into 16 segments by a hash of the record id, a write marks a
segment dirty rather than persisting immediately, and everything marked in the
same tick is written in one batch. A single post touches one segment; a burst
touching everything costs 16 writes, not 300. Awaiting a write still means it is
durable before the next one — what coalesces is concurrent writes, which is what
the app issues when it takes in a run of messages, and that distinction is what
keeps the DM write ordering of [MESSAGING.md](MESSAGING.md) §9 true.

**One thing the measurement found that is a hazard rather than a limit.** A
delegate's secrets are scoped to the delegate key, *not* to the app: a second web
contract carrying the same delegate bytes read the first one's values and listed
every one of its keys (§9). The wasm ships inside the page, so anybody who can
load the app has the bytes. The node does attest which app is calling, so a
delegate can defend itself — and [freenet/store](../freenet/store/src/lib.rs)
does: its parameters are the 32-byte instance id of the one web contract allowed
to use it, and every message from any other origin is refused. Parameters with no
id refuse everyone, so a build mistake locks the app out of its own data rather
than opening it to every app on the node.

### 6.2 Why the fork tie-break was withdrawn

Phase 0 originally called for a deterministic rule to settle a forked log —
lowest signature bytes — so that two peers given the same entries in different
orders would agree. Reading the design before changing it showed that this would
break three things on purpose and one by accident.

**It contradicts a decision the design states plainly.**
[DESIGN.md](DESIGN.md) §3.2: two devices holding one key "each write the next
`seq` while they cannot see each other… the store reports a `conflict` and keeps
whichever arrived first, and every later message from the other branch is
rejected too. The log is forked for good." And §4: the `seq` + `prev` chain
"needs no conflict resolution (single writer per log)". Forks are *prevented* —
one log per device, a Web Lock per profile — not resolved.

**It would destroy the evidence, which is the valuable part.**
[MESSAGING.md](MESSAGING.md) §13 lists what a reader can verify, and the fork row
is the one it singles out: "The last row is the one no server-based messenger can
offer, and the one that matters: a forked log is evidence of a cloned identity or
a tampering attempt." A rule that silently picks a branch turns that evidence
into a merge. The right response to a fork is to *show* it, not to settle it.

**It would make history rewritable.** The log is a hash chain: resolving a fork
at `seq` N in favour of the branch a peer does not hold means dropping everything
it holds from N onward. An append-only store in which a peer can be made to
discard its author's later messages is not append-only, and `purge` aside
([store.js](../src/core/store.js)), nothing else in the design does that.

**And it was not even necessary.** The requirement is that a *contract* converge.
A contract whose state is the set of signed entries keyed by `(seq, sig)`
converges by union, keeps both branches, and never picks — a join-semilattice
for free, exactly as [the rendezvous contract](../freenet/rendezvous/src/lib.rs)
is. The single-writer rule then stays in the client reading that state, where it
already lives. So the Freenet requirement is satisfied *and* the fork stays
visible, which is strictly better than the tie-break would have been. This moves
to Phase 1 as a property of the log contract, not a change to `store.js`.

### 6.3 One defect found and deliberately left — then reached, and fixed

`ProfileLock.supported` tested for the *presence* of `navigator.locks`
([profile-lock.js](../src/profile-lock.js)), and in a sandboxed frame the API is
present and every `request()` is denied. So the documented degradation — run
unprotected, "as it did before any of this existed" — did not happen there. The
refusal was caught, reported as "the request was dropped", and `acquire()`
returned false for ever.

Phase 0 left it alone on the grounds that no real user could reach it: every
context that denies Web Locks denies IndexedDB too, and preflight stopped the
app first with a clear message. **Phase 1 removed that grounds.** The Freenet
build does not stop — it has a store — so the sandbox became the first context
where the app runs *and* Web Locks are denied, and the defect became the live
behaviour of every page: "Starting…" for ever, with nothing in the console.

The fix was smaller than the one Phase 0 priced. It does not thread a third
outcome through `acquire()`, which is the code
[DESIGN.md](DESIGN.md) §9 devotes a paragraph to because stealing a lock wrongly
is what forks a log. It observes instead that **a browser that denies the API and
a browser that lacks it are the same browser** as far as that class is concerned:
the first refusal — a SecurityError or NotSupportedError, as against the
AbortError of a dropped request — sets a flag, `supported` tells the truth from
then on, and the app runs unprotected exactly as it does in a browser with no Web
Locks at all.

What that costs is worth stating plainly: **in a Freenet container, two tabs of
the same profile are not kept apart.** That is the pre-existing trade for any
browser without Web Locks, not a new one, but the sandbox makes it the common
case rather than a rare one. `BroadcastChannel` does work there (§2.1), so a
cooperative lock over it alone is possible and is the obvious next thing if two
tabs turn out to matter. It is not in Phase 1.

## 7. Deploying a new version

Measured against Freenet 1.0.2 on this machine, not read off a page.

### 7.1 The publish itself

```sh
fdev website init the-social                 # once, ever: makes the signing key
npm run build:freenet                        # the Phase 3 build target
fdev website publish dist-freenet/ --key the-social   # the first time
fdev website update  dist-freenet/ --key the-social   # every time after
```

The container's state is
`[u64 BE metadata length][CBOR metadata][u64 BE archive length][tar.xz]`, where
the metadata is `{ version: u32, signature: … }` and the signature covers
`version_bytes || archive_bytes`. The contract's `validate_state` checks it, so
a node that holds the site cannot alter it undetectably.

Four facts that shape everything else:

- **The address is permanent.** It is derived from the container contract's code
  and your Ed25519 public key, so it never changes across updates.
- **The signing key is the only way to update.** Lose it and the site is frozen
  at its last version forever, at an address you cannot replace. It belongs in a
  password manager, not in this repository. On macOS `fdev` writes it to
  `~/Library/Application Support/freenet/website-keys/<name>.toml`, and that
  path is not configurable — §8.1 measures what the file is, what moves it, and
  how to check that a backup of it would still work.
- **The version is a Unix timestamp** (`u32`) and must be *strictly greater* than
  the live one. Two publishes inside the same second collide and the second is
  refused — relevant to a retry loop, not to a human.
- **There is no unpublish.** Nothing can be withdrawn, only superseded.
- **The rendezvous contract's bytes are an address.** A room is
  `blake3(blake3(rendezvous.wasm) ‖ room_id)`, and a Rust build is not
  reproducible across toolchain versions, so a release that rebuilds the
  contract with a different compiler moves every room — and its users meet only
  each other. It is a release artifact to build once, publish, and pin, not
  something to rebuild per release; `npm run build:contracts` is a convenience
  for development, and a real deployment should ship the same bytes until it
  means to move everybody at once (§11, [freenet/rendezvous/README.md](../freenet/rendezvous/README.md)).

### 7.2 How a new version reaches people

Measured by publishing v2 under a running tab:

| | Result |
|---|---|
| A site's **first** publish | **~27 s** on this node, like an update — though 0.8 s on a throwaway node started seconds earlier ([test/e2e/freenet-release.js](../test/e2e/freenet-release.js)) |
| A tab that is already open | **stays on v1** until something reloads it (§7.3) |
| The contract's state | **v2 at once** — the version in the metadata changes as `fdev` returns, and every subscriber is notified |
| The files the node serves | **v1 for another ~26 s**, then v2 |
| A tab opened in those 26 s | **v1** — the old app, from a node whose contract already says v2 |
| The open tab, after a reload past the lag | **v2** |
| Browser caching | none — the node sends `cache-control: no-store` |

The third and fourth rows are a correction of this section's first version, which
said a tab opened after the publish got v2 immediately. It does not. **The state
and the files are two sides of the node and they are not in step**: measured by
marking `index.html` with a build name, publishing, and then asking the node for
that document every two seconds — the new one appeared 26 s after `fdev website
update` returned, while a subscriber had been notified of the new version
straight away. Once is not a distribution, but the direction is not in doubt, and
anything built on "the notification means the files are new" is built on sand
(§7.3 was, until it was tested).

The first-publish row is a correction of a correction, and worth keeping as
one. On a throwaway `freenet local` node, started seconds before, a first
publish was served in **0.8 s**, and the obvious inference was drawn here: that
the lag is the cost of *replacing* an archive the node is already serving, and
that publishing a site for the first time has nothing to replace. Then the real
first publish — to this machine's node, running in network mode and up for
days — took **27 s**, which is the update figure. So the inference was wrong:
whatever the delay is, it is not about having a previous archive, and a fresh
local node is not a small version of a working one. Both numbers come from the
same check, the release command asking the node for its `index.html` until the
answer is the document it just published (§6 Phase 4).

The good news is the part that is still *absent*. [DEPLOY.md](DEPLOY.md) devotes
a section to the edge: `wrangler deploy` replaces the Worker version but a colo
still holding the previous `index.html` serves the previous app, so refreshing
alternates between old and new and the delay "reads as undefined rather than as
a duration". **None of that exists here.** There is no cache and no colo, and the
lag above is not an inconsistency: the node serves one version at a time, from
the same machine, and a load gets a whole app rather than a mixture of two.

What replaces it is a different and much more tractable problem: an open tab
never notices on its own, because there is no service worker to notice for it.

### 7.3 Telling an open tab that a new version exists

A page **can watch its own contract**, and now does
([freenet-update.js](../src/freenet-update.js), §6 Phase 3 step 9). It parses its
contract key out of its own URL, subscribes, and is notified when a new version
is published, receiving the new container state — from which it reads
`metadata.version` and compares it with the one it started on.

```
my contract: 2V8s2V9i3VDXcdsw8RNzWVzShT739qAUBwGefjiiXt8H
subscribed=true
get: 19588 bytes        → version 1798627691
… fdev website update …
NOTIFICATION #1: 19622 bytes → version 1798627693
```

So the "a new version is ready — reload" affordance that [sw.js](../src/sw.js)
provides on the web has a replacement that needs no service worker, and the part
that tells a page *that there is* a new version is better informed than the
worker: the node pushes the moment the version changes, where the worker finds
out when it next checks.

**What the notification does not mean is that the new app is being served** —
§7.2's 26 seconds. The page therefore treats it as a signal to start looking: it
keeps the `index.html` the node served it, asks for that document every three
seconds once a higher version appears, and reloads when the answer changes.
`index.html` names every hashed asset of a build, so "the document changed" is
exactly "a different build is being served", and a publish that leaves it
identical is a publish a reload would not change either — after two hundred asks
the page stops asking. Measured end to end: **31 s** from `fdev website update`
to the tab running the new build, unasked
([test/e2e/freenet-update.js](../test/e2e/freenet-update.js)).

When the page reloads is one rule, shared with the service worker and kept in one
module ([new-build.js](../src/new-build.js)): *a new build is taken the moment it
is ready, unless the person has already touched this page*. Touched, the build
waits — and in a container waiting costs nothing, because there is no cache to go
stale: the next load fetches whatever the node is serving.

Two costs to note. The notification carries the **whole** container state, not a
delta, so every deploy pushes the entire archive (~680 kB for this app) to every
open page; that is over loopback, so it is cheap, but it is the same reason a
Freenet build should keep the bundle small. And the watch is a **second socket**
to the node, beside the store's and the rendezvous's — three sockets to a process
on the same machine, which is the cheaper half of the trade against coupling
three unrelated features to each other's reconnects.

### 7.4 Rolling back

The version number cannot go backwards, but the **content** can: republish the
previous build under a new, higher version. Measured working. So a rollback is

```sh
npm run release:freenet -- --dist dist-freenet-previous --no-build --no-test
```

which is the same shape as `npx wrangler deploy` of an older build. Keeping the
previous build around is no longer something to remember: every release leaves
`dist-freenet-published/` (what is live) and `dist-freenet-previous/` (what it
replaced) behind it, from a snapshot taken before either directory moves —
because in a rollback the directory being published is one of the two about to
be rotated, which is the sort of thing that is obvious once and never again.
[test/e2e/freenet-release.js](../test/e2e/freenet-release.js) does exactly this
and then asks the node what it is serving.

### 7.5 What the release process is

Today a push to `main` is the web deploy: Actions runs the tests, builds, and
`wrangler deploy` ([DEPLOY.md](DEPLOY.md)). Freenet cannot join that pipeline,
for two reasons that are not going away: publishing needs a **running node**,
and it needs the **signing key**, which is exactly the thing that must not live
in CI. So it is a second, deliberate step from a machine that runs a node and
holds the key:

```sh
npm run release:freenet                 # publish the pushed commit
npm run release:freenet -- --pull       # the same, fetching it first
npm run release:freenet -- --check      # what is live; writes nothing
```

**What it publishes is the commit GitHub has.** Not the working tree: it fetches
the branch's remote, and releases only when this checkout *is* that commit —
`--pull` fast-forwards to it first, and being ahead, behind or diverged is
refused by name with the git command that fixes it. That is what keeps the two
deployments comparable, since the web one is a push and this one is not, and
what lets `--check` answer the question a repeated deployment actually asks:
*how many commits has GitHub had since the release that is live?*

The web release is untouched by any of it. What the command refuses to do, and
why each refusal is there, is §6 Phase 4; what it records is
`freenet/releases.json`, which is what makes "which version is on Freenet"
answerable without guessing — the two builds are different artifacts and are now
versioned as such.

A node that is not this machine's can be published through:
`--node-url ws://host:port/<secret>/v1/contract/command?encodingProtocol=native`
moves the node requirement without moving the key requirement, which is what a
self-hosted runner would need. The release passes it to `fdev` and then checks
what *that* node serves, deriving the HTTP side from the same URL. Measured
through the flag against a local node, so the plumbing is tested and the
remoteness is not (§7.6).

### 7.6 The one thing not yet measured

Everything above except §7.7 was measured against a **local** node, and §7.7
against this machine's own — which is to say against one node either way. How
long a published update takes to reach *other* peers' nodes on the real network
is unknown, and it is the remaining question for deployment — as it is for the
rendezvous (§5). A site whose updates take hours to propagate is still usable; a
rendezvous whose offers do is not. Both want the same measurement, and it is the
natural next thing to do now that a second node has something to fetch.

### 7.7 The first release

Published on 2026-12-31, from this machine's node in network mode:

| | |
|---|---|
| Address | `CkqBAtowq3pd9dFPYCxWtQ7qozKrTNmvFXDAJmP7j5bi` — for ever; derived from the key, not the content (§7.1) |
| Version | 1798704380 |
| Commit | [`e78fb7c`](https://github.com/marco-en/thesocial/commit/e78fb7c) on `origin/main` |
| Served after | 27 s, which is the measurement §7.2 had to be corrected by |
| Checked | the app starts in the container, shows the welcome form, reports `e78fb7c` in its footer, and throws nothing |

`freenet/releases.json` carries this and every release after it. The key for it
is `the-social`, and §8.1 is what to do about that file before anything else.

## 8. Notes

### 8.1 Where the signing key lives — measured

`fdev website init <name>` writes it to
`~/Library/Application Support/freenet/website-keys/<name>.toml` on macOS —
measured here; its own help says `~/.config/freenet/website-keys/`, which is
where it writes on a platform this was not tried on.

It is the only thing that can ever update the site, there is no revoking it, and
there is no moving the address away from whoever holds it — so it belongs in a
password manager and never in this repository, which the release refuses to run
while one is here (§6 Phase 4).

Four things about that file, each measured rather than inferred, because custody
advice that is wrong is worse than none:

- **The path is not configurable.** `CONFIG_DIR` and `XDG_CONFIG_HOME` are both
  ignored for it — `fdev website init` with either set still wrote to the path
  above. Only `HOME` moves it. So "keep the key somewhere else" is not an
  option; keeping it *also* somewhere else is.
- **The file is the whole key.** Published a site with the original, then
  updated it from a copy of that one file dropped into a `HOME` that had never
  seen the site: same address, accepted, served. That is the backup, and there
  is nothing else to back up.
- **Its name is a local handle, not part of the address.** The same file
  restored as `restored.toml` signs for the same address. A backup does not have
  to remember what it was called.
- **`init` refuses to overwrite.** Running it again on a name that exists is an
  error naming the file, not a new keypair. The one command that could destroy
  a site is not a keystroke away from the one that creates it.

Which gives a backup drill, since "is there a backup" is not the question —
"would that backup update this site" is:

```sh
npm run release:freenet -- --verify-key ~/path/to/backup.toml
```

It copies the file into a throwaway `HOME`, asks `fdev` what address it signs
for there, deletes it again, and compares that with the key in use. Nothing is
installed and no key material is printed. A file that is not a key says so.

### 8.2 Smaller things

- Set Vite's `base: './'` for a Freenet build. Absolute paths resolve against the
  node's root, not the contract, so `/assets/x.js` 404s while `./assets/x.js`
  works. Hash routing ([App.jsx](../src/ui/App.jsx)) is already right.
- The node injects its own scripts into the app frame — a `WebSocket` shim and
  a geolocation broker. An app that captures globals early should expect them.
- `fdev website update` needs a strictly higher version; the contract refuses
  rollbacks. There is no way to unpublish.
- Reference implementations worth reading:
  [River](https://github.com/freenet/river) (group chat, Rust/Dioxus, with a
  signing delegate) and [Raven](https://github.com/freenet/raven) (microblogging,
  TypeScript, closer to this stack). Raven serialises its reads — the TS client's
  `get()` promises settle FIFO with no request correlation, so concurrent gets
  mismatch their responses.

## 9. What the delegate store can hold, measured

Nothing published says how big a delegate's secret store is, how fast, or who
can read it. `freenet-stdlib` documents no ceiling at all and says only that
`list_secrets` is "capped by the host" without saying at what. So
[freenet/kvprobe/](../freenet/kvprobe/) asks the node: a delegate that exposes
its own store as a key-value store, driven from a page inside the real sandbox,
with the node restarted half way through.

```
./build.sh          # build, unit-test, then measure
node test/probe.mjs # just the measurement
```

| Question | Answer |
|---|---|
| Can a sandboxed app use a delegate store at all? | **Yes.** The only socket it opened was to the node. |
| A small read | **0.3 ms** median, 0.8 ms at the 95th percentile |
| 100 reads, one at a time / all at once | **40 ms / 14 ms** |
| A write | **~14 ms**, almost regardless of size below 256 KiB |
| A 1 MiB / 4 MiB / 16 MiB write | 65 ms / 204 ms / 884 ms (≈ 14 ms + bytes ÷ 20 MB/s) |
| The largest value stored and read back intact | **16 MiB** — digest checked in the node *and* in the page |
| The next size up | 32 MiB **refused by the store itself** |
| The largest message the socket will carry | **64 MiB** — 256 chunks of 256 KiB, the transport's limit, not the store's |
| Writes in one delegate call | **500 fit** (7.1 s); 1,000 are killed with "execution timeout" |
| Keys listed, with a prefix and without | 1,119 and 1,121 — the host's cap was never reached |
| Does it survive a node restart? | **Yes**, with the bytes intact |
| Who can read it? | **Any app on the node with the delegate's bytes** — see below |
| Can a client with no web app behind it read it? | **No.** The node refused the request outright: "not supported" |

Two of those deserve more than a row.

**The write cost is the design constraint.** 14 ms a write, and the measurement
shows it is per `set_secret` rather than per round trip: 500 writes inside one
call still cost 14 ms each, while a round trip costs 0.3 ms. So batching saves
nothing but round trips, and the only thing that makes persistence cheap is
writing *fewer secrets*. That is why the backend keeps a table in 16 segments
and coalesces (§6.1), and it is the opposite of how one would use IndexedDB.

**The store is not private to the app that filled it.** A delegate's key is
`blake3(code_hash || parameters)` and its secrets are scoped to that key, not to
the caller. The probe published the same page twice under two signing keys; the
second app, registering the same delegate bytes, read the first one's canary
intact and listed all 1,121 of its keys. Since the wasm ships inside the page,
anybody who can load the app has the bytes.

What makes that defensible is that the node *does* attest who is calling — each
app saw its own contract instance id, and a plain WebSocket client with no web
contract behind it was refused outright. So a delegate can police its own
callers, and [freenet/store](../freenet/store/src/lib.rs) does. A delegate that
holds an identity and does not is a delegate that shares it.

## 10. The bugs in the way — four of them the same bug

Getting the app to start inside the container turned up three failures, and a
fourth of the same kind arrived two phases later (below). Each was found by
running it, none would have been found by reading, and all of them are one
mistake:

> A capability was tested for by looking for it, where looking succeeds and
> *using* it throws.

| Where | The test that lied | What happened |
|---|---|---|
| [register-sw.js](../src/register-sw.js) | `'serviceWorker' in navigator` | Reading `navigator.serviceWorker` throws "the context is sandboxed and lacks the 'allow-same-origin' flag". It runs at the top of [main.jsx](../src/main.jsx), so the exception aborted the entry point: no app, no message. |
| [resolve.js](../src/ui/i18n/resolve.js), [Backup.jsx](../src/ui/components/Backup.jsx) | `storage = globalThis.localStorage` as a **default parameter** | The body was already wrapped in a `try`. A default parameter is evaluated at the call, *outside* it, so the guard never ran. Reading the property throws in an opaque origin. |
| [profile-lock.js](../src/profile-lock.js) | `Boolean(navigator.locks)` | §6.3. Present, and every request denied. |

This is the same shape as the storage bug Phase 0 fixed (§2.2), and the same
answer: ask by using. [web-storage.js](../src/core/web-storage.js) is now the
only correct way to reach `localStorage` or `sessionStorage`, because it is the
only one that reads the property inside the `try`.

Two of the three were silent. The service-worker one left the page on
"Starting…" with an exception nobody saw, and the Web Locks one left it there
with no exception at all. A context that withholds capabilities is worth testing
against for exactly this reason: these three bugs were all present in the web
build, and in a private window or an embedded frame some of them would have hit
real readers there too.

### A fourth, of a different kind: the web build stopped starting offline

Not a capability test, but it had the same symptom — "Starting…", for ever, with
an empty console — and it was in the *web* build, not the Freenet one. The
browser suite caught it: `the app starts with the server stopped` failed twice
in a row while every other offline check passed, including that the page was
controlled by the worker and that the cache held the whole build.

The cause was the lazy chunk. The SDK and the store client are pinned into
`assets/freenet-store-*.js` and deliberately left out of the precache — a
quarter of a megabyte no web install ever needs. `freenet-container.js` is the
module that asks whether this is a Freenet page at all, and
[bootstrap.js](../src/bootstrap.js) imports it *statically*, so it belongs in
the entry. But [freenet-kv.js](../src/core/freenet-kv.js) imported two measured
constants from it, and that was enough for the bundler to put it in the lazy
chunk instead. The entry chunk then opened with
`import … from "./freenet-store-….js"`, a file the worker had never precached.
Online nobody notices; offline the module graph cannot be completed, and a
module graph that fails to load reports nothing — no exception, no console
error, no `error` event.

Fixed by moving the constants to `freenet-kv.js`, where the lazy side already
re-exported them, so `freenet-container.js` has one importer again. And because
the bundler, not the author, decides chunk membership, the build now checks it:
`vite.config.js` reads every precached script and refuses to finish if one of
them imports a withheld chunk statically, naming both files and the consequence.
A sharp failure at build time for a class of bug whose natural failure is
silence a release later.

Phase 2 added a fifth, which the same check caught the same way: the rendezvous
imports `Emitter`, the entry imports `Emitter`, and asking the bundler for a
named chunk makes it absorb whatever its modules share with the rest of the app
— so `emitter.js` went into the withheld chunk and the entry imported it from
there. The build refused to finish and named both files. The fix was to stop
naming that chunk: left alone, the dynamic import in `network.js` gets a chunk
named after its own module, which the precache rules already match, and a shared
module pinned outside it stays outside it.

### A sixth: the same default parameter, in new code, a day later

Phase 3's update watch reloads a page only if nothing would be lost, and that
rule reads `sessionStorage` to cap the swaps per tab. Extracting it into
[new-build.js](../src/new-build.js) it was written
`allowReload(storage = globalThis.sessionStorage)` — **row two of the table
above, verbatim**, in a module written by somebody who had just read that row.
The exception came out of the notification handler, the page stayed on the old
build, and nothing anywhere said so; the end-to-end test is what caught it, and
only because it asserts on the build the tab is *running* rather than on the
watch's own report of itself.

Two conclusions, both cheap. The fix is to use
[web-storage.js](../src/core/web-storage.js), which exists for exactly this and
is now what the rule calls — a default parameter is safe when the default is a
function that reads the property inside its own `try`. And a rule whose failure
is silent needs a test that looks at the world rather than at the rule: this one
now has a unit test that redefines `globalThis.sessionStorage` as a throwing
getter, which fails on the old code and passes on the new.

---

## 11. How a room forgets, and why that could not be a TTL

A rendezvous has to forget. Left alone a room accumulates the session
description of everyone who ever passed through, and a peer that left an hour
ago is worse than no peer at all: somebody dials it and waits for a timeout.

The obvious place to forget is inside the contract, and that is the one place it
cannot go. Freenet requires a merge that is associative, commutative and
idempotent, and runs its own verifier over it. Two designs were tried against
that requirement before the third was adopted, and both are now tests in
[freenet/rendezvous/src/lib.rs](../freenet/rendezvous/src/lib.rs) rather than
paragraphs here, because a rejected design that is only written down is a design
somebody re-proposes.

**A clock in the merge.** A contract *can* read the host clock —
`freenet_stdlib::time::now()` exists, which was itself a surprise — and the
obvious use of it is to drop envelopes older than a TTL while merging. The
trouble is not that such a merge picks a different winner in a different order;
it does not. It is that the merge stops being a function of its inputs at all.
The state it produces, lawful when produced, is a state the same contract
rejects a few minutes later — one node refusing what another node's copy of the
contract lawfully computed. `a_clock_in_the_merge_makes_the_contracts_own_output_illegal_later`.

**Dated envelopes.** Keep the clock out and let each envelope carry the time its
sender claims, dropping whatever is more than a TTL behind the newest date the
state holds. That *is* a pure function of the state, and it converges. It also
hands every peer a room-wipe: one envelope dated far enough ahead expires
everybody else, and it is as validly signed as any other.
`a_sender_declared_expiry_would_let_one_peer_empty_the_room`, which finishes by
showing the same envelope costing nothing but its own slot under the caps that
were adopted instead.

**The epoch.** So the room forgets by being a different room. The room id is
`blake3("the-social/rendezvous/v1/" ‖ epoch ‖ "/" ‖ topic)`, where the epoch is
the current half hour, and the contract never knows. Every topic's peers move to
an empty contract on the hour and the half hour; the one they left goes
unsubscribed, and a contract nobody subscribes to is one the network lets go.
The merge needed no change, and `fdev verify-merge` still runs it clean — 417
cases now, with states that overfill a room and a transition into a full one.

The cost is that peers must agree roughly on the time. They need only land in
the same half hour, and for five minutes after a boundary each peer stays in the
epoch it has just left, so a clock a few minutes out still meets everyone. A
clock wrong by half an hour meets nobody. That is a real failure mode and a
visible one: the app is alone in a room it can see is empty.

One measured aside, recorded because it will matter to anyone writing a second
Freenet contract: serde and ciborium write a byte vector as a CBOR **array of
integers**, and most byte values cost two bytes that way. A full room is
therefore about 1.2 MB rather than the 600 kB the payload arithmetic suggests
(`a_full_room_stays_under_its_ceiling`). Halving it means CBOR byte strings on
both sides of the wire, which is a change to the format rather than to a
constant, and was left for a release that can afford to change a room's address.

---

## 12. One network, not two

This is the correction of the worst mistake in this document's implementation,
and it was not found by a test. It was found by trying to use the thing: a
reader set out to link their Freenet copy of the app to the account they already
had on the web, typed the code the Freenet copy gave them into
`https://thesocial.website`, and waited. Nothing happened — from where they sat,
indefinitely. The wait is in fact ten minutes
(`PAIRING_TIMEOUT_MS`), after which the message is *"No device answered. Check
the code, and that both devices are online."* Both devices were online. The code
was right. The message was wrong, and ten minutes of silence in front of a wrong
message is how a design error gets reported as a hang.

### 12.1 What was actually wrong

Both copies joined the pairing room. The room is derived from the code —
`pair:` plus a hash of it ([pairing.js](../src/net/pairing.js)) — so both had
derived the same name for it. They joined **different rooms with that name**:
the Freenet copy joined it as a contract, the web copy announced it to four
WebTorrent trackers, and those two places have nothing to do with each other.

One line did it, in [network.js](../src/net/network.js):

```js
enableInternet() {
  if (this.#freenetWasm) return this.enableFreenet();   // ← contracts *instead of* trackers
  …start the trackers
}
```

and one more, in [bootstrap.js](../src/bootstrap.js), which decided who got a
contract at all:

```js
async function rendezvousContract() {
  if (!inFreenetContainer()) return null;               // ← only a container, ever
```

Put together: a container build found peers through contracts and never through
trackers; every other build found peers through trackers and never through
contracts; and no build did both. **The app was two social networks running the
same code.** Not two transports, not two kinds of peer — two populations that
could not see each other's posts, could not follow each other, could not hold a
conversation, and could not link a device across. Whoever opened it on Freenet
joined an empty copy of the network with the same name as the one their friends
were in.

Device linking is where it surfaced, and it surfaced there because linking is the
one thing gossip cannot paper over. Replication is transitive: a post reaches
anyone the swarm is connected to, by any route, through anyone. A pairing room is
not — the two devices have to make a connection *to each other*, which means
being introduced in the same room by the same mechanism. So linking failed
loudly while the partition itself failed silently, and the silent half was the
larger bug.

### 12.2 Why nothing caught it

[tracker-signaling.js](../src/net/tracker-signaling.js) has a test suite, and it
passes. [freenet-signaling.js](../src/net/freenet-signaling.js) has a test suite
and an end-to-end scenario, and they pass. Both mechanisms were right. The error
was in the module that chooses between them, and **that module had no test at
all** — Node has no `RTCPeerConnection`, so `Network` was treated as untestable
and skipped, and the one decision nobody could see was the one decision nobody
had checked.

It now has one ([test/network.test.js](../test/network.test.js)), reached by a
single injected peer factory. Putting the old dispatch back — measured, not
assumed — turns three of its ten tests red, and the bridge test fails by waiting
eight seconds for a second peer that never comes, which is the original symptom
in miniature.

### 12.3 What it is now

A mechanism is a **door into a room, not a network of its own**. Every peer opens
every door it can reach:

| where the app runs | trackers | contracts |
|---|---|---|
| ordinary web page, no node on the machine | yes | — |
| ordinary web page, node found | **yes** | **yes** |
| inside a Freenet container | no — the shell refuses the socket (§2) | yes |

A peer in the middle row is a **bridge**, and one bridge is all a network needs:
a peer met through a contract and a peer met through a tracker are added to the
same swarm, asked for the same logs, and told apart by nothing below
`network.js`. Meeting the *same* peer through both doors costs nothing either —
the hello carries an author id, and
[swarm.js](../src/net/swarm.js) already closes the second connection to a remote
it is holding, with a tie-break both ends compute identically. Neither mechanism
knows the other's name for a peer, and neither needs to. `enableInternet()` now starts everything available and
`disableInternet()` stops all of it, so the switch that says "find peers over the
network" is one question with as many answers as there are doors.

Inside a container the trackers are not merely switched off but unreachable, so
they are never started there: `useTrackers: false` says so once, in
`bootstrap.js`, instead of being inferred from the presence of a contract.

### 12.4 Finding the node, and why by asking

The open web does not know whether there is a node until it asks. So it asks:
[freenet-node.js](../src/net/freenet-node.js) opens a WebSocket to
`ws://127.0.0.1:7509/v1/contract/command`, and a handshake that completes means
there is something to talk to. Nothing leaves the machine — loopback answers or
nothing does.

A probe, rather than simply starting the signaling and letting it retry, because
`FreenetSignaling` reconnects for ever with a backoff. For a node that was there
and went away that is right; for a node that was never there it would be a
reconnect loop shipped to everybody. So the cheap question is asked first, and
the machinery is started only on a yes.

The question is asked again every minute until it is answered, and then never
again. Starting your node *after* opening the app is the ordinary case — you
read a post and remember it isn't running — and nobody should have to know that
a reload is what makes the app notice.

**Only a page served from this machine asks at all.** A node refuses the client
API to any origin but loopback (§12.5), so a page on `https://thesocial.website`
could not use one however many are running — and a page that opens a socket to a
reader's `127.0.0.1` every minute for no possible benefit is doing what localhost
port-scanning looks like. In an app whose argument is that it carries nobody's
traffic, that is not a trade worth making for nothing. `canReachNode()` is the
check, the measurement is its reason, and it is applied *before* the `?node=`
override so that a stray copy of one in a shared link cannot turn it on.

`?node=off` asks nothing, `?node=host:port` asks elsewhere. Both exist for the
test suites: a web scenario that probed port 7509 would find whatever node the
developer happened to be running and put real peers in a test.

### 12.5 What a node accepts from a page — measured

The bridge only exists if a node will talk to a page it did not itself serve.
Measured against Freenet 1.0.2 on this machine, with a WebSocket upgrade to
`/v1/contract/command` differing only in the `Origin` header:

| `Origin` | answer |
|---|---|
| *(none)* | 101 |
| `http://localhost:4173` | 101 |
| `http://127.0.0.1:7509` | 101 |
| `https://127.0.0.1:4173` | 101 |
| `http://example.com` | **403** |
| `https://thesocial.website` | **403** |
| `null` | **403** |

So the client API is loopback-origin only. `--allowed-host thesocial.website`
does **not** change it — tried on a throwaway node, still 403 — because that flag
governs the `Host` header, and the refusal here is about the `Origin`.

**Re-measured unchanged on Freenet 1.0.3** (`c15b015e`, 2026-12-31), along with
§12.10's framing refusal, so the upstream request rests on the current release
and not on a year-old reading
([docs/freenet-origin-request.md](freenet-origin-request.md)). Worth noting from
that run: a request with *no* `Origin` header still gets 101. The check is aimed
at browsers, which always send one — which is to say it is protecting readers
from pages they never consented to, and not the node from clients.

**No auth token is needed.** Driving `FreenetSignaling` itself from plain Node
against a throwaway node, with the empty token the app always sends, the socket
opened, the room contract was created and read, and `occupancy()` returned 0
rather than `null`. The token the container's shim injects is a convenience of
that sandbox, not a requirement of the API.

Two consequences, and the second is the awkward one:

1. A copy of the app served from this machine — `npm run preview`, `npm run
   serve`, a self-hosted copy, anything on `127.0.0.1` or `localhost` — can
   bridge, and that is now proven end to end (§12.7).
2. **A page on `https://thesocial.website` cannot reach a node**, however many
   nodes the reader is running. Freenet refuses the origin, and nothing in this
   repository can change that. So that page does not ask: the probe is gated on
   the origin (§12.4), which also keeps the public site from touching anybody's
   loopback.

So the reader who reported the bug still cannot link their Freenet copy directly
to the identity in their `thesocial.website` storage, and the reason is no longer
this app's design — it is a 403 from the node. What is fixed is the design error
behind it: the two populations are one network wherever a bridge exists, and a
bridge is now possible at all. Widening it the rest of the way needs either an
origin allowance in Freenet, or a copy of the app served from the machine the
node runs on.

### 12.6 The bytes of the contract are the address

A room's instance id is `blake3(blake3(rendezvous.wasm) ‖ room)`
([freenet-room.js](../src/net/freenet-room.js)). Two builds of the app shipping
two different builds of that contract therefore address **different rooms** and
meet nobody — the same partition as before, arrived at by arithmetic instead of
by a dispatch. While only containers used it this was a detail of one build.
Now that every copy may use it, it is the protocol.

So `public/rendezvous.wasm` is a **committed, pinned release artifact**, not
something each build compiles. `freenet/rendezvous/pinned.sha256` records the
published bytes, and
[build-contracts.sh](../scripts/build-contracts.sh) refuses to overwrite the
committed copy with a rebuild that differs, naming what would happen if it did.
A Rust toolchain is not expected to be byte-reproducible across versions, so a
mismatch usually means nothing changed and the committed copy is authoritative.
A real change to the contract is `MOVE_ROOMS=1 npm run build:contracts`, which
rewrites the pin and is a protocol change: every room moves, and peers on the
older build are unreachable until they update. `npm run release:freenet` already
refuses such a release without `--move-rooms`.

`store.wasm` stays a gitignored build product. Nothing outside a container reads
it, and no address depends on it.

### 12.7 What is proven, and where

| | |
|---|---|
| both doors open at once, and neither switch lies | [test/network.test.js](../test/network.test.js) |
| a tracker peer and a contract peer land in one swarm | same file — the bridge test |
| a pairing room is looked in through every mechanism | same file |
| the probe answers in every way a socket can fail, and keeps asking | [test/freenet-node.test.js](../test/freenet-node.test.js) |
| a container copy and a web copy meet through one node, read each other's posts, and **link a device across the boundary** | [test/e2e/freenet-bridge.js](../test/e2e/freenet-bridge.js) |
| a container copy and a web copy with **no mechanism in common** link a device anyway, by codes carried between them (§12.9) | [test/e2e/freenet-link.js](../test/e2e/freenet-link.js) |

The last one is the reported bug, run in the direction it was reported: a code
shown by a copy inside Freenet, typed into a copy outside it. Two origins, two
storage backends, two builds, one node.

### 12.8 What is still not one network

Honest limits, so the next reader does not have to find them the way this one
was found:

- **The public site cannot bridge.** §12.5. A reader on
  `https://thesocial.website` with a node running is still tracker-only, and the
  app does not even look, because looking could not work. Their posts still
  reach a Freenet reader only through somebody who is in both.

  **Device linking is no longer one of the casualties** — see §12.9.
- **Discovery is bridged, not merged.** A web reader with no node and a Freenet
  reader still never meet *directly*. Their posts reach each other only through
  someone who is in both — and if nobody is, the two halves drift apart again
  with nothing in the interface to say so. Two people who *want* to meet can
  still do it by hand, with an invite code (§12.9); two who do not know to try
  cannot, and the peer count on the Freenet side says 0 without saying why.
- **An origin is still an identity.** Storage is per-origin, so the same person
  on `https://thesocial.website` and inside a container is two accounts with two
  databases however well the network is joined. Linking a device is what makes
  them one person; being on one network is not. (§12.9 is how that link is now
  possible. Restoring a backup is *not* the answer, and never was: it copies the
  root key, which is safe for moving to a device and a forked log for anyone who
  keeps writing from both — DESIGN.md §3.2.)
- **Nothing measures the bridge's width.** How many readers run a node is
  unknown and unmeasurable from here, and the whole of §12.3 rests on there
  being at least one.

### 12.9 Linking across the boundary, with no room in common

§12.8's first limit stood for one release and was wrong about its own
consequence. A node refusing a public origin means those two pages cannot meet
*through the node*. It does not mean they cannot meet.

The thing the sandbox withholds is a socket to anything but the node. WebRTC is
not that, and §2.1 measured it: inside the real shell a data channel opens and a
server-reflexive candidate comes back — "the frame has real egress". So a
container copy and a public page can hold a connection to each other perfectly
well. What they cannot do is be *introduced*, because an introduction is exactly
the thing that needs a channel both can reach, and they have none.

Except the person, who is looking at both.

So pairing gained a second rendezvous and no new protocol
([pairing.js](../src/net/pairing.js)):

```
new  → main   p2pl1.<deflate(JSON { c: pairing code, s: offer SDP })>
main → new    p2pl1a.<deflate(JSON { s: answer SDP })>
```

Two codes pasted between two windows, and then the same encrypted conversation
over a direct connection — the same frame key from the same code, the same
signed `join`, the same `device` message in the root log. A device linked this
way is indistinguishable afterwards from one linked in a room, which is the
point: this is a different introduction, not a different kind of device.

What the interface asks of the person is one paste each way, and not a choice.
The main device has one field that takes either code and tells them apart; a new
device shows the short code and offers the long one under it, already open
inside a container, where the short one cannot reach the public site. Both
routes run at once on **one** pairing code, so they are one pairing with two ways
in: whichever the main device answers wins and the other is dropped.

**The long code is as secret as the short one**, and for the same reason —
whoever holds either can answer as the main device. It is not an invite code
(manual-signaling.js), which is meant to be sent through a chat; it is a
different format with its own prefix so that neither can be pasted where the
other belongs, and the interface says to keep it to yourself.

Proven twice over:

| | |
|---|---|
| the protocol, with no room in common, both directions, and the codec's refusals (an invite code offered in a link code's place included) | [test/pairing.test.js](../test/pairing.test.js) |
| the same thing against a real node, inside the real sandbox, over a real `RTCPeerConnection` — both directions, and the partition itself checked first | [test/e2e/freenet-link.js](../test/e2e/freenet-link.js) |
| and then a post crossing that boundary, over an invite connection the person introduced | same file |

The end-to-end one reproduces the boundary as a web copy with **no node to
find** (`?node=off`), because the public site's origin cannot be served from a
test machine and the origin is the whole reason a node refuses it. What that
reproduces is the consequence — trackers on one side, contracts on the other,
nothing in common — which is the part the app can act on, and the scenario
asserts that partition from the connections card before it tries to link
anything. It also cannot cheat through tabs: BroadcastChannel is per origin and
a sandboxed frame has an opaque one.

Measured on this machine: the reported direction links in about 2–4 seconds,
which is the whole of it — offer, paste, answer, paste, and the identity copied.
Mutation-checked, not just watched: giving the main device the wrong frame key
turns both linking steps red and leaves the partition check green.

What is still true: this is hand-carried. It wants the person at both screens,
which is the normal case for their own two devices and no use at all for
anything else. And it links devices only — it is not a bridge, and a web reader
with no node and a Freenet reader still meet only through somebody in both.

**A linked device is not a connected device**, and the first reader to use this
said so within the hour: the two link, and then the Freenet copy still reads
*0 peers* while the web copy reads 2. Nothing is broken there and the peer count
is not lying. A pairing connection is closed when the pairing ends and is never
given to the swarm (`#hold` in network.js), deliberately — a browser that did
not finish linking has no business replicating an identity's logs. So
afterwards the two are one identity with no way to find each other, exactly as
they had none before, and the copy on Freenet sees whoever else is on Freenet,
which today is usually nobody.

It is worth being exact about what that count disproves, because the obvious
reading is wrong. It does **not** show that a Freenet page cannot reach a web
page over WebRTC: the link that person had just completed *was* a WebRTC data
channel between those two browsers, and §2.1 measured the egress it needs. What
it shows is that nothing introduced them a second time.

The same answer works for that too, and needed no new code: an **invite code**
(manual-signaling.js, the Invite card) is a connection the person introduces,
and unlike a pairing peer an invite peer *is* handed to the swarm. Two copies
with no mechanism in common, joined that way, replicate like any other pair —
proven in the same scenario, where a post written inside the container is read
by the web copy over a connection nothing discovered.

What that is not is durable. It lasts as long as the tab, and re-establishing
it needs the codes again, because re-establishing a WebRTC connection needs
fresh signaling and signaling is the very thing these two have no channel for.
Remembering the peer would not help; there is nothing to remember it *through*.
The only durable answer on offer is the one §12.5 already named: a copy served
from the machine the node runs on, which has both doors and is a real member of
both populations.

Two bugs came out of building it, both in the pairing channel and both about a
connection nobody wanted any more. A channel closed between two steps did not
record that it had closed, so the next step armed a fresh minute-long timer on a
dead connection — which is what kept a test run open for exactly sixty seconds
and was the only reason it was found. And an `abort` that arrived while the
route was still setting itself up was missed by a listener registered after it:
`meetOverConnection` now registers once, before the first `await`, and checks
after every one of them.

### 12.10 The messenger frame: asked, and answered no

The obvious way out of §12.9's "hand-carried" is to stop asking the person to
carry anything. If `https://thesocial.website` could open a container page in a
hidden frame and pass messages to it, the public page would have a channel to
the node's population without a node of its own, the introduction would happen
by itself, and the whole partition would close. No relay, no server, no
upstream change. It is the one design that would have fixed this from inside
this repository.

It does not work, and the refusal is not subtle.

[freenet/frameprobe/](../freenet/frameprobe/) asks it in the only order that
makes sense — may we frame the page at all, and only then whether a message
gets out, gets in, and what origins each side sees. Run against a throwaway
node (`freenet local`, the probe site published with `fdev`, Freenet 1.0.3),
the first question is already the last. The node serves every container URL with both
refusals, the old spelling and the new one:

```
x-frame-options: DENY
content-security-policy: default-src 'none'; script-src 'unsafe-inline';
  frame-src 'self' blob:; style-src 'unsafe-inline'; img-src data:;
  connect-src 'self' ws: wss:; worker-src 'self'; frame-ancestors 'none'
```

The browser run agrees, and has nothing else to report: the frame never loads,
so `outward`, `inward` and `inwardByIndex` are all false and the probe log is
two lines — "framing …", then "finished" at the timeout. There is no page to
talk to, so questions 2 to 4 cannot be asked.

| question | answer |
|---|---|
| May another origin frame a container page? | **No.** `X-Frame-Options: DENY` *and* `frame-ancestors 'none'`, on every response |
| Can a message leave the frame? | unanswerable — nothing loads |
| Can a message enter it? | unanswerable — nothing loads |
| What origin would each side see? | unanswerable — nothing loads |

The probe was checked against a stand-in wrapper that allows framing, where it
reports GO with the real embedder origin inward and `"null"` outward, and
against a server sending `X-Frame-Options: DENY`, where it reports NO-GO. So
the NO-GO here is the node's answer and not the probe's.

This is worth having written down because it is the second measured refusal,
not the first. §12.5 measured the node refusing the client API to a non-loopback
`Origin` (403). This measures it refusing to be embedded by one at all. Two
independent doors, both shut by the node binary, both by design and neither by
configuration — so no contract, delegate or cleverer page can open either. A
contract is WASM the node runs over a blob of state (§1); it has no say in what
the node's HTTP server puts in a response header.

What survives: the bridge (§13), and asking upstream
([docs/freenet-origin-request.md](freenet-origin-request.md)).

## 13. Running a bridge

A bridge is the one thing in §12.8 that is not a limit but a gap somebody can
fill, and filling it needs no code — it was already built, in the sense that
nothing had to be added to the app. What was missing was a way to *run* it.

```
npm run bridge
```

serves the ordinary web build from `http://127.0.0.1:8080/`, which is the whole
trick. Where a copy is served from decides what it can reach, and nothing else
does:

| the copy | trackers | contracts |
|---|---|---|
| `https://thesocial.website` | yes | **no** — a node refuses a non-loopback origin, 403 (§12.5) |
| inside a container | **no** — `connect-src` is the node, and its `WebSocket` shim refuses every other destination (§2) | yes |
| **served from this machine** | **yes** | **yes** |

The third row is a bridge, and one bridge is all a network needs. The app
already does the rest by itself: `canReachNode` says yes on a loopback
hostname, `findNode` keeps asking every minute until a node appears, and
`useRendezvous` opens the second door when one does
([freenet-node.js](../src/net/freenet-node.js), [bootstrap.js](../src/bootstrap.js)).
There is no bridge mode and no flag, because a bridge is not a kind of peer —
it is a peer standing in both rooms.

```
npm run bridge -- --port 9000              somewhere else
npm run bridge -- --node 127.0.0.1:7510    a node on a non-default port
npm run bridge -- --build                  rebuild dist/ first
```

**It never refuses to start.** No node answering is not an error: the tab asks
again every minute and lights the second door the moment one appears, so
starting the node afterwards works and needs no reload. The script says which
state it is in and says so again when that changes, which is all it does after
the server is up.

**How to tell it is working.** Network → the connections card lists the trackers
*and* a `127.0.0.1:<port>` row marked connected. Both, not one: a node is an
addition, never a replacement. Sign the bridge tab in to the same account as
your other devices (Me → Devices → Add a device) or follow whoever should be
carried across — a bridge replicates the logs it has a reason to hold, so an
empty account bridges nothing.

**What it is not.** Not a server: no address anyone else depends on, no
operator, nothing to trust. It is a browser tab, and closing it closes the
bridge and breaks nothing else. Readers on either side see *the bridge*, not
each other — so the honest test is whether a post crosses, never whether the
two peer counts match. They will not, and §12.9 explains why that is not a bug.

Proven end to end in [test/e2e/freenet-bridge.js](../test/e2e/freenet-bridge.js):
a container copy and a web copy on one node, each naming Freenet as where its
peer came from, a post written inside Freenet read on the web, and a device
linked across — the bug of §12.1, in the direction it was reported.
