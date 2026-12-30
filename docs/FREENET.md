# The Social on Freenet

Status: study · Last updated: 2026-12-30
· §5 the rendezvous is built and proven ([freenet/rendezvous/](../freenet/rendezvous/README.md))
· §6 Phase 0 is done: step 1 shipped, step 2 withdrawn (§6.2)

Whether The Social can also be published on the [Freenet](https://freenet.org/)
network, and what it would take. The short answer: publishing the built site is a
two-minute command that produces a page which **cannot run**, because the Freenet
web sandbox withholds IndexedDB, Web Locks, service workers and every outbound
connection except one to the local node. The same sandbox keeps WebCrypto and
WebRTC, so the interesting question is not whether to publish the bundle but
whether to give the app a second storage backend and a second way to find peers.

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

## 3. Three ways to go

### A. Publish the bundle as it stands

Cost: minutes. Result: a broken page. Not worth doing, and worth *not* doing —
a dead copy of The Social at a permanent Freenet address, which can never be
withdrawn because the address is the key, is worse than no copy.

### B. A Freenet build of the existing app

Keep the architecture; replace the two things the sandbox forbids.

**Storage.** [bootstrap.js:145](../src/bootstrap.js#L145) is the only place a
backend is chosen, and [memory-backend.js](../src/core/memory-backend.js) already
proves the interface is implementable — about 28 methods over messages, metadata,
blobs, chat messages, chat sessions, groups, group chains and strands. A
`FreenetBackend` would persist through the node rather than IndexedDB: a contract
per log for what is public and signed anyway, and a delegate's secret store for
what must not be, which is exactly the identity keys, the ratchet state and the
sessions. Delegate secrets are stored encrypted on the device, which is the right
home for them — but note that **delegate secrets do not yet sync between
devices** ([freenet-core#3050](https://github.com/freenet/freenet-core/issues/3050)),
so device linking ([pairing.js](../src/net/pairing.js)) is a known gap, not an
oversight.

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

**B, and not yet.**

The honest position is that The Social and Freenet solve the same problem twice
and meet badly at the sandbox. What Freenet genuinely adds is a *second* front
door — an address nobody can take away, reachable when `thesocial.website` is
not, which is the one failure the current design has no answer for: the CDN is
replaceable in an afternoon, but only by someone who still has somewhere to
replace it with.

What argues for waiting: the gaps are in Freenet, not in us. No cross-device
delegate secrets means no device linking. No service worker means no
notifications. Both are on their side of the line and both are moving.

What I would do now, in order, none of it wasted if the answer later is no:

1. **Make the app say what is wrong.** Extend preflight past WebCrypto to the
   storage it actually needs, so any sandboxed or storage-less context gets a
   sentence instead of a stack trace. Worth doing on its own merits — private
   browsing modes hit the same wall.
2. **Fix the fork tie-break** in [store.js](../src/core/store.js) to something
   deterministic. Required for any contract port, correct regardless, and
   cheapest before the next protocol version rather than after.
3. ~~**Prove the rendezvous.**~~ **Done** — see §5.
4. **Then decide**, with a measurement instead of an estimate.

Steps 1 and 2 are still open. Step 3 did not need them, and is done.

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
was yes. Two caveats stay honest about what was shown. It was two browsers
against **one** node, which exercises the contract, the subscription, the
signatures and the whole handshake, but not contract state moving between nodes
on the real network — the remaining risk there is latency, not feasibility. And
nothing prunes yet: a room keeps one envelope per pair forever, which is fine
for a proof and wrong for deployment.

The wider point stands independently of whether a Freenet build ever ships.
DESIGN.md §1 calls tracker signaling "the one unavoidable compromise". For
anyone running a node it is now avoidable, on the open web as much as inside the
sandbox — and that is worth having on its own.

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

### Phase 1 — storage

**3. Decide what a log *is* on Freenet, and accept what that costs.** This is the
real design work, and it is not a port of IndexedDB. See §6.1 below: the
permanence question has to be settled before any code is written, because it
changes what the product is.

**4. Write `FreenetBackend`.** The backend is a single, well-defined seam — about
28 methods over messages, metadata, blobs, chat messages, chat sessions, groups,
group chains and strands, with
[memory-backend.js](../src/core/memory-backend.js) proving it is implementable
in isolation. Split by what the data is:

| What | Where it goes |
|---|---|
| Signed public logs (posts, follows, likes, blocks) | A contract per log |
| Identity keys, ratchet state, sessions, prekeys | A **delegate**'s secret store |
| Settings, read marks, mutes | Delegate secrets (local and private by nature) |
| Blobs (images, video) | See §6.1 — the unresolved part |

**5. Wire it in.** [bootstrap.js:145](../src/bootstrap.js#L145) is the only place
a backend is chosen. One runtime check for the sandbox, one branch.

### Phase 2 — discovery

**6. Productionise the rendezvous.** [The proof](../freenet/rendezvous/README.md)
works and its merge is verified, but it does not prune: a room keeps one
envelope per (sender, recipient) pair forever. It needs a TTL that does not
break the merge — the same trap the capped-log design falls into — plus rate
limiting and a cap on participants per room.

**7. Teach the network layer to use it.** [rooms.js](../src/net/rooms.js) already
computes which author rooms to be in; point its room set at contracts instead of
[tracker-signaling.js](../src/net/tracker-signaling.js). The WebRTC transport
([peer.js](../src/net/peer.js), [swarm.js](../src/net/swarm.js)) is unchanged —
the sandbox probe showed data channels and STUN both work.

### Phase 3 — the shell

**8. A second build target.** `base: './'` (absolute paths resolve against the
node's root, not the contract's), no service worker, no Web Push, no camera
capture. File import for video still works.

**9. The update affordance.** No service worker means the existing "a new
version is ready" path is gone. It has a direct replacement — see §7.3.

**10. Say what is missing, in the interface.** No lock-screen notifications, no
camera recording, and — until
[freenet-core#3050](https://github.com/freenet/freenet-core/issues/3050) —
**no device linking**, because delegate secrets do not sync between devices.
That last one is not a degraded feature, it is an absent one, and the Freenet
build should say so rather than offer a pairing screen that cannot work.

### Phase 4 — publishing

**11. Key custody, then the pipeline.** §7.

### 6.1 The question that has to be answered first

On the open web, a post lives on the devices of people who asked for it. You can
purge it, blocking takes it away, and a thing nobody fetched exists nowhere but
your own machine. That is the model [DESIGN.md](DESIGN.md) is built on, and
`purge`/`setRefuse` in [store.js](../src/core/store.js) are what enforce it.

A Freenet contract is the opposite: state is held by peers chosen by the
network, not by readers, and it persists because the network keeps it. Put the
logs in contracts and "your followers carry you" becomes "the network carries
you" — which is more available and **not forgettable**. There is no purge, and
no unpublish.

For signed public posts that may be an acceptable trade, and arguably it is what
a censorship-resistant network is *for*. For blobs it is sharper: every image and
video becomes a permanent public object, and the app's whole eviction design
([blobs.js](../src/core/blobs.js), [media.js](../src/net/media.js)) — four
eviction classes, two size ceilings, fetch only what you look at — exists
because storage is finite and local. None of that applies to a contract, and the
size ceilings stop being about disk and start being about what you are willing to
make permanent.

Three honest options, to be chosen deliberately rather than by default:

- **Public logs in contracts, blobs over WebRTC as now.** Text is permanent;
  pictures still travel peer to peer and can still be forgotten. Keeps the most
  of the current model. Costs: a sandboxed peer has nowhere to *keep* a blob, so
  images would be fetch-on-view and lost on reload.
- **Everything in contracts.** Simplest, fastest, and quietly turns The Social
  into a different product — one where nothing can be taken back.
- **Contracts as the rendezvous and the inbox only**, with logs and blobs still
  replicated peer to peer. Closest to the current design, and needs somewhere
  for a sandboxed peer to keep its replica, which the sandbox does not offer.

This is a product decision wearing an architecture costume, and it should not be
settled by whichever backend method is easiest to write.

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

### 6.3 One defect found and deliberately left

`ProfileLock.supported` tests for the *presence* of `navigator.locks`
([profile-lock.js](../src/profile-lock.js)), and in a sandboxed frame the API is
present and `request()` is denied. So the documented degradation — run
unprotected — does not happen there; the lock machinery fails instead.

It is left alone for now because no real user can reach it: in every context that
denies Web Locks, IndexedDB is denied too, and preflight (§6, step 1) now stops
the app first with a clear message. Fixing it means turning a synchronous getter
into a probed capability and threading a third outcome through `acquire()` — the
tightest concurrency code in the project, and the code
[DESIGN.md](DESIGN.md) §9 devotes a paragraph to because stealing a lock wrongly
is what forks a log. That is a poor trade against a case that cannot currently
occur, and it belongs with Phase 3 rather than ahead of it.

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
  `~/Library/Application Support/freenet/website-keys/<name>.toml`.
- **The version is a Unix timestamp** (`u32`) and must be *strictly greater* than
  the live one. Two publishes inside the same second collide and the second is
  refused — relevant to a retry loop, not to a human.
- **There is no unpublish.** Nothing can be withdrawn, only superseded.

### 7.2 How a new version reaches people

Measured by publishing v2 under a running tab:

| | Result |
|---|---|
| A tab that is already open | **stays on v1** — still v1 after 17s |
| A tab opened after the publish | **v2 immediately** |
| The open tab, after a reload | **v2** |
| Browser caching | none — the node sends `cache-control: no-store` |

The good news is the part that is *absent*. [DEPLOY.md](DEPLOY.md) devotes a
section to the edge: `wrangler deploy` replaces the Worker version but a colo
still holding the previous `index.html` serves the previous app, so refreshing
alternates between old and new and the delay "reads as undefined rather than as
a duration". **None of that exists here.** There is no cache and no colo; the
page is served by the node on the same machine, from the state it holds. A load
gets the current version or it gets nothing.

What replaces it is a different and much more tractable problem: an open tab
never notices on its own, because there is no service worker to notice for it.

### 7.3 Telling an open tab that a new version exists

A page **can watch its own contract.** Measured: a page parses its contract key
out of its own URL, subscribes to it, and is notified when a new version is
published, receiving the new container state — from which it reads
`metadata.version` and compares it with its own.

```
my contract: 2V8s2V9i3VDXcdsw8RNzWVzShT739qAUBwGefjiiXt8H
subscribed=true
get: 19588 bytes        → version 1798627691
… fdev website update …
NOTIFICATION #1: 19622 bytes → version 1798627693
```

So the "a new version is ready — reload" affordance that [sw.js](../src/sw.js)
provides today has a direct replacement that needs no service worker, and it is
*better informed*: today the worker finds out when it next checks, whereas here
the node pushes the moment the version changes.

One cost to note: the notification carries the **whole** container state, not a
delta, so every deploy pushes the entire archive (~571 KB for this app) to every
open page. That is over loopback, so it is cheap — but it is the same reason a
Freenet build should keep the bundle small.

### 7.4 Rolling back

The version number cannot go backwards, but the **content** can: republish the
previous build under a new, higher version. Measured working. So a rollback is

```sh
fdev website update dist-freenet-previous/ --key the-social
```

which is the same shape as `npx wrangler deploy` of an older build, and worth
keeping the previous `dist-freenet/` around for.

### 7.5 What the release process becomes

Today a push to `main` is the deploy: Actions runs the tests, builds, and
`wrangler deploy` ([DEPLOY.md](DEPLOY.md)). Freenet cannot join that pipeline as
it stands, for two reasons: publishing needs a **running node**, and it needs the
**signing key**, which is exactly the thing that must not live in CI. So:

- The web release stays as it is, unchanged.
- The Freenet release is a second, deliberate step from a machine that runs a
  node and holds the key — by hand, or on a self-hosted runner if that machine
  is yours. `fdev --node-url ws://…/v1/contract/command?encodingProtocol=native`
  can publish through a remote node, which moves the node requirement without
  moving the key requirement.
- The two builds are different artifacts and should be versioned as such, so
  "which version is on Freenet" is answerable without guessing.

### 7.6 The one thing not yet measured

All of the above was measured against a **local** node. How long a published
update takes to reach other peers' nodes on the real network is unknown, and it
is the remaining question for deployment — as it is for the rendezvous (§5). A
site whose updates take hours to propagate is still usable; a rendezvous whose
offers do is not. Both want the same measurement, and it is the natural next
thing to do after a second node is in the picture.

## 8. Notes

- `fdev website init <name>` writes the signing key to
  `~/Library/Application Support/freenet/website-keys/<name>.toml` on macOS.
  It is the only thing that can ever update the site; it belongs in a password
  manager, not in this repository.
- Set Vite's `base: './'` for a Freenet build. Absolute paths resolve against the
  node's root, not the contract, so `/assets/x.js` 404s while `./assets/x.js`
  works. Hash routing ([App.jsx](../src/ui/App.jsx)) is already right.
- The node injects its own scripts into the app frame — a `WebSocket` shim and
  a geolocation broker. An app that captures globals early should expect them.
- `fdev website update` needs a strictly higher version; the contract refuses
  rollbacks. There is no way to unpublish.
- Reference implementations worth reading before step 3:
  [River](https://github.com/freenet/river) (group chat, Rust/Dioxus, with a
  signing delegate) and [Raven](https://github.com/freenet/raven) (microblogging,
  TypeScript, closer to this stack). Raven serialises its reads — the TS client's
  `get()` promises settle FIFO with no request correlation, so concurrent gets
  mismatch their responses.
