# The Social — Messaging: DMs and group chat

Status: **stage A built · stage B built · stage C: group chat built and usable, strands
proposed** · 2026-12-12

Stage C is **half built, and the half matters**: group chat works, end to end and through
the interface, and chat has not moved off the public log. A group is sender keys per epoch
— an epoch is a membership generation in [src/core/epochs.js](../src/core/epochs.js), each
member device holds one sender chain distributed once per epoch over the pairwise sessions
of stage B, and a frame is encrypted once under a message key from the sender's own chain,
so a group of sixty costs what a 1:1 costs. [src/core/groups.js](../src/core/groups.js) is
the service over both (membership, distribution, reading),
[src/core/causal.js](../src/core/causal.js) turns the clock every frame carries into order,
delivery and gaps, and [src/core/chats.js](../src/core/chats.js) shows groups and people in
one conversation list. Two stores at schema v6, `chats` and `groupChains`, and no change to
the envelope or the backup format: a group header is shorter than a 1:1's and fits the
range release 1 has validated since it shipped, so a release-1 client replicates group
frames exactly as it replicates everything else it cannot read. Tests:
`test/stage-c.test.js`, a browser test taking a group through a real IndexedDB and back,
and four group steps of `test/e2e/app-scenario.js`.

The **interface** is built (§14): a group is made from the Messages section, which lists
groups and people together; a group conversation names who wrote each frame, counts who has
read ours, says when a frame somebody read has not arrived and when a concurrent change was
merged by rule; and a members card under the group's name — folded until asked for — shows
the members, the admins, and the actions this device's own epoch allows.
[src/ui/components/groups.jsx](../src/ui/components/groups.jsx) and
[src/ui/pages/GroupPage.jsx](../src/ui/pages/GroupPage.jsx), with every string in the
seven catalogues. Two things the interface needed from below it and now have: a group we
have left is still a group (`Groups#view`), where before its history would have keyed a
conversation nothing claimed; and removing a device of our own rolls every group epoch and
drops the sessions with it, which is §12's last unbuilt line.

What is **not** built is the other half of §2's stage C row: **strands** (§3.2) and
**conversation rooms** (§7), which is what would take chat off the public log. So a group
frame is still a `chat` message in its sender's own log, replicated to everyone who
replicates that log, and §15's third column and §20's "only members carry a frame" are not
yet true. The envelope does not care which log a frame sits in (§3.3), which is why these
could be separated; §20 lists what that costs in the meantime. Two things have to be
decided before they can be built, and neither is an implementation detail: §21's first open
decision is still open (whether chat moves off the public log at all, and what it costs to
lose a stranger's store-and-forward), and §7's `roomKey` is derived from a `convoSecret`
this document never defines — a group has one in its epoch, a 1:1 has no shared symmetric
secret at all, so giving a 1:1 a room means giving it a conversation key of its own and
making it a two-member group in all but name. §7's last bullet leaves a third question to
stage C as well: how two conversations with the same peer share one `chat` channel, when
scope is supposed to come from the channel rather than from a field in the frame.

Stage B release 2 (§18) is the ratchet itself, and it is what a private message now goes
through: every device publishes a `prekeys` bundle in its own log, a session is established
with X3DH the first time two devices speak, and a message is a `chat` frame under a
Double Ratchet with header encryption and lookup tags —
[src/core/ratchet.js](../src/core/ratchet.js) for the protocol over serializable state,
[src/core/sessions.js](../src/core/sessions.js) for this device's keys, its sessions and
the envelope, `chatSessions` at schema v5 for where they live, and
[src/core/chats.js](../src/core/chats.js) for the conversation over both envelopes. A
message key is spent on first use, so the plaintext a device keeps is the only copy there
is, and the backup carries it (§9). A sealed `dm` is still written to someone whose devices
have published no bundle — a client running release 1 — and still read, so a conversation
that began in stage A continues rather than breaking (§18). Tests: `test/ratchet.test.js`,
the release 2 half of `test/stage-b.test.js`, a browser test taking a conversation through
a real IndexedDB and back, and the messaging steps of `test/e2e/app-scenario.js`.

Stage B release 1 (§18) was the groundwork every client needed before anything wrote a
ratcheted frame: the `chat` and `prekeys` types are validated, stored, replicated and
ignored ([src/core/feed.js](../src/core/feed.js)), the `strands` object store exists at
schema v4 ([src/core/idb-backend.js](../src/core/idb-backend.js),
[memory-backend.js](../src/core/memory-backend.js)), the `chat` data channel is negotiated
on every connection ([src/net/peer.js](../src/net/peer.js)), and the scoped `chave` /
`cwant` / `cmsgs` frames have their wire format
([src/net/strand-frames.js](../src/net/strand-frames.js), over
[clock.js](../src/net/clock.js), shared with gossip). The strands store and the scoped
frames are still unused: they belong to stage C.

Stage A is in [src/core/chat.js](../src/core/chat.js) (the payload, sealing, attachments),
[src/core/chats.js](../src/core/chats.js) (conversations, history, sending),
`Rooms#converse` ([src/net/rooms.js](../src/net/rooms.js)), `Media#addSource`
([src/net/media.js](../src/net/media.js)), and the Messages section
([src/ui/pages/MessagesPage.jsx](../src/ui/pages/MessagesPage.jsx),
[ConversationPage.jsx](../src/ui/pages/ConversationPage.jsx),
[components/chat.jsx](../src/ui/components/chat.jsx)). Tests: `test/chat.test.js`, and
five steps of `test/e2e/app-scenario.js`. Where the build differs from the plan below it
is marked *as built*.

A design for private one-to-one and group conversations. Bare `§` references point at
[DESIGN.md](DESIGN.md); this document's own sections are written out (`§3 here`).

What already exists, and what this builds on: a `dm` message type whose body is a sealed
box with hidden recipients, validated by `isSealedBox` in
[src/core/feed.js](../src/core/feed.js), and `seal`/`open` in
[src/core/crypto.js](../src/core/crypto.js), both tested. Nothing writes or reads one.
The design below starts from that envelope, says where it is not enough, and replaces it
in two further stages.

---

## 1. What messaging has to be, here

Five properties, in the order they cost:

1. **Confidential and authentic.** Only the people in the conversation read it; every
   frame is provably from the person whose name is on it.
2. **It arrives.** There is no server to hold a message for an offline recipient (§1), so
   delivery has to come out of replication.
3. **Forward secret, and post-compromise secure.** A stolen device must not open last
   year's conversations, and must not keep reading next month's. Today's sealed box fails
   both: one X25519 key opens every DM ever sent, and every one of those ciphertexts has
   been replicated to strangers who keep it for good. **This is the single most important
   gap**, because the ciphertext archive already exists by design.
4. **Metadata-poor.** Hidden recipients are not enough: in a system where everyone stores
   everyone's log, "who writes how many private messages, when" is published to the whole
   network.
5. **Multi-device**, which §3.2 made a first-class concern and which messaging makes
   harder (see §4.2 here).

Three things we do **not** attempt, written here so they are not discovered later:

- **Anonymity.** The sender of a frame is the author of the log it sits in. Hidden
  recipients hide one half of the pair, never both.
- **Deniability.** Signal's MACs give a recipient no way to prove to a third party who
  wrote a message. The Social's frames are Ed25519-signed, because an unsigned message cannot
  enter a log at all (§4). A recipient who reveals a message key hands over a
  transferable proof of authorship. This is inherent to self-authenticating logs; it is a
  trade we make for store-and-forward with no server.
- **Hiding co-membership from members.** Everyone in a group learns who else is in it.

## 2. Three stages

Each is shippable on its own, in the roadmap's order (§13, milestone 4 then 12), and each
respects the two-release rule for new types (§4, and §18 here).

| Stage | What it adds | Envelope | Forward secrecy |
|-------|--------------|----------|-----------------|
| **A — DMs that work** *(built)* | 1:1 conversations, message requests, attachments, history | the `dm` sealed box **already accepted by every shipped client** | none |
| **B — the ratchet** *(built)* | device prekeys, X3DH, Double Ratchet, header encryption, lookup tags | new `prekeys` and `chat` types | yes, plus post-compromise security |
| **C — groups and strands** *(groups built; strands proposed)* | group chat, epochs, sender chains, causal order; chat moves off the public log | `chat` in per-conversation logs | as B |

Stage A is worth shipping *because* the type is already validated everywhere: it needs no
two-release wait and no protocol version bump, so DMs can exist while B is built. It must
ship with its weakness stated — in the interface while stage A was what conversations got
(§14 here; the per-conversation notices came off after stage C, once the ratchet was the
ordinary case), and in this document throughout — and with
**no expectation of history surviving into B**: stage B is a clean break (§18 here).

## 3. Where a private message lives

The central decision, and the one worth taking first because everything else hangs off it.

### 3.1 In the author's own log (stages A and B)

A `dm` or `chat` message is an ordinary message in the sender's log. Consequences, good
and bad, all of them structural:

- **Delivery is free.** Everyone replicating Alice carries her frames, so Bob gets them
  the next time he meets *anyone* who has them, not only Alice. Strangers are the
  store-and-forward layer this architecture otherwise lacks. For a network of mostly
  offline browser tabs, that is not a small thing.
- **Recipients must replicate the sender.** Bob only receives Alice's frames if Alice's
  log is in his replication set (§7.1). Under v1's open replication that is usually true
  by accident; under social-distance replication it is not. **So opening a conversation
  has to create a replication subscription in both directions** — a follow in everything
  but name. It must be the *private* follow of §6 ("not built yet"): gossip only, no
  per-author room, or else joining `author:Bob` tells the trackers that an IP that does
  not follow Bob publicly is very interested in him.
- **The whole network stores your chat.** Bandwidth and disk for people who can never
  read a byte of it, growing with how much you talk and how many followers you have.
- **The volume is public.** Not who you talk to — that stays hidden — but that you sent
  312 private frames yesterday between 21:00 and 23:30. Correlating two people's bursts
  is easy and needs no key.
- **A client that cannot parse a frame stalls the whole log.** Field sets are exact and
  `seq` must be contiguous (§4), so an unknown type is not skipped: everything after it
  looks like a gap. This is why `chat` needs its two releases (§18 here).

### 3.2 Strands: one private log per member, per conversation (stage C)

A **strand** is an append-only log like any other, written by a key that exists only
inside one conversation:

- When a device joins a conversation it generates a fresh Ed25519 **strand key** and
  writes its frames to that log and nowhere else.
- It announces the strand to the other members **inside the conversation**, encrypted,
  with a proof binding it to its device, exactly as a `device` message binds a device key
  to a root (§3.2):

  ```
  strandClaim = canonicalize({ t: "wisp/strand", convo: <group id>, device: <device key> })
  proof       = Ed25519(device key) over strandClaim
  ```

  The `wisp/` prefix is not a leftover to tidy: it is the namespace `wisp/device` and
  `wisp/prekey` already use, and those are frozen because they are signed
  ([RENAME.md](RENAME.md) §4.2). `wisp/strand` is not written anywhere yet, so it *could*
  be named freely — but a bundle that mixed `wisp/device` with `thesocial/strand` would
  only invite someone to "fix" the inconsistency in the direction that breaks signatures.
  One namespace, and it keeps the old product's name.

  So members know which member a strand belongs to, and nobody can plant one. The link
  between a strand and an identity never appears in public, because the announcement
  never leaves the conversation.
- Strands are validated by the same `feed.js` code as any log — signature, `seq`, `prev`,
  16 KB cap — and **persisted in their own object store** (§9 here), never in `messages`.
  `views` therefore never sees them: no strand turns into a person, a profile, a feed
  item or a line in "messages from N people stored in this browser".
- Strands are replicated only inside the conversation's room (§7 here), never listed in
  the global `hello` clock.

What that buys, against §3.1:

| | In the author's log | Strands |
|---|---|---|
| Who stores your ciphertext | everyone replicating you | conversation members only |
| Who knows you sent anything | everyone | members only |
| Store-and-forward when you are offline | any peer holding your log | other members only |
| Cost to strangers | real, and grows | none |
| Clock cost | adds to the global clock (§7.1) | scoped to the conversation |
| Public log | interleaved with chat | posts only |
| Observer sees | "an identity's log" | an unattributed log in an opaque room |

The price is the one line in the middle: **only members relay**. A 1:1 conversation where
both sides are offline makes no progress, where §3.1 would have let a follower carry the
frame. In a group, every other member is a relay, so groups lose almost nothing. For 1:1,
the sender's own other devices are relays too, and in practice two people who talk are
both usually reachable from the same social neighbourhood.

### 3.3 Recommendation

*As built: §3.1, as recommended.* A `dm` is a message in the sender's own log; a
conversation adds the other person's logs to `setWanted` and joins no room for them
(`Rooms#converse`), which is the private follow this needed. *Release 2 put `chat` in the
same place, and the envelope did turn out not to care: the frame carries no log id, and
`openFrame` is given the author and the person it belongs to by its caller.*

Ship **§3.1 for stage A** — it is the only thing that works with no new message type —
and move to **strands in stage C**, when groups arrive and the volume is what makes the
public-log cost obvious. Stage B's `chat` type is defined so that the same envelope works
in either place: a frame does not know which log it sits in.

Two consequences to accept with the recommendation: stage A's frames are in the log for
good (append-only), so the public record will always show that some private messages were
sent in that period; and a conversation that began in stage A keeps its strand-less form
until it is re-established in stage C, which the interface reports as a session reset
(§13 here).

## 4. Keys

Everything is WebCrypto, as §8 requires: Ed25519, X25519, HKDF-SHA256, HMAC-SHA256,
AES-256-GCM. A Double Ratchet needs nothing more, so no new dependency and no change to
the startup capability check.

### 4.1 What exists

- **Root Ed25519 key** = the user ID. Its log is the root log (§3.2).
- **Device Ed25519 keys**, each with a log, linked from the root log with a proof.
- **One X25519 key per identity**, shared by every device, published in the signed
  `profile` as `enc`, which is what binds it to the identity.

The binding is strong in a way server-based messengers cannot match: the key lives in an
append-only, replicated, hash-chained log. Nobody — no server, no operator, no attacker
who steals one device — can silently swap it or silently add a device. Every such change
is a message with a `seq`, visible to everyone who replicates the log, and rewriting
history forks the log, which the store reports as a `conflict`. **Key transparency is a
property of the data model, not a feature to build.**

### 4.2 Device messaging keys, and why the shared X25519 key has to go

§3.2 says the X25519 key is safe to share across devices because "decrypting writes
nothing, so it cannot fork anything".

**A ratchet makes decryption a write.** Opening a frame advances a chain key and deletes
the message key. Two devices sharing one ratchet state, unable to see each other, would
each advance it differently, and from then on each would reject the other's view of the
session — the same failure as two writers on one log, in state that is not even
replicated. So:

- The identity X25519 key **stays**, published in `profile.enc`, and keeps exactly two
  jobs: stage A's sealed boxes, and the first contact of stage B when the sender holds no
  prekey bundle for the recipient yet. It is never a ratchet input.
- Every device gains a **messaging identity key** (X25519) and a rotating **signed
  prekey** (X25519), announced in that device's own log:

  | Type | Body |
  |------|------|
  | `prekeys` | `{ ik, spk, spkSig, exp }` |

  `ik` is the device's long-term messaging key, `spk` the current prekey, `spkSig` the
  device's Ed25519 signature over `canonicalize({ t: "wisp/prekey", ik, spk, exp })`, and
  `exp` when it should stop being used. Latest message wins, like every other piece of
  state (§4). A device publishes one with the first message its person writes and rotates
  the prekey every 30 days.
  The signature is redundant inside a signed log and is there anyway, so a bundle quoted
  out of a log — in an invite code, say — still verifies on its own.

  *As built in release 1*: both keys are validated as X25519 public keys (the encoding of
  an author id), `spkSig` as a signature, and `exp` as a positive integer — not against
  the clock, because a message is valid for good and whether a prekey is too old to start
  a session with is a decision at the time of use. A prekey equal to the device's
  long-term key is refused, since it would make two of X3DH's three agreements the same
  value. `verifyMessage` rejects a bundle the log's own device did not sign.

  *As built in release 2* ([sessions.js](../src/core/sessions.js)): the keys live in `meta`
  under `chatKeys` — the long-term `ik`, and a **ring of the three most recent prekeys**
  with their private halves. The ring is why a sender using a bundle that has since
  rotated is still understood; it is also the one thing that keeps an *initial* frame
  re-derivable, so the ring's depth is what bounds that window (three rotations, about
  ninety days). A bundle is published the first time the service opens on a log that
  holds something of the person's, and again when the prekey is 30 days old or when what
  the log says is not what this device holds — which is what a restore looks like, since
  none of these keys are in a backup (§9). On a log with nothing in it the service
  publishes nothing and waits: a browser that has only looked is not a person, and a
  bundle written at first run made a log of every page load (DESIGN.md §3). It costs that
  device nothing — a first contact needs either its `profile.enc` or its bundle, and
  until the person writes a profile neither is there to read — so the bundle goes out
  with whatever they write first. A bundle whose `exp` has passed is not used; `exp` is
  two rotation periods out.

- **No one-time prekeys.** They are the part of X3DH that needs a server to hand out
  single-use values, which §1 forbids. What they buy is replay protection for the first
  message, and **the log gives that for free**: a frame sits at one `seq` in one log, so a
  replayed first message is a byte-identical duplicate the store already rejects
  (`duplicate`), and a *different* message at that `seq` is a `conflict`. The cost of
  dropping them is the one X3DH itself documents: the initial session has no
  post-compromise security until the recipient's first ratchet step.

### 4.3 The handshake

Alice starts a session with Bob's device *d*, using `prekeys` from *d*'s log:

```
DH1 = X25519(IK_A,  SPK_d)
DH2 = X25519(EK_A,  IK_d)
DH3 = X25519(EK_A,  SPK_d)
RK0 = HKDF-SHA256(ikm = DH1 ‖ DH2 ‖ DH3, salt = 32 zero bytes,
                  info = "p2p-social/v1/chat/x3dh")
AD  = rootA ‖ deviceA ‖ IK_A ‖ rootB ‖ d ‖ IK_d ‖ convoId
```

`EK_A` is a fresh ephemeral, sent in the first frame's header. `AD` is authenticated data
on every AES-GCM operation in the session, so a frame cannot be replayed into another
session, another conversation, or another pair of devices. Including both root ids is what
makes the session about *people*, not keys.

*As built in release 2* ([ratchet.js](../src/core/ratchet.js)): exactly this, with the
initiator's values first in `AD` so both sides build the same 224 bytes — the raw key
bytes, not their base64url spelling. `HKDF` is expanded to 64 bytes: the first 32 are the
root key, the last 32 the responder's next header key, which the responder needs before it
has ever sent. The initiator's **first** chain cannot take its header key from the root
chain, because the responder has to read that header to learn `EK_A` and get a root key at
all; it comes from `DH1` alone — `HKDF(DH1, salt = 0^32, ".../chat/initial-header")` — which only
the holder of `IK_A` or of `SPK_d`'s private half can compute. A session is per **pair of
devices**, keyed `${remoteDevice}:${role}`; when two devices start one at the same moment
`prefer()` picks the session whose initiator has the smaller device id, so both sides
choose the same one without talking about it.

### 4.4 The ratchet

Standard Double Ratchet, with header encryption, which The Social wants anyway (§5 here):

- **DH ratchet**: each side sends a new X25519 public key in the header when it next
  speaks after receiving; `RK, CK = HKDF(RK, X25519(…))`. Every round trip gives
  post-compromise security.
- **Symmetric ratchet**: `CK' = HMAC(CK, 0x02)`, and from `HMAC(CK, 0x01)` one HKDF
  expansion yields, in order, a **32-byte message key**, a **12-byte nonce** and an
  **8-byte lookup tag**. Message keys are single-use, so the nonce is derived rather than
  carried — twelve bytes saved per frame and no way to reuse one.
- **Header keys** come from the root chain, so a header is encrypted too.
- **Skipped keys** (out-of-order delivery, a device offline for a month) are kept per
  chain: at most **2000**, discarded after **30 days**, whichever comes first. The cap is
  what stops a peer forcing unbounded derivation; the expiry is what makes "old frames
  stop being readable" true rather than aspirational (§10 here).

*As built in release 2*: the DH ratchet is Signal's `DHRatchetHE` — on a header that opens
under `nhkr`, the receiving chain is derived first, then a fresh `dhs` and the sending
chain, so the next frame out carries the new key. The symmetric ratchet is one 52-byte
HKDF expansion per step, cut into message key, nonce and tag in that order. Skipped keys
are stored with the chain they came from and the time they were derived; `pruneSkipped`
enforces both the cap and the expiry on every step, oldest first. A chain counter stops at
2²⁴ − 1, the width the header gives it. Group sender chains (§4.5) are not built: they are
stage C.

### 4.5 Group keys: epochs and sender chains

Full MLS/TreeKEM wants a delivery service that gives every member the same order. There
isn't one, and building one would be building a server. So: **sender keys, per epoch**.

- An **epoch** is a membership generation: `{ n, members, admins }`, where `members` is a
  list of `{ root, devices: [{ device, ik }] }`.
- In epoch `n`, each member device generates one **sender chain** (a random 32-byte chain
  key) and distributes it **once** to every other member device over the pairwise ratchet
  of §4.4. O(members × devices) key entries per epoch, not per message.
- A frame is encrypted once under a message key from the sender's own chain, which
  advances exactly as in §4.4 and yields the same (key, nonce, tag) triple. So a group of
  sixty costs the same per message as a 1:1.
- **Forward secrecy within an epoch** comes from the chain; **post-compromise security**
  comes from a new epoch. Epochs roll on any membership change, and otherwise after
  **7 days** or **2000 frames**, whichever comes first.
- **Sender authentication is stronger than plain sender keys.** In Signal's group model a
  member holding the sender key could forge another member's message if the transport let
  it; here every frame is a message in the sender's own signed log, so forging one means
  forging an Ed25519 signature. A group member cannot put words in another member's mouth.
- **Transcript integrity** is also structural: a member cannot show two different
  histories to two members, because that means two messages at one `seq` in one log, which
  is a fork every holder detects (§4).

Key distribution for a new epoch is itself a `chat` frame with a `keys` payload, carried
by the pairwise sessions. A member who misses it asks for it: an `epoch` request names the
epoch number, and any member answers.

*As built in stage C* ([epochs.js](../src/core/epochs.js) for the state,
[groups.js](../src/core/groups.js) for everything that happens to it,
[ratchet.js](../src/core/ratchet.js) for the chains), *with four differences worth
naming:*

- *An epoch is `{ n, name, members: [{ root, devices: [device] }], admins, at }`: a device
  is **its log id alone**, not `{ device, ik }`. The whole epoch has to fit in one frame's
  payload, and a messaging key per device is a third of that budget for nothing — the key
  is in that device's own `prekeys` message, which is where addressing reads it from
  anyway, and reading it there means a rotated key is always the current one. What the
  epoch needs devices for is the **order** that gives each one its clock index (§6.3), and
  an id is enough. The epoch also carries the group's `name`, because a rename is a
  membership-neutral change that still has to reach everyone, and an epoch is the only
  thing that does.*
- ***Every member distributes its own chain for an epoch it adopts, once*** *— not just the
  proposer. So a membership change is one frame from whoever proposed it and one from each
  member that adopts it, and nobody coordinates. And the frame, not §17's count, is what
  binds: `#checkFits` refuses a change whose epoch would not fit one payload, with
  `chat.groupFull`. **§17's two caps cannot both be reached at once.** 64 members on one
  device each is 7604 bytes of the 8984 available; the same 64 on two devices each — the
  128 devices §17 also allows — is 10548, and is refused. 128 devices spread over four
  members fits. So the limit people will actually meet is a members × devices one, and the
  code says where it is rather than letting the epoch quietly fail to arrive.*
- *An `epoch` request is answered **only by the chain's owner**, where §4.5 said any member
  may answer. Forwarding another member's chain would mean handing over the position
  **we** have reached in it, which is neither what the asker needs nor ours to give.
  `catchUp` asks each member at most once per epoch, and only for a chain we hold none of
  — the case it exists for is a member whose prekey bundle had not reached the sender when
  the keys went out, which nothing else in the system repairs.*
- *A roll on **age or volume** is in `epochDue` and fires from `seal`: 7 days, or 2000
  frames counted on **this device's own chain** rather than the group's, which can only
  undercount, so a group errs towards re-keying late. Any member may roll — two members
  rolling at once propose the same membership under the same number, which
  `sameMembership` recognises, so neither has to win.*

*Chains for one epoch past the current one are kept (`KEPT_EPOCHS`), so a frame written
just before a change still opens; anything older is dropped, which is what makes a rolled
epoch mean something. Skipped keys are capped per chain by §17 and again across the group
(`GROUP_SKIPPED_TOTAL`, 4000), because a group holds a chain per member device and a
hundred chains at the per-chain cap is more than a browser profile should be asked for.*

## 5. The envelope

One new message type for stages B and C, deliberately shaped like the existing sealed box
so validation is the code already written:

| Type | Body |
|------|------|
| `chat` | `{ k: [ { t, h, w } … ], c }` |

| Field | Bytes → base64url chars | What |
|-------|------------------------|------|
| `t` | 8 → 11 | lookup tag, from the chain step (§4.4) |
| `h` | 54–86 → 72–115 | AES-GCM under the header key: `{ dh?, pn, n, e?, g? }` |
| `w` | 48 → 64 | AES-GCM: the wrapped content key |
| `c` | ≤ 9000 → ≤ 12000 | AES-GCM under the content key: the padded payload |

- **1:1**: one entry in `k` per recipient device, **plus one per other device of the
  sender's own** — which is how your phone sees what you wrote on your laptop, and why
  §4.2's per-device keys are not optional. The payload is encrypted once; only the 150-odd
  bytes of a key entry are per device.
- **Group**: a single entry in `k`, whose tag and wrapping key come from the sender's
  chain for the current epoch. Every member finds the same entry with the same tag.
- **Lookup tags replace trial decryption.** Stage A's hidden recipients cost one X25519
  agreement per entry per `dm` seen, on every client in the network; with ratchets there
  is no single key to try at all. Each receiver instead precomputes the next **256** tags
  per chain into an index, so dispatch is a map lookup. A tag that matches nothing, from
  an author whose session we know, is looked for by stepping that chain up to the skipped
  cap; anything else is ignored and counted. Tags are pseudorandom and change every frame,
  so an observer cannot even cluster two frames into one conversation. *As built in
  release 2, with one addition the plan did not have: every frame that matches no tag is
  also tried as a handshake, at the cost §11 sets out, because a handshake has no tag we
  could have precomputed.*
- **Padding.** The payload is padded to the next of **256, 1024, 4096, 9000** bytes, so
  length says almost nothing. A typical line of chat is indistinguishable from any other.
- **Payload** (CBOR or JSON, decided with the stack question in §14):

  ```
  { v, from, to | g, ts, clk?, text?, images?, reply?, kind?, pad }
  ```

  `from` must equal the identity the frame's log author belongs to — stage A's rule
  `from === author`, widened as §3.2 said it would have to be, and checked after
  decryption so a member cannot relabel someone else's ciphertext. `kind` carries the
  non-text frames: `keys`, `epoch`, `receipt`, `typing`, `remove`, `add`, `leave`.

**Validation** (`isChatBody`, beside `isSealedBox`): exact field sets; `k` of 1 to **32**
entries, no duplicate tags; `c` between 22 and 12000 base64url chars; every field a
base64url string of the length above; whole message ≤ 16 KB. Nothing in a `chat` body is
trusted beyond its shape — it is opaque bytes to everyone but a member.

*Built as described in release 1, with `LIMITS.chatKeys` for the entry cap and
`LIMITS.sealedCiphertextLength` for the payload, which stage A already had. Duplicate tags
are refused because they would make dispatch ambiguous for whichever receiver they collide
for, and cost nothing to catch here.*

*As built in release 2*, a `chat` frame is written and read, and the header is **binary**
rather than JSON — 38 bytes, or 70 with an ephemeral: `dh` (32) ‖ `pn` (u24) ‖ `n` (u24)
‖ optional `e` (32). Sealed with AES-GCM that is 54 or 86, which is the range release 1
already validates; as base64url, 72 or 115 characters. The nonce is derived from the
message number rather than carried, as in §4.4, which is what makes the smaller form fit.
`g` is absent because groups are stage C. The header's `AD` is the session's, and the
header's own plaintext is checked against the counter the receiver tried it at, so a
header cannot be moved to another position in the chain. `w` wraps a random content key
under the message key — one more layer than strictly needed for a 1:1, but it is what
lets one `c` serve every entry in `k`, and §4.5's groups will want it too. `c` is
AES-GCM under that content key with an **all-zero nonce and no additional data**, which is
safe precisely because the content key is random and used once; everything that binds the
frame to a session, a conversation and a pair of devices is already bound in `w` and `h`.
The payload is JSON — `{ v, from, to, ts, text?, images? }`, the stage A fields plus `v`
— and `from` is checked against the author's identity after decryption. *Since stage 4 of
[NOTIFICATIONS.md](NOTIFICATIONS.md) (§3.5) there is one more optional field,
`mentions`: the people the text names, as spans of it, under the same rule a post's
`mentions` are frozen to. A payload is cheap to extend where a body is not — a reader that
does not know the field refuses the payload and drops one message, rather than forking the
author's log — so accepting it needed a release of its own but not a day of its own.* Padding is not
built: a `chat` frame is as long as its content, exactly as a stage A `dm` is, and §20
keeps it as a limit.

*As built in stage C, a group frame is the **same envelope and a shorter header**: `g` (32)
‖ `pn` (u24) ‖ `n` (u24) — 38 bytes, 54 sealed, **72 base64url characters**, the low end of
the range release 1 has validated all along. There is no `dh` and no `e`, because a sender
chain takes no DH step: there is no new key for a root chain to come from, so the chain's
header key is derived once from the chain key it starts with and is fixed for its life.
`k` holds one entry whatever the group's size, and `w` wrapping a content key — the layer
§5 called "one more than strictly needed" for a 1:1 — is what makes that possible. The
additional data is `g ‖ u32(epoch) ‖ root ‖ device`, 100 bytes, which binds a frame to its
group, its epoch **and its sender**: a member holding every chain key in the group still
cannot pass a frame off as another member's, and a frame relabelled into another group it
is in opens for nobody. The group payload is `{ v: 3, from, g, ts, clk?, text?, images?, mentions? }`,
and a control frame is `{ v: 3, from, g, ts, kind, epoch | e, ck? }` with `kind` one of
`keys` or `epoch`. §5's other `kind` values — `receipt`, `typing`, `remove`, `add`, `leave`
— are not built: membership travels as a whole epoch rather than as a change, since there
is no server to replay a change log against, and receipts stay off (§6.3).*

## 6. Conversations

### 6.1 One to one

A conversation is identified by the pair of root ids, sorted and hashed:

```
convoId = base64url(SHA-256("p2p-social/v1/convo/dm/" + idLow + "/" + idHigh))
```

so both sides compute the same id with no negotiation, and the id reveals the pair only to
someone who already guessed it.

*As built in release 2* as `convoIdOf` in [ratchet.js](../src/core/ratchet.js), and used
for one thing: it is the last field of a session's additional data (§4.3), which is what
stops a frame being replayed into a different pair of people. Notes to self are the pair of
one id with itself, and work without a special case.

### 6.2 Groups

- **Id**: `base64url(SHA-256("p2p-social/v1/convo/group/" + creator + "/" + nonce))`,
  with a random 16-byte nonce. Not derived from any key, so re-keying never changes the
  id.
- **Membership** lives in the encrypted epoch state, not in any public message: who is in
  a group is not public. The creator is the first admin; **any member may add**, **only an
  admin may remove**, admins may promote, anyone may leave. (The alternative — adds
  restricted to admins — is §21's open decision.)
- **Concurrent changes** are inevitable with no total order. The rule: epochs are ordered
  by `(n, author id)`; two changes proposing the same `n` are merged as **union of adds,
  and removals win over adds**, because a removal is the safety-critical half and a
  member wrongly kept is worse than one wrongly dropped. The merge produces epoch `n+1`,
  and the interface says a concurrent change was merged rather than hiding it.
- **Invites** are a frame to the invitee over the pairwise session: the group id, the
  current epoch with its member list, and the sender chains the invitee needs. Out of band
  — someone not reachable by DM — an invite code in the §4.4 style carries the group id,
  the inviter's prekey bundle and a single-use invite key; it expires in 48 hours, and the
  code is what proves the holder was invited.
- **History before joining is not readable**, because the new member holds no earlier
  chain keys. An inviter may *offer* to share a transcript, which is then an ordinary
  attachment and visibly a copy, not a recovered original.
- **Removal** means a new epoch, new sender chains distributed to everyone but the removed
  member, and a new conversation room (§7 here), so they lose rendezvous as well as keys.
  Everything they already received, they keep; nothing can change that.
- **Size**: at most **64 members** and **128 member devices**. The bound comes from the
  epoch distribution (one key entry per device, in 16 KB frames), from the vector clock,
  and from a room where everyone tries to connect to everyone.

*As built in stage C, the id, the membership rules, the concurrent-change rule, the
unreadable history and the size caps are as above. The rest reads differently:*

- *Every member checks every change for itself, against the epoch it already holds
  (`authorize`): any member may add, only an admin may remove, admins may promote, anyone
  may leave, **nobody may demote**. There is no demote in §6.2, and allowing one by
  omission would let a member quietly strip a group of its admins — so an epoch that takes
  admin from someone without removing them is refused whoever proposed it. A group whose
  last admin leaves gets one (the lowest remaining member id), so it can never become a
  group nobody can remove anybody from.*
- ***The merge has two conditions §6.2 did not state***, *and both are load-bearing. We
  merge only when we hold the base both proposals came from: merging without it keeps just
  what the two agree on, and to a member who joined at one of those very epochs an add it
  has not heard of is indistinguishable from a removal, so it would merge itself or
  whoever was just added straight back out. And the incoming proposal must be one its
  sender was allowed to make **against that base** — otherwise a member who may not remove
  anyone could still have their removals merged in by everybody else, which would make the
  merge a way around `authorize` rather than a way of settling two legitimate changes.
  When either fails, nothing is adopted: we keep what we hold, and the merge the
  authorized members converge on reaches us as an ordinary newer epoch.*
- *A member who derives a merge that leaves **them** out leaves the group, rather than
  staying in a group its own epoch excludes.*
- ***Invites are the epoch itself***, *and there are no out-of-band invite codes. The
  `keys` frame carries the group id, the whole epoch and the sender's chain for it, over
  the pairwise session, which is exactly what a member needs and nothing more. Being added
  to a group is also the one way a stranger can put something in front of you without
  writing to you, so it goes through §11's gate: a group you made, or one you were invited
  to by someone you follow, is open; anything else waits as a request.*
- ***A removed member is told.*** *§6.2 said new chains go to everyone but them, which is
  true, but the epoch goes to them as well — with no chain key in it. A removal is not a
  secret from the person removed, and a member never told would go on being offered a group
  whose next frame they cannot read. Only the proposer sends it. They lose the next epoch's
  keys and keep everything they already had, as §6.2 and §20 say; what they do not lose is
  rendezvous, because conversation rooms are not built.*

### 6.3 Order and delivery

No server, so no total order. Each frame carries `clk`: a vector clock over the
conversation's logs, as a sparse map from the epoch's member-device **index** to the last
`seq` seen from it — indices, not 43-character ids, which is what keeps a 128-member clock
near 400 bytes instead of 6 KB.

- **Order on screen** is a topological sort of the causal order, ties broken by
  `min(ts, receivedAt)` then by id — the feed's rule (§4), for the same reason: a
  future-dated frame must not pin itself to the bottom of a conversation.
- **Delivery and read state fall out of the clocks.** If Bob's latest frame acknowledges
  my `seq` 41, my 41 is delivered. No delivery receipts to send and no metadata to leak.
  Read receipts are a `receipt` frame, **off by default**.
- **Gaps are visible.** A clock referring to a frame we do not hold says, exactly, that
  something is missing — so the interface can say "an earlier message hasn't arrived"
  instead of silently showing a conversation with holes.

*As built in stage C* ([causal.js](../src/core/causal.js)), *all three come out of `clk`
and nothing else — no frame is ever written to say a message was delivered. Two
corrections to the plan:*

- *A clock counts the sender's **chain number within an epoch**, not a log `seq`. A log
  holds posts and bundles too, so a gap in `seq` would be indistinguishable from an
  ordinary message, where a gap in a sender chain is exactly a frame that has not arrived.
  An entry is about the epoch of the frame that carried it; a clock from an epoch we do
  not hold has no index to read, and is dropped rather than guessed at.*
- *It travels as indices and is **stored keyed by device**, because the indices mean
  something only in the epoch that numbered them, and a stored message outlives its epoch.
  A device the epoch does not list — one linked since it was agreed — has no index and is
  left out of the wire form.*

*Order is causal depth (one more than the deepest frame a clock acknowledges), ties broken
by `min(ts, receivedAt)` then id, with a cycle guard: a clock is a claim, and a claim can
describe a cycle, which must not be able to hang a conversation. Delivery is a count — how
many other member devices have acknowledged a frame — which is what a group needs where a
1:1 needs a tick. **Read receipts are not built**: §5's `receipt` kind does not exist, and
with delivery falling out of the clocks there is nothing left for it to add but the one
thing §6.3 wanted off by default.*

## 7. Discovery and transport

Conversations get rooms of their own, through the existing Discovery interface (§5), with
an info-hash **only members can compute**:

```
roomKey  = HKDF(convoSecret, salt = "p2p-social/v1/convo/room", info = epoch ‖ day)
info_hash = SHA-1("p2p-social/v1/convo/" + base64url(SHA-256(roomKey)))[0..20]
```

- `day` is the UTC day number, and a member announces in **yesterday's, today's and
  tomorrow's** rooms, so a clock that is off by hours still meets people. Rotation stops a
  tracker from linking a conversation's traffic across days.
- A tracker learns that some set of IPs is in some opaque room. It cannot tell whose
  conversation, or that it is a conversation at all. It still learns that those IPs talk
  to each other — unavoidable, since that is the service a tracker provides. Relay-only
  mode (§5) hides the IPs from the other members but not from the tracker.
- **Frames on the wire are encrypted again**, under a key derived from `roomKey`, exactly
  as pairing frames are (§3.2, step 3): HKDF with info `frames`, a per-direction counter,
  AES-256-GCM. So membership proves itself — someone in the room without the key cannot
  read or send a single frame — and the chat channel needs no separate authentication.
  A removed member is locked out at the next epoch.
- **Strand replication** is scoped to that channel: a `chave` / `cwant` exchange over the
  conversation's own strand ids, never the global `hello` clock (§7.1). A third data
  channel beside `gossip` and `blobs` keeps chat off both.

  *As built in release 1*: the channel is negotiated on every connection (`chat`, id 2),
  and the frames have their format — `chave { have, more? }`, `cwant { have }` and
  `cmsgs { msgs }`, the clock chunked as gossip chunks its own. Nothing sends them yet.
  Their scope comes from the channel rather than a conversation id in the frame: a frame
  travels encrypted under the room key, so only a member can read one, and membership
  needs no separate proof. One conversation per encrypted channel is therefore assumed,
  and multiplexing two conversations with the same peer onto one connection is left to
  stage C to settle.
- Rooms count against the room budget (§6) at a priority between followed authors and
  referenced authors, with at least **2** slots reserved for conversations with unread
  frames, because a message waiting is more urgent than a profile that might be viewed.
- When no member is reachable, stage A falls back to gossip through the public log; stage C
  simply waits, and the interface says the message has not left the device yet.

## 8. Attachments

Images in chat reuse the composer pipeline of §4.2 unchanged — EXIF stripped, re-encoded,
sized, placeholder generated — and then diverge:

- Each image gets a **random 32-byte key**; the blob stored and transferred is the
  **AES-GCM ciphertext**, and its hash — the content address — is the hash of the
  ciphertext. So a blob reveals nothing, and two people sending the same picture do not
  produce the same hash.
- The key, the plaintext hash, the dimensions and the alt text travel in the frame's
  payload. A decrypted blob is checked against the plaintext hash before it is shown.
- **Serving them needed a new rule, and it turned out to be a smaller one.** §7.2 fetches
  only hashes that a *signed post* references, which no sealed message does, so the image
  layer gained `Media#addSource`: another place a blob reference can come from, giving the
  ciphertext's size, a log to ask for it, and that it is never evicted. The conversation
  service answers it from the payloads it has opened.

  *As built*, serving is left as it was — **any peer holding a blob serves it to anyone
  who asks by hash**. The plan said members only. Holding to that would have cost the one
  thing this architecture is short of, a relay for an offline sender, and bought nothing:
  the blob is ciphertext under a key only the conversation has, and its hash appears
  nowhere but inside a sealed payload. A stranger somehow given the hash gets bytes they
  cannot read. So strangers relay DM attachments without learning anything.
- The sender **pins** a chat blob until every member's clock acknowledges the frame, or
  for 30 days, then lets it fall into the ordinary 100 MB cache (§9). A recipient pins
  what it has decrypted while the conversation's history retention holds it (§10 here).
- Whether an encrypted blob may be relayed by non-members — turning strangers into
  storage for ciphertext they cannot read, with the spam risk that invites — is an open
  decision (§21 here).

## 9. Local state, history and backup

*As built, three of the four below: `chatMessages` in stage A, plus the meta keys
`chatScan` (how far each log has been read) and `chatState` (read marks, accepted and
declined conversations, and from release 2 the session resets of §13); `strands` in stage
B release 1, at schema v4, empty until stage C writes it; and `chatSessions` in release 2,
at schema v5, holding exactly what the table says — ratchet state, skipped keys and, in
memory only, the precomputed tag window, since recomputing 256 HMACs on open is cheaper
than storing them. Writes to `chatSessions` use `durability: 'strict'`, because a session
that the browser forgot after sending is a session whose chain the peer has moved past.*

*And in stage C the fourth, as **two** stores at schema v6 rather than one: `chats`, one
record per group — its id, creator, current epoch, the epoch that one replaced, who
proposed it, who invited us, whether a merge produced it and whether we have left — and
`groupChains`, one record per sender chain, keyed `group/epoch/device`. They are separate
because they have opposite lifetimes and opposite rules: a group record belongs in a
backup and a chain must never be in one (below), and a chain is written on every frame
read where a group record changes only when the membership does. Both use strict
durability, for the reason `chatSessions` does. What the table calls "my strand keys" is
not there, because strands are not built; retention settings are not there either,
because retention is not built for a 1:1 yet. A 1:1 still has no record of its own: its
membership is the pair of root ids and its settings live in `chatState`.*

Four new IndexedDB stores (schema v3, §9):

| Store | Key | Holds |
|-------|-----|-------|
| `chats` | conversation id | members, epochs, admins, my strand keys, unread and retention settings |
| `chatSessions` | session id | ratchet state, skipped keys, the precomputed tag index |
| `chatMessages` | frame id | **plaintext**, decrypted, with its causal position and delivery state |
| `strands` | message id | strand logs, validated like any log, invisible to `views` (§3.2 here) |

The third is the one that changes an assumption. Until now the log *was* the storage: a
message could always be re-read from its bytes. A ratcheted frame cannot — once its
message key is gone the ciphertext is noise, to us as much as to anyone. **So a
conversation's history is local plaintext, and it is the only copy.** It is as safe as the
browser profile, and nothing else.

*As built in stage A the backup does **not** carry it, and need not: the sealed messages
are in the logs the backup already holds, and the one key that opens them is in it too, so
a restore reads the conversations again from seq 1. What a restore cannot bring back is
the **attachments** — §3.1 collects the images of posts — so those return only from a peer
that still holds them. From stage B on, a message key is spent and discarded, and the
paragraph below applies in full.*

That makes the backup (§3.1) carry it: `chats`, `chatMessages` and decrypted attachments
go into the same password-encrypted file, in a new manifest section, under the same
PBKDF2-SHA256 at 600k iterations and AES-256-GCM. What a backup must **not** carry is live
ratchet state: restoring a snapshot of a ratchet means reusing keys the live device has
already spent. So a restore brings back **history and conversation membership**, and every
session re-handshakes into a new epoch — reported in the interface as a session reset, in
the same place a key change is (§13 here). A backup is therefore the only protection
against losing a conversation with a browser profile, and the Backup card should say what
it is protecting now that it protects more.

*As built in release 2* ([backup.js](../src/core/backup.js)): the backup file is at
**version 2**, and reads both 1 and 2 — a v1 file restores as it always did, with no
conversations. A v2 manifest gains a `chats` section carrying the opened messages and the
hashes of their attachments, and those hashes join the blob list, so a restore brings back
the pictures in a conversation as well as its words. No key of §4.2 and no ratchet state
goes in, so a restore is exactly as §9 describes it: history returns, every session starts
again, and the conversation records the reset with its date (§13 here; since stage C it is
recorded and no longer shown). One consequence worth naming: a restored device publishes
a new `prekeys` bundle at startup, which is a message of its own in its log. That made two
truthful-looking signals false — "this backup is out of date" and "restoring will replace
N messages of yours" both counted it — so both now count **authored** messages, the ones a
person wrote, and `isAutomatic` in [devices.js](../src/core/devices.js) says which types
do not count.

*Stage C needed **no backup format change**: groups ride inside the v2 manifest's existing
`chats` section, which a reader only requires to hold an array of messages, so a v2 file
written before groups existed still restores and one written after it opens on a build
without them. A restore brings back a group's membership and its history and **no chain**,
exactly as it brings back a 1:1's history and no session: a restored device is sent the
current epoch's keys again by every member that still holds them, which is the same
re-handshake §9 already describes, and `groupChains` is empty until they arrive.*

## 10. Deletion, and messages that really disappear

§11's "deletes are best effort" is true of posts and cannot be fixed: a public message
replicated to strangers is out of your hands for good.

Chat is the opposite, and it is worth being explicit about why. A ratcheted frame is
readable only through a message key held in one place — the recipient's device. **Discard
the key and the ciphertext is unrecoverable, even by the person who holds it.** Append-only
storage, which makes deleting a post impossible, makes deleting a message *complete*.

So:

*Not in stage A, where discarding the plaintext makes nothing unreadable: the box and the
key that opens it both stay. What is built is "Remove from this device", which removes the
plaintext and stops this device reading those messages again — and says, in the dialog,
that the sealed messages stay in the logs they belong to.*

*As built in release 2, that dialog tells the truth it could not tell before: a ratcheted
message removed here can never be read again, by anyone, because the key that opened it was
spent and is gone. It says both halves, because a conversation can hold both: a ratcheted
message is gone for good, and an older sealed one stays in the logs it belongs to, yours
and theirs, because an append-only log cannot forget. Retention, delete-for-me as a
per-message action, and `kind: "remove"` are not built: removing a conversation is the one
deletion there is, and it is now complete for everything ratcheted.*

- **Retention** is per conversation: keep everything (default), or discard plaintext and
  keys after 24 hours, 7 days, or 30 days. Set by either side, applying to its own copy;
  a shared setting is a request, and the interface says so rather than promising it.
- **Delete for me** removes the plaintext and the key. Nothing remains to re-decrypt.
- **Delete for everyone** is a `kind: "remove"` frame other clients honour. It is a
  request, like everywhere else, and the interface must not imply more.
- The skipped-key expiry of §4.4 means an undelivered frame stops being deliverable after
  30 days, which is the same property seen from the other end.

## 11. Unsolicited messages, requests, blocking

The anti-spam mechanism is already in the architecture: **a frame that nobody replicates
never arrives.** Under social-distance replication (§7.1), a stranger's log is not in your
set, so their frames do not reach you at all.

- **Message requests** *(built)*. A first message from someone you do not follow lands in
  a requests list, not the conversation list: no unread badge, and nothing of theirs is
  fetched until it is accepted. Accepting and declining are both local, so the sender is
  told nothing either way. Accepting creates the private follow of §3.1 here; declining blocks
  quietly, with no signal to the sender.
- **Cold contact** — someone genuinely outside your neighbourhood — needs a deliberate
  act: a **contact code**, the §4.4 encoding of `{ root, device, prekey bundle }`, which
  you hand out as you hand out a pairing code. Holding one is what lets a stranger's first
  frame reach you, and you can stop honouring a code at any time.
- **Blocking** already purges and refuses a log (§7.1); a blocked person's frames are
  dropped before decryption is attempted.
- **Rate limits** per sender per conversation, so a member cannot flood a group's room.

*As built in release 2*: message requests work for a ratcheted first frame exactly as they
do for a sealed one — a first `chat` from someone you do not follow lands in requests, and
accepting is what starts fetching anything of theirs. The contact code and the per-sender
rate limits are not built. What a stranger's frame actually costs is worth being exact
about, since release 2 is the first release where a client reads frames it cannot open:
tag windows first, which is a map lookup; then, because any frame may be a handshake
(including from a device we already know — see §4.3), one AES-GCM header-open attempt per
key entry per prekey in the ring, at most three. The X25519 agreement each of those needs
is derived once per `(their key, our prekey)` pair and cached, so it is not paid per frame.
A frame from a device that has published no bundle costs nothing at all: there is nothing
to try.

## 12. Multi-device

What §3.2 left for later, now concrete:

- Each device has its own messaging keys and its own sessions (§4.2 here). A 1:1 between
  two three-device people is nine sessions, which is Signal's arithmetic and is why the
  content key is wrapped per device rather than the payload encrypted per device (§5 here).
- A frame is addressed to **the sender's other devices too**, so sent messages appear
  everywhere.
- **Pairing a new device** (§3.2) gains two steps: the new device publishes `prekeys` in
  its own log, and the main device hands over `chats` and `chatMessages` — the history —
  in the same encrypted exchange that already carries the logs. It does **not** hand over
  ratchet state; the new device establishes its own sessions, and its first frame to each
  conversation is what tells the others it exists.
- **Removing a device** (`active: false`) must also roll every group epoch the identity is
  in and re-handshake every 1:1 session, or the removed device keeps reading. That is new
  work the current removal does not do, and the interface should report it as part of
  removal rather than leaving it silent.
- A device removed while offline cannot be made to forget anything. As with a stolen key
  (§3.2), the window is until the removal reaches the others.

*As built in release 2*: addressing is as described. `targetsOf` collects every active
device of the partner that has published an unexpired bundle, then every active device of
our own except this one, capped at `LIMITS.chatKeys`; partner devices come first, so if
the cap ever bites it is our own copies that are dropped and not the message. A message from a
one-device person to a two-device one therefore carries two entries — one per device of
theirs — and the answer from either of their devices also carries two: one for us, and one
for the other device of their own, which is how the phone sees what the laptop sent. The
two steps pairing gains are **half built**: the new device does
publish `prekeys` in its own log and does establish its own sessions, so it can send and
receive at once; handing over `chats` and `chatMessages` is not built, so a newly paired
device starts with the history it can read from the logs — stage A's sealed `dm`s — and
nothing of what was ratcheted before it existed. A restore from backup is the way to move
history today.

*As built in stage C*, **removal does the three things §12 asks of it**, in the order each
one depends on: the `device` message, which is what makes the device removed and what makes
`bundlesOf` stop offering its prekeys; then `Groups#rekeyAll`, a new epoch for every group
this identity is in, with our own member record read from the store again — the roll is what
stops the removed device reading what follows, and refreshing the record is what takes its
id out of the membership, so it stops holding a clock index for a device nothing will be
addressed to again; then `Sessions#forget`, so a later message to our own devices starts a
handshake rather than continuing a chain the removed device could follow. The interface
reports it rather than leaving it silent (§12): the Devices card says how many groups were
re-keyed. A device removed while offline still cannot be made to forget anything, and the
window is still until the removal reaches the others.

## 13. Verification, and when keys change

The Social starts ahead here: **the user ID is the public key**, shown next to every name
already (§3), so there is no trust-on-first-use problem for the identity key and no
"safety number" to invent. Verifying a contact is comparing the 43-character id, in
person or over a channel you trust — or scanning it.

What can change is the set of devices and prekeys under that id. Because those changes are
messages in a replicated, hash-chained log (§4.1 here), they are **auditable, not merely
notified**: a client can show when a device appeared, which log said so, and that no
history was rewritten. The interface should distinguish three cases, which other
messengers blur into one warning:

| What happened | What a reader can verify | What to show |
|---------------|--------------------------|--------------|
| New device linked | a `device` message with a valid proof, at a `seq`, in the root log | "Bob added a device, 3 days ago" — informational |
| Prekey rotated | a `prekeys` message in that device's log | nothing |
| Session reset (restore, reinstall) | a handshake that does not continue the old chain | a notice in the conversation, with the date |
| Fork | two messages at one `seq` | a warning, and refuse to send until resolved |

The last row is the one no server-based messenger can offer, and the one that matters: a
forked log is evidence of a cloned identity or a tampering attempt, and the store already
detects it.

*As built in release 2*, rows two and three. A rotated prekey shows nothing, and is
understood by a sender still holding the old bundle (§4.2). A session reset is detected as
the table says — a handshake that does not continue the old chain — and concretely as a
device's **messaging key changing** under a session we already hold: on either side, the
one that sends or the one that opens the new handshake. It is recorded per conversation in
`chatState` with its date and reaches the interface as the conversation's `resetAt`. Row
one, the new-device notice, and row four, refusing to send into a fork, are not built.

*Changed after stage C*: the reset is still detected and still recorded — the detection is
what keeps the session honest — but it is **no longer shown**. A dated line about an
encrypted session being set up again named nothing a reader could do and appeared most
often for the most ordinary reason there is, somebody reinstalling the app. What a reader
can act on is still there and still verifiable: the id next to every name (§3). If the
new-device and fork rows of the table are ever built, they go on screen on their own
terms — those *are* actionable — and not as a return of this one.

## 14. Interface

- A **Messages** section in the navigation ([src/ui/layout/navigation.jsx](../src/ui/layout/navigation.jsx)), with a conversation list,
  a requests list, and per-conversation screens. One more `NAV_ITEMS` entry and one more
  route.
- The composer is the one from §4.2, in a conversation shell: text, up to 4 images, alt
  text. Replies within a conversation reuse the `reply` refs of §4.3.
- **State that is honest.** Sending, sent, delivered (from the clock), and "not sent yet:
  nobody in this conversation is reachable" — which is a real and frequent state here and
  must not be shown as a failure.
- **Stage A says what it is.** A one-line, dismissible note in every conversation:
  messages are encrypted end to end, and a stolen device can read the whole history. It
  comes down in stage B.

  *As built in release 2*: it comes down per conversation, not all at once, because which
  envelope a conversation uses depends on the other person's client. A conversation that is
  ratcheting shows no warning. One that is not — because this person's devices have
  published no prekeys — keeps the stage A note, now worded as what it is: not forward
  secret, and why. A conversation that *is* ratcheting but has sealed messages earlier in
  it shows a third, dismissible line saying the older messages are the ones a stolen device
  could still read. The three are mutually exclusive, and the conversation's `encryption`
  and `legacy` are what the screen reads, so the interface never has to know about X3DH.

  *Changed after stage C*: **none of the three is on screen any more**, and neither is
  §13's reset line. Each named a property of the envelope rather than anything a reader
  could decide or do, and the one that appeared most — "from here on, a key that changes
  with every message" — appeared precisely when the news was good. The envelope is still
  chosen per message and the conversation still carries `encryption`, `legacy` and
  `resetAt`, so a build that wants to say something about them can; the weakness itself is
  stated in this document (§2, §15) and in the release notes, which is where §2's stage A
  requirement now lands. Nothing about *delivery* was touched: "not sent yet, nobody
  reachable", the group's delivery count and the gap notice are all facts about this
  conversation, and they stay.
- **Newest first, a page at a time.** A conversation reads top-down from the last thing
  said; scrolling down walks backwards through the history, and the next page is fetched
  into the DOM by an observer on a sentinel under the oldest bubble shown
  (`MessageList` in [src/ui/components/chat.jsx](../src/ui/components/chat.jsx)), never by
  a button. Three reasons it is this way round and not the usual one. A conversation here
  can be *long and local*: there is no server paging it, so the whole history is already in
  memory and the only cost worth avoiding is laying it out. There is no scroll-to-bottom
  problem to solve, and so no fight with a sticky composer, a late-arriving frame or a
  restored scroll position — the newest message is where the page already is. And the
  order the frames arrive in is not the order they are read in: a group's order is a
  topological sort of its vector clocks (§6.3), so the window is the tail of that sort and
  the reversal is a reading order laid over it, which keeps a late frame from re-sorting
  what somebody is in the middle of reading. The window is component state, keyed by the
  conversation, so changing conversation starts at the newest page again, and writing a
  message scrolls back to the top, because that is where the message just written is.
- **The composer is pinned, on a phone too.** It is sticky at the foot of the window, and
  a sticky box stops at the bottom edge of its own parent and underneath whatever is
  painted over it — which is why this worked on a desktop and not on a phone. Two things
  were in the way there: the navigation, a bar fixed over the page on small screens and
  almost exactly as tall as the composer, so the composer spent the whole conversation
  hidden behind it; and the shell's footer and bottom padding, which sit below the page
  and let the composer slide up by their height at the end of a scroll. So the composer
  now stops on top of the bar — `BOTTOM_NAV_HEIGHT` in
  [src/ui/layout/navigation.jsx](../src/ui/layout/navigation.jsx), the one place that
  number is written — and a conversation is the one screen the shell gives neither footer
  nor bottom padding: the page ends where the composer does. The viewport meta also asks
  for `interactive-widget=resizes-content`, so a phone keyboard shortens the page rather
  than covering the box being typed into.
- Group screens show members with their short ids, who may add and remove, when the epoch
  last changed, and any merged concurrent change (§6.2 here).

  *As built in stage C*, and the shape of it is worth recording, because four of these are
  things a server-based messenger does not have to say:

  - **One list.** A conversation is keyed by a person's root id or by a group id, which
    have the same shape because both are hashes (§6.2), so the Messages section needed no
    second list, no second unread count and no second read mark. A row differs in three
    details: a group mark instead of an initial, a member count instead of a short id, and
    a preview that says who spoke — a line on its own tells you nothing in a group of
    twelve. One route serves both screens, and which one you get is decided by whether the
    conversation has a group, since the id cannot say.
  - **Who wrote it, and who has read it.** A bubble in a group names its sender, and our
    own bubbles carry a count of the other member devices that have acknowledged them —
    a count rather than a tick, because that is what a group needs, and one that comes out
    of the clocks the frames carry with no receipt ever sent (§6.3).
  - **A gap is a fact.** A clock naming a frame this device does not hold says exactly
    that, so the conversation says how many messages somebody has read and we have not,
    instead of showing a history with holes in it. It is also what makes `catchUp` run
    (§4.5), which is the only repair there is for a chain that never arrived.
  - **A merge is reported, not hidden.** When two members changed the membership at one
    epoch number, the group says the two changes were settled by rule — removals winning
    over adds — and points at the member list, because the result may be what neither
    member asked for (§6.2, §20).
  - **The rules are this device's reading of its own epoch.** The actions the members card
    offers follow `isAdmin` on the epoch *we* hold. They are not a permission system: every
    other member checks the same rules against its own epoch before adopting what we
    propose (epochs.js `authorize`), and the service refuses the same things again with the
    codes §14's last bullet requires.

    *Changed after stage C*: the card no longer spells those rules out in prose, and no
    longer prints the membership generation and the date it last changed. What a member may
    do is visible in what the card offers them, and a reader who wants the rule can read it
    here; an epoch number is a protocol counter, and the merge notice above already says
    the one thing a changed epoch can mean to a reader. The card is also **folded by
    default and sits under the group's name**, opened from its own heading: who is in a
    group is part of what the group *is*, so it belongs beside the name, and it is a
    question asked now and then rather than one being answered continuously. The rows stay
    mounted while it is closed, so opening it costs nothing and nothing re-sorts under the
    pointer.
  - **Who cannot be in a group, and why.** A group frame is ratcheted or it does not exist,
    so somebody whose devices have published no prekey bundle cannot be a member at all
    (`Chats#canJoinGroup`). The picker counts them and says so rather than leaving them
    out, because "where is Carol?" deserves an answer.
  - **A group we have left keeps its history and loses its composer**, and says which: what
    we read, we keep, and the next frame is not ours to read (§6.2, §20).

  Not built in the interface: nothing offers to make a group from a person's page (the way
  in is the Messages section), and there is no retention setting, because retention is not
  built for a 1:1 either (§10).
- **The §10 boundary holds**: `src/core/` and `src/net/` stay free of the interface, so
  failures carry a `code` and `params` beside an English `message` — a `ChatError`
  alongside `ImageError`, `BackupError`, `PairingError` — and the interface translates by
  `errors.<code>`. Every string is in the seven catalogues; nothing ships English-only.

## 15. What each party learns

| | Stage A (sealed box in the public log) | Stage B (ratchet, public log) | Stage C (strands) |
|---|---|---|---|
| A tracker | which author rooms your IP joins | same | plus: your IP is in some opaque room with these other IPs |
| Any peer replicating you | that you sent *n* private frames, when, how big | same, minus size (padded) | nothing |
| A conversation member | everything in the conversation; co-membership | same | same |
| Your relay, if you set one (§5) | IP pairs, timing, volume; never content | same | same |
| Someone who steals your device | **every conversation, for ever** | history on that device; nothing older than its retention; nothing future after the next epoch | same |
| Someone who archived the network's traffic | everything, once they get your key | nothing | nothing, and no archive to hold |

The bottom two rows are the argument for stage B, and the second row is the argument for
stage C.

*As built in release 2*, the bottom two rows hold, which is what stage B was for: a stolen
device gives up the history it still has and nothing before a spent key or after the next
round trip, and an archive of replicated ciphertext opens for nobody, ever. The "minus size"
in row two does not hold, because padding is not built (§20).

*The third column does **not** hold as built, and will not until strands do: a group frame
is a `chat` message in the sender's own public log, so the table's stage B column is the
true one for groups too. A peer replicating a member learns that they sent *n* private
frames, when and how big, whether those frames were to one person or to a group of twelve;
a tracker learns the author rooms their IP joins. What a group adds beyond a 1:1 is that
**co-membership stays hidden from everyone outside it**: the epoch is in the encrypted
state, a frame names no group, and the single key entry looks like any other — so a
replicating stranger cannot tell a group frame from a 1:1 frame, let alone who else is in
it.*

## 16. Threat model additions

Rows for §11:

| Threat | Mitigation |
|--------|------------|
| Reading a stolen device's whole message history | Double Ratchet: message keys are single-use and discarded; retention discards plaintext; a new epoch locks the thief out of what follows (§4.4 here) |
| An archive of replicated ciphertext, opened later with a stolen key | Forward secrecy; and in stage C there is no archive, because non-members never hold a frame (§3.2 here) |
| A group member forging another member's message | Every frame is a message in the sender's own signed log, so sender keys do not grant impersonation (§4.5 here) |
| A member showing two different transcripts | Two messages at one `seq` is a fork, which every holder detects (§4) |
| A removed member reading on | New epoch, new sender chains, new conversation room; they keep only what they had (§6.2 here) |
| A silent extra device, or a swapped key | Impossible to do silently: both are messages in an append-only replicated log, auditable by date and `seq` (§13 here) |
| Correlating private traffic volume | Padding to size buckets; in stage C, frames never reach non-members |
| Linking a conversation's traffic across days | The room hash rotates per epoch and per UTC day (§7 here) |
| Chat attachments fetched by strangers | Blobs are ciphertext under a per-image key, hashed after encryption, and served only to members (§8 here) |
| Trial-decryption cost as an amplification vector | Lookup tags: a frame costs a map lookup, not a key agreement per session (§5 here) |
| A flood of frames into a group room | Per-sender rate limits, the per-room connection cap (§6), and signatures making bad frames harmless |
| Replaying a first message, which one-time prekeys would have stopped | A frame sits at one `seq` in one log: a replay is a `duplicate`, a substitution a `conflict` (§4.2 here) |

## 17. Parameters

| | Value | Why |
|---|-------|-----|
| Group members · member devices | 64 · 128 | epoch distribution fits 16 KB frames; a room where all connect to all |
| Key entries per frame | 32 | ~150 bytes each, beside a 9 KB payload |
| Ciphertext | ≤ 12000 base64url chars | the existing `sealedCiphertextLength` |
| Padding buckets | 256 · 1024 · 4096 · 9000 bytes | a line of chat looks like any other |
| Lookup tag | 8 bytes | collisions are a cheap retry, not a failure |
| Precomputed tags per chain | 256 | map lookup for the common case |
| Skipped message keys | 2000 per chain, 30 days | bounds derivation work and how long a frame stays deliverable |
| Prekey rotation | 30 days | |
| Epoch roll | membership change, 7 days, or 2000 frames | post-compromise security on a schedule |
| Conversation room | rotates per epoch and UTC day, ±1 day announced | clock skew |
| Invite code | 48 hours, single use | |
| Retention | keep · 24 h · 7 d · 30 d | per conversation, per side |
| Chat text | 4000 chars | the post limit (§4.1) |

*As built in release 2*: the key-entry cap, the tag width, the precomputed window, the
skipped cap and expiry, the prekey rotation and the text limit are all as above. A prekey's
`exp` is two rotation periods, sixty days, and three are kept (§4.2). The padding buckets
are not built (§20); the group, epoch and room parameters are stage C.

*As built in stage C*: the member and device caps and the epoch roll are as above, with
two notes. The caps are both checked, but **they cannot both be reached**: the limit that
binds is one frame holding the whole epoch, so 64 members × 2 devices is refused with
`chat.groupFull` where 64 × 1 and 4 × 32 fit (§4.5 has the byte counts). And the 2000
frames are counted on the rolling device's own chain, not the group's. The **conversation
room** row is not built, because rooms are not; the invite code is not built either,
because an invitation is the epoch itself (§6.2). One parameter is new: **4000 skipped keys
across a group**, above §17's 2000 per chain, since a group holds one chain per member
device.

## 18. Rollout

`prekeys` and `chat` are new types, and §4's rule is unforgiving: a client that does not
know a type rejects the message, **and then every later message of that log looks like a
gap**. A device publishing `prekeys` before every client accepts it would make its own log
unreadable to anyone running yesterday's build.

So, in order:

1. **Release 1** *(built)*: accept, store, replicate and ignore `prekeys` and `chat`.
   Nothing writes either. This is also when the `strands` store and the scoped
   `chave`/`cwant` frames land, unused.
2. **Release 2** *(built)*: devices publish `prekeys`; sessions are established; `chat` is
   written.
3. Stage A can ship **before either**, because `dm` is already accepted everywhere.

*As built, release 1 is four things and no behaviour:*

- *`isChatBody` and the `prekeys` validator beside `isSealedBox` in
  [feed.js](../src/core/feed.js), so both types enter a log and replicate like any other
  message — which is the whole point: an unknown type makes every later message of that
  log look like a gap, and `test/stage-b.test.js` pins that a post written after a frame
  and a bundle still arrives. `views`, the feed, the conversation list and the backup
  derive nothing from either.*
- *A `prekeys` message is checked against its own device's signature at ingest
  (`bad prekey signature`), beside the `device` proof — the one claim in these bodies that
  can be checked without a session. `prekeyClaim` is exported so a bundle quoted into a
  contact code (§11) signs and verifies the same bytes.*
- *The `strands` object store at schema v4, with `loadStrand`, `putStrandMessage` and
  `deleteStrand` — strict durability, as for `messages`, because our own strand is a log we
  write. It lands now so that stage C needs no schema upgrade, and the browser test holds
  it to the property §3.2 asks for: a strand round-trips, is validated by the same
  `verifyMessage`, and appears in no clock, no author list and no view.*
- *The `chat` data channel (id 2, beside `gossip` and `blobs`) and the frames it will
  carry: `chave` / `cwant` as in §7, plus `cmsgs` by analogy with gossip's `msgs`, built
  and parsed by [strand-frames.js](../src/net/strand-frames.js). The clock chunking is
  gossip's, moved to [clock.js](../src/net/clock.js) and shared, so a strand clock
  outgrowing a frame is already handled. Nothing instantiates any of it; the channel is
  what had to land early, because a negotiated channel the other side never creates
  swallows every frame sent to it.*

*As built, release 2 is five things and the behaviour release 1 was clearing room for:*

- *[ratchet.js](../src/core/ratchet.js) — X3DH and the Double Ratchet as pure functions
  over serializable state, with no knowledge of the store, the identity or the log. It
  takes a session and a header and returns a new session and a key; everything about who
  may speak to whom is somebody else's problem. That is what makes it testable against
  Signal's own specification rather than against the app.*
- *[sessions.js](../src/core/sessions.js) — the part that does know: this device's
  messaging keys and prekey ring, when to publish a bundle, which devices a message is
  addressed to, which sessions a frame might belong to, and what to persist. `seal` returns
  a `chat` body or null; `openFrame` returns the plaintext, `notOurs`, or `noKeys`. Both
  commit a spent message key even when what comes out of it is junk, because "read once"
  has to be true of a frame that fails to parse too.*
- *The ratchet made an injected dependency. `Chats` takes a `sessions` or takes nothing,
  and `Chats` without one **is** a release-1 client: it writes `dm`, reads `dm`, and knows
  nothing of `chat`. That is not a test seam — it is how a conversation with somebody
  running yesterday's build works, and it is why all of stage A's tests still run
  unchanged.*
- *Storage and backup: `chatSessions` at schema v5 in both backends, and backup file
  version 2 carrying conversations and their attachments (§9).*
- *The interface: the three notices of §14, the session reset of §13, `chat.noDevice`
  beside the existing refusals, and the seven catalogues saying all of it.*

*As built, stage C's groups needed **no release of their own**, which is the part worth
recording. §18's two-release rule is about new message **types**, and groups introduce
none: a group frame is a `chat` body with one key entry, a 72-character header and a
payload that only a member can read. 72 is inside the 72–115 range `isChatBody` has
validated since release 1, so every shipped client stores and replicates a group frame
already, and a client without `Groups` treats one exactly as it treats a 1:1 frame it
cannot open — it tries its own sessions, finds nothing, and moves on. The service is an
injected dependency for the same reason the ratchet is: `Chats` takes a `groups` or takes
nothing, and `Chats` without one is a client that has 1:1 conversations and no groups. The
schema upgrade to v6 is one-way as every other has been, and the backup format did not
move at all (§9). Strands, when they come, are the opposite case: they are what release 1
cleared the ground for, and the `chave`/`cwant`/`cmsgs` frames and the `strands` store
have been sitting unused since.*

Which envelope a message goes in is decided per conversation, per message, by whether the
other person's devices have published a usable bundle: `chat` when they have, `dm` when
they have not. A conversation can therefore start sealed and continue ratcheted, and which
it is stays on the conversation as `encryption` and `legacy` — the screen stopped saying so
after stage C (§14 here). Stage A conversations do not carry into stage B: a sealed-box
history stays readable locally, and the conversation establishes a ratcheted session.
Pretending otherwise would mean keeping the non-forward-secret path alive for ever, which
is the thing being fixed.

## 19. Tests

In the style of the suite already there — Node tests for `src/core` and `src/net`, browser
tests for the pipeline, end to end on the built app:

*Built for stage A, in `test/chat.test.js`: padding buckets and the round trip through
canonical JSON; a payload refused for every field it could get wrong, and an attachment
refused for every way its ciphertext could be mis-described; a box that opens for its
reader and its sender and for nobody else; a DM to yourself sealed once; two boxes of the
same text sharing nothing an observer could match; ciphertext stolen into another log
refused; a box addressed to someone else refused even when it opens; junk, non-JSON and
tampered boxes dropped; an attachment addressed by the hash of its ciphertext and not of
the picture, with a zoom key of its own, and a wrong key failing loudly; a message
reaching the other side with both sides seeing one conversation; a relaying stranger
holding ciphertext that names neither the text nor the recipient; unread counts and
reading them; requests, declining without publishing anything, and someone you follow
never being a request; writing refused with a reason when there is no key, no partner or
no room in a box, and the log not growing when it is; an attachment stored before the
message that names it and kept; a DM from a linked device attributed to its person even
when it arrives before the device link; nothing opened twice across a restart; a
conversation removed and not opened again; and the partners that go into `setWanted`.
In `test/e2e/app-scenario.js`: Alice writes Bob from his page and it stays out of every
feed; Carol replicates it and can read nothing of it; it arrives, is read, and is
answered, with the unread badge appearing and clearing; a message from someone Alice does
not follow waits as a request until she accepts it; and a conversation removed from one
device while the other's stays.*

For stages B and C:

- `crypto`: X3DH agreeing on both sides; a handshake refused for a bad prekey signature or
  a mismatched `AD`; ratchet chains agreeing through reordering, through a gap inside the
  skipped cap, and refusing past it; a message key unusable twice; tags matching only
  their own chain; header decryption failing on the wrong key; padding round-tripping to
  the exact bucket. *Built in `test/ratchet.test.js`, all but the padding: X3DH agreeing
  on both sides and for two devices of one person; the ephemeral present in the first
  header and gone from the second, at the header lengths §5 claims; a handshake opening
  nothing under other additional data or against a prekey this device never published; a
  stranger holding every public value in the exchange getting nowhere; the root key
  changing over six round trips; frames read out of order and no key usable twice; a gap
  past the precomputed window found only on the deep pass, with the skipped store holding
  exactly the keys in between; a chain ending while keys from it are still outstanding;
  header keys, header counters and additional data each isolating a session from its
  neighbour; two devices starting a session in the same instant converging on one by
  `prefer`; a session with no sending chain never being chosen to send on; and a note to
  self.*
- `chat`: body validation, exact field sets, duplicate tags refused, 16 KB and entry caps;
  `from` not matching the log's identity refused after decryption; a frame relabelled into
  another conversation refused by `AD`. *The first three are built in
  `test/stage-b.test.js` and `test/feed.test.js`, together with what release 1 is really
  about: a log carrying both new types replicating whole, nothing in `views` or the
  conversation list changing because of them, a bundle signed by the wrong key refused,
  the strands store invisible to everything that reads the replicated logs, and the scoped
  frames chunking, batching and dropping junk. The rest is built in release 2, in the same
  file: a bundle published once and rotated when it is due, and a rotated prekey still
  understood by a sender holding the old one; a frame that `isValidBody` accepts, with the
  field lengths §5 claims, and the sender's own copy of what they wrote; a conversation
  both ways, and the same conversation falling back to a sealed `dm` for someone whose
  client cannot ratchet; a sealed history continuing as a ratcheted one; writing refused
  with a reason when there is no bundle and when the partner is not a person; a stranger
  replicating every frame, reading none and starting no session; a `from` that does not
  match the log refused after it has opened; a frame unreadable a second time after its
  plaintext is thrown away; a message addressed to both of a person's devices and answered
  from one of them; a first frame waiting as a request; a frame held until the `device`
  message that says whose it is arrives, and opening then; a restore producing a session
  reset; and a backup carrying conversations and their pictures but no ratchet state.*
- `groups`: an epoch distributed to every device; a member added and removed, with the
  removed member unable to read the next epoch and the room hash changed; two concurrent
  membership changes merging by the §6.2 rule; a sender key held by one member failing to
  forge another's frame; causal order stable under arrival order; a clock naming a frame we
  lack reported as a gap. *Built in `test/stage-c.test.js`, all but the room hash, which
  needs rooms. The epoch tests are pure: canonical state two members derive byte-identical,
  an epoch refused for every way it could be malformed, each authorization rule by name,
  the merge rule both ways round and with no base, a group whose last admin leaves getting
  one, and the frame-size limit that §17's two caps cannot both fit inside. Then the
  clocks: indices out and devices back, order beating a lower timestamp,
  delivery counted from the clocks alone, a gap counted exactly, a cycle ordered anyway.
  Then the group itself: created, distributed and three people talking, with the frame
  holding one key entry, a 72-character header, no group id and no plaintext anywhere in
  it; the conversation list holding groups and people together with unread counts of their
  own; a group with nothing said in it; a member added later reading what follows and
  nothing before; a removed member locked out of the next epoch and the group gone from
  their list; a non-admin refused; leaving; two concurrent changes merging into one group
  and not two; a rename; an epoch rolling itself once it is a week old; a member whose
  keys never arrived asking for them once and the frame opening after all. And what must
  not happen: a stranger replicating every frame, reading none, joining nothing and
  deriving nothing in `views`; a member sealing a frame that claims to be from another
  member and it being thrown away; a frame labelled with another group's id refused by both
  groups; a frame unreadable a second time, by this device or by a restart. Plus
  multi-device, a restart bringing chains back out of storage, a backup carrying membership
  and history and no chain, and every refusal by code. Three more came with the interface,
  because each is something it depends on: a group we have left staying a group rather than
  becoming a conversation with a hashed name for a partner; `canJoinGroup` answering for
  somebody who has published no bundle; and removing a device rolling every group, taking
  that device out of the membership and dropping the sessions with it (§12).*
- `strands`: a strand validated like a log and absent from `store.authors()`, from
  `clock()`, and from every name, count and feed `views` derives; a strand without a valid
  proof refused; strand ids never appearing in a global `hello`.
- `delivery`: delivered state derived from clocks alone; retention discarding plaintext and
  keys, after which the ciphertext does not open; a skipped key expiring.
- `backup`: history and attachments round-tripping; ratchet state deliberately absent; a
  restore producing a session reset rather than reusing keys. *Built, in
  `test/stage-b.test.js` beside the rest; `test/backup.test.js` holds the v1 files still
  reading and the counts the Backup card shows.*
- `spam`: a frame from outside the replication set never arriving; a first frame landing in
  requests with no images fetched; a contact code admitting exactly one; a blocked sender
  dropped before decryption.
- End to end (`test/e2e/`): two browsers exchanging a DM through a conversation room with
  no tracker in common for the global room; a three-browser group with one member offline
  receiving on return; an attachment that a fourth, non-member browser cannot fetch even
  knowing the hash. *What is built in release 2 is stage A's messaging scenario, now
  ratcheted: the app's own conversations go through `chat`, the third browser replicating
  the frame sees a body of nothing but `k` and `c`, and a backup taken and restored brings
  the conversation back.
  `test/browser/core.js` adds the one property only a real browser can show — a ratcheted
  conversation surviving both browsers closing: the sessions come back out of IndexedDB,
  the history is still there, and the next message continues the chain rather than starting
  a new one.* *Stage C adds the group half of that browser test — an epoch and a sender
  chain through `structuredClone` and back, the history with them, the chain carrying on
  rather than starting again, and a rename still rolling the epoch after both browsers
  reopened. **And the three-browser group of this bullet now exists**, in four steps of
  `test/e2e/app-scenario.js` through the real interface: a group of three made from the
  Messages section (two members in the app, the third running the same core code without
  it), the invitation arriving as an epoch over the pairwise sessions with no public message
  naming the group anywhere, the second member finding it in their own list — not as a
  request, because the inviter is someone they follow — reading it with the sender named and
  answering it, delivery appearing on the first member's own bubble out of the clocks alone,
  every replicated frame holding nothing but `k` and `c` and naming no group, a rename
  reaching the third member, and a removal that locks them out of the next epoch while
  leaving them everything they had already read. What the bullet still does not have is an
  offline member receiving on return and an attachment a non-member cannot fetch: both are
  about the conversation rooms of §7, which are not built.*

## 20. Known limits

- **No anonymity and no deniability** (§1 here). The sender of every frame is public in
  stage A and B; signatures make authorship transferable in all three.
- **Stage C trades relays for privacy.** Only members carry a frame, so a conversation
  where nobody is reachable makes no progress (§3.2 here).
- **History is local plaintext, and the backup is the only copy** (§9 here).
- **A restore resets sessions**, by design, and says so.
- **No epoch consistency guarantee.** Concurrent membership changes merge by a rule, not by
  agreement; two members can briefly disagree about who is in a group. MLS exists to fix
  this and needs a delivery service we do not have.
- **Metadata about volume** survives stage A and B; only stage C removes it.
- **A removed device or member keeps what it already had.** Nothing can change that.
- **Group size is capped at 64.** This is not a design for a public channel; a channel
  wants a different shape — a log and followers, which The Social already is.
- **No multi-device ratchet state sync**: each device is its own participant, so "seen on
  my phone" is not a thing any device can know about another.

*Release 2 adds four of its own:*

- ***No padding yet.** §5 and §17 describe four buckets; a `chat` frame as built is as long
  as its content, so its length still says roughly how much was written — the one piece of
  metadata stage A leaked that stage B was meant to take away. It is a change inside the
  payload, so it can land in any later release without touching the envelope.*
- ***The initial message's forward secrecy is bounded by the prekey ring.** Until a session
  has had one round trip, the only thing protecting its first frame is a prekey this device
  still holds; three rotations later it does not, and the frame is noise to everyone. So the
  bound is about ninety days, not perfect. One-time prekeys are the usual fix and need a
  server to hand them out one at a time.*
- ***Frames waiting for context are held in memory only.** A frame arriving before the
  `device` message that says whose log it is cannot have its additional data built, so it is
  held — at most 64 of them, retried whenever a `device` or `prekeys` message arrives. The
  scan marker moves past it all the same, so a reload in that window gives up on it for
  good. It is the same shape as stage A's deferred payloads, and the same answer: the window
  is one pass of one peer's logs, and the sender is told nothing, so a message lost this way
  looks to them like a message not yet read. Making `chatScan` wait on the oldest held frame
  would fix it and is the obvious next change.*
- ***A device paired after a conversation started sees none of it.** §12: history hand-over
  is not built, so the new device reads what the logs still hold and nothing that was
  ratcheted before it existed.*

*Stage C's groups add five:*

- ***A group is still on the public log**, because strands are not built. Every limit above
  about volume metadata applies to groups too, and "stage C trades relays for privacy" is
  not yet a trade anyone has made: a group frame gets the public log's free
  store-and-forward, and pays its price (§15).*
- ***No conversation rooms**, so a removed member loses keys and not rendezvous, and a
  group's frames are found through its members' author rooms like anything else in their
  logs. The §17 row for the room is unbuilt with it.*
- ***A chain distributed once can be missed, and only the asker can repair it.** A member
  whose prekey bundle had not reached a sender when that sender's keys went out holds no
  chain of theirs, and the sender has no way to learn it: distribution is once per epoch
  and a frame that never opened is indistinguishable from one never sent. The repair is
  `catchUp`, which asks once per member per epoch when the clocks show a gap — so it needs
  a gap to be visible, which needs some frame it **can** read to acknowledge one it cannot.
  Until then those frames are held in memory, with the same window as release 2's held
  frames, and a reload inside it gives up on them.*
- ***One of two renames at once is simply lost.** A rename rolls the epoch, so two renames
  at one number are a concurrent change like any other, and the merge settles it by taking
  whichever of the two names sorts first — a tie-break, so that both sides pick the same,
  and not a decision about which rename was meant. The group record says a merge produced
  the epoch, but not which part of it was merged, so the interface can say the membership
  was settled by rule and cannot say the name was.*
- ***An epoch that rolls on volume counts one device's frames.** `epochDue` sees this
  device's own chain, so a group of twelve people writing 200 frames each rolls when one of
  them has written 2000, not when the group has. It is an undercount in the safe direction
  for key material and the unsafe one for §17's promise.*

*And the interface adds two of its own:*

- ***A group cannot be started from a person's page.** The way into a group is the Messages
  section; the Message button on somebody's page still only opens a 1:1. Nothing about that
  is structural — it is one more entry point — but a person looking at Carol and wanting to
  put her in a group with Bob has to go somewhere else to do it.*
- ***The screen can only show the epoch this device holds.** Who is in a group is encrypted
  state, so a member somebody else added a moment ago is not in the list until the frame
  carrying that epoch arrives, and the screen has no way to say "there may be more". That
  is the honest consequence of §6.2 and not a bug, but it does mean two members can be
  looking at two different member lists and neither is wrong.*

## 21. Open decisions

- **§3's fork, taken early or late.** The recommendation is public log for stage A,
  strands for stage C. Going to strands immediately costs the free store-and-forward of
  stage A and delays DMs; staying in the public log for good makes private traffic a
  permanent public record of its own volume.

  ***Still open, and now the one thing blocking the rest of stage C.*** *Building the
  groups half showed three things it needs decided first, and none of them is an
  implementation detail:*

  - *`convoSecret`, which §7 derives `roomKey` from, is never defined. A **group** has one
    to hand — every member holds the epoch, so any canonical function of the group id and
    the epoch gives all of them the same secret and rotates it on every membership change,
    which is exactly what §7 wants. A **1:1 has no shared symmetric secret at all**: the
    ratchet's root keys are per pair of **devices** and they move, so two people on three
    devices each have nine of them and no two agree. Giving a 1:1 a room therefore means
    giving it a conversation key of its own, distributed over the pairwise sessions — which
    is to say making every 1:1 a two-member group. That may well be the right answer, and
    it is a decision about the shape of the system rather than a line of code.*
  - *Multiplexing, which §7's last bullet already left to stage C. Scope is supposed to
    come from the channel — a frame is readable only by a member because it travels under
    the room key — so two conversations with the same peer either need two channels (and
    `chat` is one negotiated id, fixed on both sides since release 1) or a conversation id
    inside the encrypted frame, which gives the scope back to a field. Either way the
    `chave`/`cwant`/`cmsgs` frames as built assume one conversation per channel.*
  - *What the trade is actually worth. §3.2's table says only members relay, and §20 says
    that is not yet a trade anyone has made. For a **group** it costs almost nothing: every
    other member is a relay. For a **1:1 it costs the thing this architecture is shortest
    of** — a stranger who carries your frame while both of you are offline. The groups half
    is the half where strands are nearly free, which suggests they could land for groups
    first and for 1:1 never, or only behind a setting; that is a third thing to decide, and
    §15's third column would then be true of a group and not of a conversation.*
- ~~**Whether non-members may relay encrypted chat blobs** (§8 here).~~ *Settled for
  stage A: they may, because a blob is ciphertext whose hash lives only in a sealed
  payload, so relaying one teaches a stranger nothing (§8). The spam question stays open
  — nothing yet stops a peer being asked to store blobs it will never read, beyond the
  100 MB cache of §9, which evicts them like any other.*
- **Who may add to a group** (§6.2 here): any member, as proposed, or admins only. The
  first spreads a group fast and makes one careless member enough to leak it. *Built as
  proposed — any member may add — and building it did not settle it. What building showed
  is that the choice is cheap to change: it is one line of `authorize`, every member checks
  it for itself against the epoch it holds, and a client that decided differently would
  simply refuse epochs its neighbours adopt, which is a worse failure than either rule. So
  it has to be decided once, for everyone, before groups ship.* ***And the interface now
  ships it***, *which moves the deadline: the members card tells every member they may add
  somebody, so a later change to admins-only would be a visible promise withdrawn and not
  only a line of `authorize`.*
- ~~**Private follows** (§6, "not built yet") are a *prerequisite* for stage A.~~ *Built
  as `Rooms#converse`, for conversations only: the other person's logs are wanted from
  every peer and their room is never joined. The general "private follow" setting of §6
  is still not built.*
- ~~**MAX_RECIPIENTS = 8** in `crypto.js` caps stage A's group DMs at 8.~~ *Settled by
  building: stage A is one-to-one only, and group chat waits for stage C rather than
  arriving without a ratchet.*
- ~~**Payload encoding**: CBOR would save perhaps 20% over JSON inside the ciphertext and
  adds the first dependency to `src/core`.~~ *Settled by building: the payload is JSON, as
  stage A's is, and `src/core` still has no dependencies. The 20% was the argument for CBOR
  and padding is the argument against caring: once a frame is padded to a bucket, a smaller
  payload buys nothing. The **header** is where bytes mattered, and that is binary (§5).*
- ***New in release 2: how deep the prekey ring should be*** *(§4.2, three keys). Each key
  kept is a sender whose stale bundle still works — someone who has been offline for a
  rotation period, which in a network with no server is normal rather than exceptional. Each
  key kept is also a first frame that stays re-derivable, so the ring's depth is exactly the
  trade between delivering an old sender's message and the forward secrecy of an initial
  one. Three is a guess at that trade and not a measurement.*
- ***And whether a restore should tell its own side.*** *A restored device has no sessions,
  so it emits no reset: the peer sees §13's notice and the person who restored sees none,
  although their conversations are about to re-handshake and their history ends where the
  backup did. Saying so where the backup was restored, rather than in each conversation,
  is probably the right place — but "probably" is why it is here.*
- **Typing indicators and read receipts** cost a frame each and leak timing. Proposed:
  receipts off by default, typing indicators only within a conversation already open on
  both sides — or not at all.
