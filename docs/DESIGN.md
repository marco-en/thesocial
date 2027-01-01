# The Social — Design

Status: draft · Last updated: 2026-12-26

A serverless social network that runs entirely in the browser. Peers connect over
WebRTC, store data in IndexedDB, and sign (and where needed, encrypt) everything
with WebCrypto.

The project was first called p2p-social. Protocol and storage identifiers keep that
prefix (`p2p-social/v1` namespace and room hashes, the sealed-box HKDF info, IndexedDB
database and Web Lock names, the `p2ps1.` invite-code prefix). Changing them would cut
existing peers off from the network and lose identities stored in browsers, so they stay
as they are until the next protocol version.

---

## 1. Goals and constraints

- **No backend we operate.** The app is a static site (served from a CDN, today Cloudflare); all logic runs client-side.
- **Peer-to-peer transport** over WebRTC data channels.
- **Local-first storage**: each browser keeps its own replica; data spreads by gossip.
- **Self-authenticating data**: every message is signed, so any peer can relay it but nobody can forge or alter it.
- **End-to-end encryption** for private content.

The one unavoidable compromise: WebRTC needs **signaling** (exchanging SDP offers/answers
and ICE candidates) before a connection exists. We use public infrastructure we do not
run (WebTorrent trackers) plus fully serverless fallbacks (§5).

Unavoidable except where a peer runs a [Freenet](https://freenet.org/) node: there the
introduction can happen in a Freenet contract, with no tracker and nothing of ours in
between ([FREENET.md](FREENET.md) §5, §6 Phase 2). That is how a Freenet build of the app
finds peers, and on the open web it happens **as well as** the trackers for anyone whose
browser can reach a node.

As well as, not instead of, and that word is the whole of
[FREENET.md](FREENET.md) §12. Discovery mechanisms compose: a peer opens every door it
can reach, and peers met through different doors are one swarm. For a while they did not
compose — the app picked one mechanism, so a reader on Freenet and a reader on the web
were two populations that never met — which is the worst defect this project has shipped
and is worth reading about before touching
[src/net/network.js](../src/net/network.js).

## 2. Architecture

```
┌──────────────────────────────────────────────┐
│ UI            feed · profiles · people · DMs │
├──────────────────────────────────────────────┤
│ Views         derived state (follows, likes, │
│               latest profile) from the logs  │
├──────────────────────────────────────────────┤
│ Store         signed append-only logs        │
│               (IndexedDB) + validation       │
├──────────────────────────────────────────────┤
│ Replication   gossip over data channels      │
├──────────────────────────────────────────────┤
│ Transport     WebRTC RTCDataChannel          │
├──────────────────────────────────────────────┤
│ Discovery     topics → peers                 │
│               trackers · invites · tabs      │
│               (Kademlia later, optional)     │
├──────────────────────────────────────────────┤
│ Crypto        WebCrypto: Ed25519, X25519,    │
│               AES-GCM, HKDF, PBKDF2          │
└──────────────────────────────────────────────┘
```

### 2.1 The modules

The interface is React + Material UI, built with Vite. The core and networking layers are
plain ES modules with no dependencies, loaded directly by Node and by the browser tests.

| Module | Purpose |
|--------|---------|
| [src/main.jsx](../src/main.jsx) | Entry point: language, the session, renders the UI |
| [src/session.js](../src/session.js) | Whose turn it is to run the profile: taking it over from another tab, standing down for one, taking it back (§9) |
| [src/profile-lock.js](../src/profile-lock.js) | The lock a turn is held with, and the handover between tabs (§9) |
| [src/bootstrap.js](../src/bootstrap.js) | Support checks, storage, identity, networking — and taking it all apart again |
| [src/new-build.js](../src/new-build.js) | When a new build may take over a running page: taken at once unless somebody has already touched it, capped per tab |
| [src/freenet-update.js](../src/freenet-update.js) | The Freenet build's update path, where there is no service worker: the page watches its own contract and reloads when a new version is being served ([FREENET.md](FREENET.md) §7.3) |
| [scripts/freenet-release.js](../scripts/freenet-release.js) | Publishing that build: what a release refuses, waits for and records, since it cannot run in CI ([FREENET.md](FREENET.md) §6 Phase 4, [DEPLOY.md](DEPLOY.md)) |
| [src/ui/](../src/ui/) | The interface: React + Material UI (§2.2) |
| [src/core/encoding.js](../src/core/encoding.js) | base64url, UTF-8, canonical JSON, random ids, bounded decompression |
| [src/core/support.js](../src/core/support.js) | Whether this runtime will let the app keep anything: opening a database to find out, because every browser has an `indexedDB` and some refuse to open one (§9) |
| [src/core/crypto.js](../src/core/crypto.js) | Ed25519 sign/verify, X25519 sealed boxes (hidden recipients), password and shared-secret encryption, key export/import, the ratchet's primitives (X25519 agreement, HKDF, HMAC, AES-GCM) |
| [src/core/feed.js](../src/core/feed.js) | Message format, per-type body schemas, `createMessage`, `verifyMessage` |
| [src/core/refs.js](../src/core/refs.js) | What a message points at: a reply's parent and root, a quoted post, a rewisp target |
| [src/core/seed.js](../src/core/seed.js) | Links that carry a post: encoding a signed post into a URL, proving it is the one the link names, and the side store it lives in (§4.4) |
| [src/core/identity.js](../src/core/identity.js) | Keypairs, load-or-create from a backend; on a linked device, the root id it belongs to |
| [src/core/devices.js](../src/core/devices.js) | Which logs belong to which person: `device` links in root logs, removal, `rootOf`, `logsOf` (§3.2) |
| [src/core/backup.js](../src/core/backup.js) | Identity backup: encrypted `.wisp` file with keys, own logs (devices included), own images, and conversations with their pictures; open, check, restore (§3.1) |
| [src/core/store.js](../src/core/store.js) | Append-only logs with serialized writes; `publish`, `ingest`, `clock`, `entries`, `purge`, `setRefuse` |
| [src/core/views.js](../src/core/views.js) | Derived state per person (all their devices): profiles, follows, followers, likes, rewisps, threads, feeds, and the events a notification is made of |
| [src/core/blocks.js](../src/core/blocks.js) | Mute (local, private) and block (a public `block` message, purge and refusal), and counts over the people you follow (§7.3) |
| [src/core/notices.js](../src/core/notices.js) | The notifications screen's rows: grouping, order, caps, the two sections, and the read mark — a reader over `views.noticeEvents()`, publishing and storing nothing ([NOTIFICATIONS.md](NOTIFICATIONS.md) §4) |
| [src/core/push.js](../src/core/push.js) | Web Push on the wire: RFC 8291 `aes128gcm` to a subscription's keys, the RFC 8292 VAPID token, the fixed-size padding — a function over bytes, no state and no `fetch` ([NOTIFICATIONS.md](NOTIFICATIONS.md) §5.2) |
| [src/core/wake.js](../src/core/wake.js) | Who may ring whose phone, as pure rules: what a wake key is, eight per person, the freshness window, the rate limit, and what one of our own messages should wake somebody for (NOTIFICATIONS.md §5.3, §5.4) |
| [src/core/push-outbox.js](../src/core/push-outbox.js) | The sender: the keys others handed this device, and the small bounded queue of pushes it owes, over an injected clock and `fetch` (NOTIFICATIONS.md §5.4, §5.6) |
| [src/sw-notify.js](../src/sw-notify.js) | What a push becomes on a lock screen; inlined into the built worker, a module here so the part that can be wrong is tested (NOTIFICATIONS.md §5.5) |
| [src/core/images.js](../src/core/images.js) | Which blobs the logs refer to: the index from hash to what the signed posts say about it (§4.1) |
| [src/core/videos.js](../src/core/videos.js) | Which blobs a video is made of: reading a manifest against the post that names it, which of them are its opening, how much of it is here, and joining the fragments back into a file (§4.5, §7.4) |
| [src/core/blobs.js](../src/core/blobs.js) | Content-addressed blob store: id is the SHA-256 of the bytes, checked on every put; two size ceilings over four eviction classes (§9) |
| [src/core/chat.js](../src/core/chat.js) | What a direct message carries: the sealed payload, padding, who it counts as being from, encrypted attachments |
| [src/core/chats.js](../src/core/chats.js) | Conversations: opening each `dm` and `chat` frame once and keeping what opens, history, unread and request state, which envelope to send in |
| [src/core/epochs.js](../src/core/epochs.js) | A group's membership as its members keep it: epochs, who may add, remove and promote, and merging two changes made at once |
| [src/core/groups.js](../src/core/groups.js) | Groups: making and changing one, distributing a sender chain per epoch over the pairwise sessions, sealing and opening a group frame |
| [src/core/causal.js](../src/core/causal.js) | Order, delivery and gaps in a group, out of the vector clock every frame carries |
| [src/core/ratchet.js](../src/core/ratchet.js) | X3DH and the Double Ratchet: the handshake, root and chain keys, encrypted headers, lookup tags, skipped keys |
| [src/core/sessions.js](../src/core/sessions.js) | This device's messaging keys and prekey bundle, the sessions it holds, which devices a message is addressed to, sealing and opening a frame |
| [src/core/emitter.js](../src/core/emitter.js) | Minimal event emitter, shared by the services |
| [src/core/idb-backend.js](../src/core/idb-backend.js) | IndexedDB persistence (browser) |
| [src/core/memory-backend.js](../src/core/memory-backend.js) | In-memory persistence (tests) |
| [src/core/freenet-container.js](../src/core/freenet-container.js) | Whether a Freenet node is serving this page, read from the path it serves it at; tiny and dependency-free, so every build can ask ([FREENET.md](FREENET.md) §6) |
| [src/core/freenet-kv.js](../src/core/freenet-kv.js) | The store delegate's client: deriving its key, the request framing, batches, one reconnect ([FREENET.md](FREENET.md) §6) |
| [src/core/freenet-backend.js](../src/core/freenet-backend.js) | Freenet persistence: the same backend interface over a delegate's secret store, segmented and write-coalesced ([FREENET.md](FREENET.md) §6, §9) |
| [src/core/web-storage.js](../src/core/web-storage.js) | `localStorage` and `sessionStorage` where reading the *property* throws: the only correct way to reach either ([FREENET.md](FREENET.md) §10) |
| [src/net/peer.js](../src/net/peer.js) | One WebRTC connection: negotiated data channels (messages, blobs, chat), non-trickle ICE, send queue with backpressure |
| [src/net/swarm.js](../src/net/swarm.js) | Gossip: `hello`/`want`/`msgs` frames, catch-up, live forwarding, gap repair, duplicate-connection resolution (§7) |
| [src/net/clock.js](../src/net/clock.js) | Clocks on the wire: chunking a `{ log: latestSeq }` map into frames, and parsing an untrusted one |
| [src/net/blob-exchange.js](../src/net/blob-exchange.js) | Image transfer: blobs are pulled one at a time on their own channel, checked against the size the signed post declared and the hash at the end (§7.2) |
| [src/net/media.js](../src/net/media.js) | Image and video policy: which blobs to fetch, when, and which to keep — the opening of somebody else's video, all of your own, and a prefetch setting of its own for video (§7.2, §7.4) |
| [src/net/strand-frames.js](../src/net/strand-frames.js) | The frames that would replicate strands inside a conversation ([MESSAGING.md](MESSAGING.md) §7) |
| [src/net/tracker-signaling.js](../src/net/tracker-signaling.js) | Discovery through WebTorrent trackers (§5) |
| [src/net/tracker-book.js](../src/net/tracker-book.js) | The tracker list each client keeps and saves: built-in, site `trackers.json`, a reserve learned from peers (§5.1) |
| [src/net/local-signaling.js](../src/net/local-signaling.js) | Discovery between tabs of one browser (BroadcastChannel) |
| [src/net/freenet-signaling.js](../src/net/freenet-signaling.js) | Discovery through Freenet contracts: the tracker's job, done by the network ([FREENET.md](FREENET.md) §6 Phase 2) |
| [src/net/freenet-room.js](../src/net/freenet-room.js) | Which contract a topic's room is, and the epoch that makes it expire ([FREENET.md](FREENET.md) §11) |
| [src/net/freenet-node.js](../src/net/freenet-node.js) | Whether there is a Freenet node on this machine to talk to, asked until there is ([FREENET.md](FREENET.md) §12.4) |
| [src/net/freenet-envelope.js](../src/net/freenet-envelope.js) | What a peer puts in a room: the signed bytes and the CBOR the contract reads |
| [src/net/manual-signaling.js](../src/net/manual-signaling.js) | Invite codes: compressed session descriptions to copy/paste |
| [src/net/turn.js](../src/net/turn.js) | A relay (TURN) the person supplies: extra ICE servers, or relay-only (§5) |
| [src/net/network.js](../src/net/network.js) | Wires discovery to the swarm; runs every mechanism available at once ([FREENET.md](FREENET.md) §12); connection limit; global, per-author and pairing rooms, eviction; invite flow |
| [src/net/pairing.js](../src/net/pairing.js) | Linking a new device: one-time codes, the encrypted pairing exchange, removal (§3.2) |
| [src/net/rooms.js](../src/net/rooms.js) | Which author rooms to be in: own, viewed, followed, referenced by a post we hold, recently viewed; budget and grace period (§6) |

### 2.2 The interface

| Path | Purpose |
|------|---------|
| [src/ui/Root.jsx](../src/ui/Root.jsx), [src/ui/theme.js](../src/ui/theme.js), [src/ui/styles.js](../src/ui/styles.js) | Material UI theme (light/dark as CSS variables, follows the system or the toggle) and the style cache per writing direction (right-to-left mirroring) |
| [src/ui/i18n/](../src/ui/i18n/) | The interface's language: which one to show and remembering it, the message catalogues (one lazy chunk per language), plurals and placeholders, dates and sizes, error codes from `core`/`net` (§10) |
| [src/ui/App.jsx](../src/ui/App.jsx) | Providers and hash routes: `#/home`, `#/everyone`, `#/people`, `#/messages`, `#/messages/<id>` (one conversation, with a person or a group), `#/notifications`, `#/network`, `#/me`, `#/u/<id>`, `#/p/<author>/<id>` (a post and its thread) |
| [src/ui/layout/](../src/ui/layout/) | App bar (with the notifications bell and its count), side navigation (wide screens), bottom navigation (phones); `NAV_ITEMS` lists the sections, `bottom: false` keeping one of them out of the phone's bar |
| [src/ui/state/](../src/ui/state/) | Hooks over the services: `useServices`, `useViews` (derived data), `useNetworkState`, `usePublish`, `useToast`, `useWantAuthor` (ask for a log a placeholder is waiting for), `useEntry`/`useName`/`useSeedFromLink` (a post that came in a link), `useChats`/`useConversation` (conversations) and `useAttachmentUrl` (fetch and decrypt a DM's picture), `useNotices` (the rows, the bell's count and the read mark), `useEmitterVersion` (any core emitter → re-render), `usePersistentState` |
| [src/ui/lib/](../src/ui/lib/) | Client-side image resizing (worker included), sizes and formats, sharing a link to a post, formatting helpers (`splitText`: the URLs and the mentions in a post's or a message's text, [NOTIFICATIONS.md](NOTIFICATIONS.md) §3.3) — and writing a video (§4.6): `video-record.js` the camera, `video-import.js` the encoder (the one dependency, behind a dynamic import), `mp4.js` the fragment boundaries, `video-sizes.js` the rules, `video-poster.js` the still and the decode check, `videos.js` the manifest and the signed body |
| [src/ui/components/](../src/ui/components/) | Shared pieces: post card and its reply/rewisp/like/share buttons, feed and post lists, quote cards and placeholders, composer (posts, replies and quotes, in a card or a dialog), sharing a link to a post, profile form, devices and linking, backup and restore, avatars, follow and message buttons, text with its links and the people it names (`RichText`, shared by post cards and message bubbles), message bubbles and the conversation box, groups (making one, who is in it, adding, renaming, leaving), mute and block, notification rows, status dots, copy/code boxes |
| [src/ui/pages/](../src/ui/pages/) | One component per section; the network section is split into cards — including `FreenetCard.jsx`, which appears only where a Freenet node is serving the app and says what is different and what is missing there ([FREENET.md](FREENET.md) §6 Phase 3) |

Conventions:

- **To add a section**: write a page in `src/ui/pages/`, add a `<Route>` in `App.jsx` and an
  entry in `NAV_ITEMS`. Components read data through the hooks in `src/ui/state/`, never
  from the services' internals, and write through `usePublish()`. Restyle from `theme.js`.
- **No text belongs in a component**: every string is a key in
  [src/ui/i18n/messages/en.js](../src/ui/i18n/messages/en.js), read with `t('key')` (or
  `rich()` when part of it is bold), and dates, counts and sizes go through `fmt` from
  `useI18n()`. To add a language, add it to `src/ui/i18n/languages.js` and copy `en.js`;
  `test/i18n.test.js` then checks that it answers every key, with every plural form that
  language needs. Physical `sx` props (`ml`, `pl`) are fine: the right-to-left style cache
  flips them.
- **The browser tests find elements by plain class names** that components set for them
  (`.composer`, `.post`, `.like`, `.status-list`…); keep those when changing markup.

## 3. Identity

- An identity is a keypair; there are no accounts.
  - **Ed25519 signing key**: the public key *is* the user ID (32 bytes, base64url, 43 chars).
  - **X25519 encryption key**: for DMs; its public half is published in the signed profile, binding it to the identity.
- Keys are stored as `CryptoKey` objects in IndexedDB.
- **Backup**: a password-encrypted file containing the keys **and the user's own log**, so restoring never reuses sequence numbers (which would fork the log); see §3.1.
- **Several devices**: each has a key and a log of its own, linked from the identity's root log; see §3.2.
- Display names are not unique; the UI always shows a short ID next to the name.
- **A visit is not a person.** Opening the site creates a keypair, and writes nothing: the
  one message a device used to publish by itself — its prekey bundle (`docs/MESSAGING.md`
  §4.2) — now waits for the first thing the person writes, which for most is their profile.
  Published at first run it made a log of every page load, and open replication (§7) hands
  every log to everyone, so a crawler, or anyone who looked once and left, reached the whole
  network as a nameless person. Nothing stops the logs already out there, so holding a log
  is not what puts somebody in a listing. `knownAuthors()`
  ([views.js](../src/core/views.js)) — read by the people list and the group picker — asks
  instead for **a profile, a post, or a follow of your own**. A page load has none of the
  three. Nor has a seed (`docs/SEED.md`), whose log holds follows and nothing else: it is
  infrastructure, and since an archive seed follows whatever the people list hands it, "a
  log somebody follows" would put every page load straight back on the page. Your own
  follows do count: a follow by id arrives before the log does, and what you chose to follow
  you have to be able to see and undo. Nobody is hidden by this — `#/u/<id>` renders for any
  id and a post still carries its author; what is withheld is a place in a list.

### 3.1 Backup and restore

Implemented in `src/core/backup.js`; the UI is the Backup card of the profile
section, and "Restore from a backup" on the welcome form.

**What a backup holds**: the keys, the whole own log (seq 1 to the latest) and the
logs of the devices it lists (§3.2), and every image version (display and zoom) those
logs reference that this browser holds. Only the main device makes backups.
Images the browser no longer has are left out and counted, so the person is told.
Other people's logs are not included: peers hold them.
Since messages became forward secret (§8), a backup also holds **the conversations this
device has opened** and their attachments, because a ratcheted message cannot be read from
the logs a second time: its plaintext here is the only copy. What a backup must never hold
is live ratchet state — restoring a snapshot of a ratchet would reuse keys the live device
has already spent — so a restore brings back history, and every session starts again,
which the conversation reports (MESSAGING.md §13).

**File format** (`.wisp`, binary, lengths big-endian):

```
"WISPBAK1"                            8 bytes
u32 length + header JSON              { kdf: "PBKDF2-SHA256", iterations, salt, iv }
AES-256-GCM ciphertext of the payload
payload = u32 length + manifest JSON, then each blob's bytes in manifest order
manifest = { v: 2, createdAt, id,
             keys: { signing: { d, x }, encryption: { d, x } },   // JWK fields, base64url
             messages: [msg, …], blobs: [{ hash, bytes }, …],
             chats: { messages, state }? }                        // opened conversations (v2)
```

Images stay binary rather than base64 inside the JSON, which would make the file a
third larger. The password key is PBKDF2-SHA256 with 600k iterations (§8); the
password must be at least 8 characters. GCM authenticates everything, so a wrong
password and a damaged file are one error ("Wrong password, or the file is damaged").
Files over 512 MB are refused before reading.

**Opening a backup** decrypts and checks it without changing anything: version,
every message authored by the backup's id, blob lengths adding up, and each private
key matching its public key (a sign/verify and an X25519 agreement probe, since
WebCrypto doesn't promise that check on import). The person then sees whose
identity it is, its date, and its number of posts and images before confirming.

**Restoring** runs in this order, so a failure never leaves keys without their log:

1. Ingest the messages like any received from a peer (full validation). If this
   browser holds a different version of that log (a fork), refuse and change nothing.
2. Store the images, pinned (never evicted) until the reload, after which they count
   as the person's own.
3. Save the keys as this browser profile's identity, then reload the page.

Restoring replaces the identity in this browser profile. If that identity has
published anything, the dialog says so and suggests backing it up first. Restoring
the identity the browser already has just adds whatever is missing.

**After restoring**, peers send the rest of the own log as usual: a `hello` lists our
seq for our own id, and they answer with what follows. The `meta` key `lastBackup`
(`{ at, seq, authored }`) records the latest backup made or restored here; the profile
section shows it, and says it is out of date once the person has written more than
`authored` messages. It counts what the person wrote rather than every message, because a
device also publishes messages of its own — a prekey bundle (§8) — and a backup that is
out of date only because the device rotated a key is not out of date.

**Stale backups.** A backup older than the log is safe to restore only once the
missing messages have arrived from peers: posting first would reuse a seq the old
device already used and fork the log. The restore dialog asks the person to stop
using the old device and to wait for later posts to show up before posting. Nothing
enforces it: the app can't know whether a newer version of the log exists.

### 3.2 Multiple devices

Implemented in `src/core/devices.js` (which logs belong to whom), `src/core/views.js`
(grouping by person) and `src/net/pairing.js` (linking); the UI is the Devices card
of the profile section, and "Link to an existing account" on the welcome form.

This works inside a Freenet container as well, which was not expected: a delegate's
secrets do not sync between devices, so [FREENET.md](FREENET.md) listed device linking
as absent there. It is not, because linking never moves a secret — it makes a new
device key and copies the logs over a connection the two devices make themselves, and
there that connection comes from a contract like any other. Measured at about four
seconds, by `test/e2e/freenet-rendezvous.js`.

**Why copying the key is not enough.** A log has a single writer (§4). Two devices
holding the same signing key will, sooner or later, each write the next `seq` while
they cannot see each other. Peers then hold two different messages with the same
`seq`: the store reports a `conflict` and keeps whichever arrived first, and every
later message from the other branch is rejected too. The log is forked for good.
Copying the key is therefore only safe for **moving** to a new device (the old one
stops writing), which is what backup/restore does.

**Design: one log per device, grouped under the identity.**

- **Root key.** The Ed25519 key the account was created with stays the user ID. Its
  log (the **root log**) is written only by the device that holds it, the **main
  device**: the one the account was created on, or the one a backup was restored on.
- **Device keys.** Every other device generates its own Ed25519 key and writes its own
  log. No two devices ever write the same log, so nothing can fork. Locally the
  identity is `{ id: root, author: device key, isRoot }`; on the main device
  `author === id`.
- **Linking.** The root log lists the devices that belong to the identity:

  | Type     | Body |
  |----------|------|
  | `device` | `{ key, name, active: true, proof }` links a device; `{ key, name, active: false, upTo }` removes it |

  `proof` is the device key's Ed25519 signature over the canonical JSON
  `{ "t": "wisp/device", "root": <root id> }`. It is checked when the message is
  stored, like the message signature: a root log can only list a key that agreed to
  be its device, so nobody can claim someone else's device (and with it their posts).
  A log can't list itself.
- **Which device messages count.** Only those in a root log: a log that is itself a
  linked device doesn't link others, and two logs listing each other are both left
  alone. A key linked by two different root logs belongs to neither.
- **What counts.** `profile` counts only in the root log. Posts, follows and likes count
  in the root log and in the logs of linked devices. Messages of a key never linked with
  a proof are those of a person of their own (with no profile).
- **Views.** A message from a device log is attributed to the root that links it.
  Profiles, feeds, follower counts and likes are grouped by root ID, so readers see one
  person; following a device key follows its person; `#/u/<device key>` redirects to the
  person. Follows and likes are "latest wins" across all of the identity's logs, by `ts`:
  logs are merged by time, a log's time never going backwards (one log keeps its `seq`
  order whatever its clock says), the root log first on ties. Trusting `ts` is
  acceptable here because every one of those logs belongs to the same person.
- **Replication.** The per-author room (§6) stays keyed by the root ID; a device joins its
  person's room as its own. The logs a peer wants (`setWanted`, §6) include every device
  log of the people it wants, so `hello` and `want` carry them; the gossip protocol is
  unchanged. `hello.author` is the log the sender writes (the device key on a linked
  device), so a person's devices replicate with each other like any two peers. Media
  keeps (§7.2) the images of every log of the person and of the people they follow.
- **Removal.** For a lost or retired device the main device publishes
  `device: { key, name, active: false, upTo }`, `upTo` being the last `seq` of that log it
  holds. Messages up to `upTo` stay valid; later ones from that key are ignored. Whatever
  a thief posts before the removal reaches the main device spreads, as with a stolen
  single-device key. A removed device sees it in its Devices card, and the app refuses to
  post from it.
- **Encryption key.** The X25519 key is **shared** by all devices: decrypting writes
  nothing, so it cannot fork anything. DMs (§8) then need no per-device handling, and
  the key published in the profile stays valid. When DMs are built, the check
  `from === author` becomes "`from` is the identity that `author` belongs to", since a
  DM sent from a device log has the device key as `author`.

**Pairing a new device.**

1. On the new device (welcome form), "Link to an existing account" asks for a device
   name (prefilled from the user agent, e.g. "Firefox on Android"), creates the device
   key, and shows a one-time code: 20 characters of Crockford base32 (100 bits), shown
   as `XXXXX-XXXXX-XXXXX-XXXXX`, valid for 10 minutes. Typing it accepts any case,
   spaces and dashes, `O` for 0 and `I`/`L` for 1.
2. On the main device, Profile → Devices → "Add a device" takes the code. Both join the
   pairing room `pair:<first 22 chars of base64url SHA-256("wisp/pair/room/" + code)>`
   on the trackers and among tabs. Pairing rooms are kept apart from the others: two
   devices already connected through the global room still get a connection of their
   own there, and it is never handed to the swarm.
3. Every frame is encrypted with AES-256-GCM under a key derived from the code (HKDF-SHA256,
   salt `wisp/pair/v1`, info `frames`); a frame also carries its sender's role and a
   per-direction counter, so it can't be reflected or replayed. A tracker or anyone else
   in the room can neither read nor forge one, so the connection itself needs no
   authentication: someone without the code fails at the first frame, and the devices
   keep waiting for the right peer.
4. The exchange:

   ```
   main → new   offer  { root, name }               whose device the new one becomes
   new  → main  join   { key, name, proof }         device key and its signed agreement
   main → new   keys   { encryption: { d, x } }     after publishing the device message
   main → new   logs   { msgs }                     the person's logs, ~64 KB batches
   main → new   done   { count }
   new  → main  saved
   ```

   The new device ingests the logs (full validation), checks that they link its key and
   that the X25519 key matches the profile's `enc`, saves `{ signing, encryption, root }`
   as its identity, and reloads as a device of the identity. Other people's logs and the
   images arrive afterwards by gossip.

**When there is no room to meet in.** Steps 1 and 2 need both devices in one pairing
room, which means one mechanism that reaches both. A page inside a Freenet container has
only contracts and a page on the public site has only trackers, and no node will give a
public origin a contract ([FREENET.md](FREENET.md) §12.5) — so those two can never share
a room, in either direction. For them the room is replaced, and nothing else is: the new
device shows a **link code** carrying the pairing code and a WebRTC offer, the main
device answers with a **reply code**, and the person carries both. From step 3 on the
exchange is identical, under the same frame key derived from the same pairing code.

Both routes run at once on one pairing code, so the main device is never asked which
situation it is in — the code it is given says. Whichever route answers first links the
device and the other is dropped. The long code is as secret as the short one and for the
same reason: whoever holds either can answer as the main device, which is why it is not
an invite code (§6) and is not for sending through a chat.

A Freenet container can do this because its sandbox withholds sockets, not WebRTC: data
channels and server-reflexive candidates both work there (FREENET.md §2.1). Proven with
no room in common and in both directions, twice: `test/pairing.test.js` for the protocol,
and `test/e2e/freenet-link.js` against a real node inside the real sandbox.

**Main device duties.** Keeping the root key on one device plus the password backup
keeps the root log single-writer. The cost: adding and removing devices, profile edits
and backups are done from the main device; a linked device shows the profile read-only.
A backup (§3.1) holds the root log and the logs of the devices it lists, so a restore
brings back what was posted from every device. If the main device is lost, restoring the
backup on any device, a linked one included, makes that device the main device. Copying
the root key to every device would remove that limitation but bring the fork risk back
for the root log; not planned.

**Rollout.** Shipped in one release rather than two (§4): every client is the same
static site, so a tab updates on its next load. Until then, an open tab running the
previous version rejects the `device` message, and so stops following that person's
root log at that point (the rest looks like a gap), until it is reloaded. Existing
accounts need no migration: today's key is the root key and its log the root log.

## 4. Data model: one signed append-only log per user

Modelled on Secure Scuttlebutt.

```
{ author, seq, prev, ts, type, body, sig }
```

| Field   | Meaning |
|---------|---------|
| author  | Ed25519 public key |
| seq     | 1, 2, 3 … contiguous |
| prev    | id of the previous message (`null` when seq = 1) |
| ts      | author-claimed time; used for sorting only, never trusted. Feeds sort by `min(ts, receivedAt)`, where `receivedAt` is the local time this device first stored the message, so a future-dated post can't stay on top |
| type    | message type (below) |
| body    | type-specific content |
| sig     | Ed25519 signature over the canonical JSON of all other fields |

- **Message id** = SHA-256 of the canonical JSON of the full signed message.
- **Canonical JSON**: sorted keys, no whitespace, so every peer hashes and verifies identical bytes.
- The `seq` + `prev` chain makes sync trivial ("I have Alice up to 42"), makes tampering and gaps detectable, and needs no conflict resolution (single writer per log).

### Message types (v1)

| Type      | Body |
|-----------|------|
| `profile` | `{ name, bio?, enc }` — `enc` is the X25519 public key |
| `post`    | `{ text?, images?, video?, sensitive?, reply?, quote?, mentions? }`: text, 1–4 images (§4.1) or one video (§4.5, accepted, shown, stored by its own rules and played, written nowhere yet), or text with either; `reply` makes it a reply, `quote` a quote rewisp (§4.3); `mentions` names up to 8 people as spans of the text, written by the composer's `@` completion and read back as links to those people ([NOTIFICATIONS.md](NOTIFICATIONS.md) §3.1); a conversation's payload carries the same field under the same rule (§3.5) |
| `follow`  | `{ target, following: bool }` |
| `like`    | `{ target, value: bool }` |
| `rewisp`  | `{ target, value: bool }` — passing someone's post on unchanged (§4.3); the interface calls this a **repost** |
| `dm`      | encrypted envelope (§7) |
| `chat`    | `{ k: [ { t, h, w } … ], c }`: a ratcheted frame (docs/MESSAGING.md §5) |
| `prekeys` | `{ ik, spk, spkSig, exp }`: a device's messaging keys (docs/MESSAGING.md §4.2) |
| `device`  | `{ key, name, active, proof \| upTo }`: a device of this identity (§3.2) |
| `block`   | `{ target, value: bool }` — refusing to carry or show someone (§7.3; designed, written nowhere yet) |

State changes are new messages, never edits; the latest one wins.

**Names on the wire do not follow the product's name.** The project was called Wisp, a
post was "a wisp" and passing one on was "to rewisp"; it is now The Social, and the
interface says *post* and *repost*. The wire kept the old words, deliberately: the type
`rewisp`, the signed claims `wisp/device` and `wisp/prekey` (below), the pairing strings
`wisp/pair/room/…` and `wisp/pair/v1`, and the backup magic `WISPBAK1` are **frozen**.
Each is inside a hash, a signature or a file somebody already holds, and the validation
rule below is what makes renaming one unrecoverable rather than merely awkward — a
renamed type is rejected, and the `seq`/`prev` chain then turns every later message of
that log into a gap, silently and permanently, for every client that has not updated. The
reasoning, and the full list, is in [RENAME.md](RENAME.md) §4. Do not tidy these.

`chat` and `prekeys` landed by the two-release rule below, for messaging stage B
(docs/MESSAGING.md §18): release 1 accepted, stored and replicated both and wrote
neither, and release 2 writes both — a device publishes its bundle, and a private message
is a `chat` frame when the other side can read one (§8).

### Validation (every incoming message)

Exact field set, types and lengths per type; size ≤ 16 KB; valid signature;
`seq` = last + 1 and `prev` = last id. Anything else is dropped.

Because the field set is exact, a client that doesn't know a new field rejects
the message, and every later message of that log then looks like a gap to it. An
unknown *type* is rejected in the same way, for the same cost. New fields and new
types therefore ship in two releases: first every client accepts them, then
clients start writing them. Image posts follow this rule: release 1 accepts and
shows them, release 2 adds the composer. Replies and rewisps (§4.3) follow it too.

### 4.1 Images in posts

Image bytes never enter the log. A post carries up to 4 references; the bytes
travel separately as content-addressed blobs (§7.2), so any peer can serve them
and nobody can swap them.

```
post: {
  text?:      string ≤ 4000 chars     // optional when images is present
  sensitive?: true                    // only with images; absent when false
  images?: [ {                         // 1–4, display order; no duplicate hashes
    hash, type, width, height, bytes   // display version: ≤ 1280 px, ≤ 350 KB
    thumb:  base64url, 16–1000 chars   // tiny blurred placeholder, shown at once
    zoom?:  { hash, type, width, height, bytes }  // ≤ 2560 px, ≤ 1 MB, for large sources
    alt?:   string ≤ 420 chars
  } ]
}
```

- `hash` is the base64url SHA-256 of the blob; `type` is `image/webp` or `image/jpeg`; sides are 1–8192 px.
- `mentions`, when present, is `[{ at, len, id }]`: 1–8 spans of `text` in UTF-16 code
  units, each naming an author id, ascending and non-overlapping, each starting at an `@`.
  It is never parsed out of the text, and a client that does not know the field shows the
  author's `@Name` as the plain text it already is ([NOTIFICATIONS.md](NOTIFICATIONS.md) §3).
- `sensitive` may only be `true`, so a post has one signed form. Clients blur its images and fetch nothing until someone taps Show.
- Width and height let the feed reserve the image's space before any byte arrives.
- A maximal post (4 images with zoom versions, 1000-char thumbnails, 420-char alt text, 4000 chars of text) fits in 16 KB.
- Feed layout: 1 image keeps its shape, clamped between 3:4 and 2:1; 2–4 share a 16:9 box (side by side; one tall plus two stacked; 2 × 2), centre-cropped. A full-screen viewer (yet-another-react-lightbox) shows them uncropped, with pinch, wheel and keyboard zoom; zooming in fetches the zoom version.

### 4.2 Posting images (composer)

Images come from the attach button, a paste or a drop. Each is prepared on the
device, in a Web Worker (on the page where workers can't draw), before it can be
posted; the original file never leaves the device.

- **Refused** with a reason: non-images, files over 40 MB, images over 50 megapixels, formats the browser can't decode.
- **Decode** with the EXIF orientation applied, then **re-encode** through a canvas: this drops all metadata (GPS position, camera serial, capture time).
- **Display version**: long side 1280 px; aim 200 KB, never over 350 KB. Tries quality 0.82, 0.72, 0.62, then 80 % of the size at 0.72 and 0.62; keeps the first under the aim, else the smallest under the cap, else refuses the image.
- **Zoom version**: only when the source's long side exceeds 1600 px; long side 2560 px, aim 700 KB, never over 1 MB, same steps. Dropped if it ends up no larger than the display version.
- **Very tall or wide** images (over 3:1) cap the short side instead (960 / 1920 px), so comics and long screenshots stay readable.
- **Format**: WebP; JPEG on a white background where the browser can't encode WebP. A PNG (screenshots, drawings) is first tried as lossless WebP and kept when it fits the 200 KB aim.
- **Placeholder**: 32 px on the long side (16 px if needed), at most 1000 base64url chars.
- **Animated GIFs** are posted as their first frame; the composer says so.
- Up to 4 images, reorderable; the same image twice is refused. Each can get a description (alt text, ≤ 420 chars). A Sensitive toggle appears once an image is attached.
- The composer shows how much your own images take ("Your images: 12.4 MB · this one adds 0.6 MB"), so posting stays a choice. Own images are never evicted from the cache (§9).
- Before publishing: if the signed post would exceed 16 KB (long text plus long descriptions), it is refused with a message; otherwise the blobs are stored first, then the post is published, so peers that see it can fetch the images at once.
- Text, the Sensitive choice and the prepared images survive moving between sections, not a reload. The same form writes replies and quote rewisps (§4.3), in a dialog or under a thread, each with a draft of its own.

### 4.3 Replies, rewisps and quotes

*Shipped in two releases like images (§4). **Both are built**: release 1 made every
client accept, store, replicate and show replies, rewisps and quotes; release 2 added the
buttons that write them. Parameters are marked* as built *where they differ from or refine
the plan.*

A **reply** is a post with a parent. A **rewisp** passes someone's post on to your
followers unchanged (a retweet). A **quote rewisp** is a post of your own that carries
someone else's post with it.

| What | Message | Body |
|------|---------|------|
| Reply | `post` with `reply` | `{ text?, images?, sensitive?, reply: { parent, root } }` |
| Rewisp | `rewisp` | `{ target, value: boolean }` |
| Quote rewisp | `post` with `quote` | `{ text?, images?, sensitive?, quote }` |

`parent`, `root`, `target` and `quote` are **refs**: `{ id, author }`, a message id (§4)
plus the log it lives in.

**Why a ref names the author.** A message id is a hash, and nothing in this system
resolves one: rooms are keyed by author (§6), gossip asks for logs by author (§7), and a
log only validates in order. The `author` field is what makes the other end *findable* —
it names the room to join and the log to want — so replies and rewisps need no new lookup
mechanism, no DHT and no index to be served by anyone. It costs 55 bytes per ref.
`like` keeps its bare message id: a like is only ever shown on a post the client already
holds, so it never has to find anything. A reply, a rewisp and a quote all do.

**Why replies are posts and not a type of their own.** A new type costs a release exactly
like a new field, and `post` already carries everything a reply needs: text, 1–4 images,
alt text, the sensitive flag, the 16 KB limit. Reusing it means the image index, blob
transfer, prefetching, backups, likes and the feed work unchanged, and a reply is itself
something that can be replied to, liked, rewisped and quoted. A rewisp, by contrast, has
no content of its own and needs to be undone, so it is a type with a boolean, like
`follow` and `like`.

**What validation checks.**

```
ref     { id, author }               exactly two keys: a message id and an author id
reply   { parent: ref, root: ref }   exactly two keys; parent === root for a direct reply
quote   ref
rewisp  { target: ref, value: bool } exactly two keys
```

`reply` and `quote` may both be present (a reply that quotes). A post still needs text or
images, so a quote with neither is impossible — that is what a rewisp is for. A reply
costs 242 bytes of the 16 KB message budget and a quote 116, which the composer's exact
size check (§4.2) already accounts for; a maximal image post plus reply refs is refused
with the message that asks for shorter text.

**What validation cannot check.** Nothing about the other end. The referenced message may
be in a log this device will never hold, and a ref to a message that was never written is
indistinguishable from one that hasn't arrived. Refusing a reply whose parent is missing
would also be fatal rather than safe: the store needs `seq` contiguous (§4), so a refused
message stalls the rest of its author's log for good. Refs are therefore structural only,
and every reader has to cope with a dangling one. The upside of self-authenticating data
holds: when the target does arrive, its hash proves it is the post that was replied to or
passed on, so nobody can swap it.

**Rules.**

- **Latest wins per person** for a rewisp, across all of an identity's logs, by time, like
  follows and likes (§3.2): `rewisp` joins `follow` and `like` in `byTime`. The count is
  the number of distinct *people* whose latest value is `true`. Rewisping your own post is
  allowed.
- **The target is always the original.** The reply, like and rewisp buttons on a rewisp
  card act on the post it carries, never on the `rewisp` message, so counts aggregate on
  one id. A `rewisp` whose target turns out to be a `rewisp` or any other non-post message
  is ignored once that message is held; while the target is missing, nothing is assumed.
- **A quote never renders its own quote.** One level only, so a chain of quotes can't
  make one card fetch a tree of posts.
- **What a writer puts in the refs.** `parent` is the post being answered. `root` is the
  thread root this device has verified by walking the chain, not the one the parent
  claims; only when the chain is incomplete is the parent's claim passed on unchanged
  (`views.replyRefsTo`). Answering a top-level post makes parent and root the same ref.
  So a client that is told a false root does not repeat it once it can see better, and a
  reply written from a page with a gap above it still lands in the right thread for
  everyone who holds more.
- **Thread grouping prefers what it can verify.** Replies are grouped by `reply.root`, but
  once the parent is held the parent's own root wins: a reply that claims a false root is
  moved to the thread it really belongs to as soon as the chain arrives. A reply whose
  parent is not held stays under its claimed root, marked as such.
- **Blocked authors** (§7.1, §7.3): their replies and rewisps are refused, a rewisp pointing
  at one of their posts is hidden, and their posts are never fetched for someone else's
  rewisp. *As built*, the same hiding covers someone merely muted, whose log is still here:
  the refusing is in the store, the hiding in the views.

**Finding the other end.** A ref turns into a fetch through the machinery that already
exists: the referenced author goes into the wanted set (`setWanted`, §6), which puts it in
every `hello` with seq 0, and their room is joined so peers who hold that log can be
found. This is bounded on purpose, because following a stranger's ref means pulling their
whole log:

- Refs are followed only from posts by **you or the people you follow**, and from the post
  or thread **on screen**. A stranger's rewisp in the Everyone feed resolves only if the
  target happens to arrive.
- Referenced authors get a room of their own, below the people you follow and at most 8 of
  the 24-room budget (§6), so they cannot crowd out the people you follow. *As built*: the
  authors a page is waiting for come first, then the newest reference in our logs and those
  of the people we follow; a reference stops asking as soon as the message itself is held,
  and a page stops asking when its placeholder leaves the screen (`Rooms#show`,
  `src/ui/state/refs.jsx`), so there is no separate linger.
- A rewisp whose target is missing shows as a placeholder saying so, and whether anyone is
  being asked for it. It fills in if the post arrives. Nothing is invented for it: a
  reference to a message that was never written looks exactly the same.

**Threads are spread over many logs, and that is the hard part.** A thread lives in the
log of every person who replied, and a log is only valid from seq 1: to show one reply by
a stranger a device needs that stranger's log up to that message. v1 replicates openly
(`hello.all: true`, §7), so in practice the replies arrive with everything else, and
being in the root author's room connects a reader to the peers most likely to hold them.
That is enough to ship, and it is why no new frame is needed now. What it is not is
complete: no client can know it holds every reply, so counts are local and the interface
says so ("3 replies here"). Two extensions are planned for when the social-distance set
(§7.1) replaces open replication:

- **Thread rooms**: `info_hash = SHA-1("p2p-social/v1/thread/" + rootId)[0..20]`, joined by
  the root's author (who always wants replies to their own posts), by everyone who replied,
  and by a reader while the thread is open. Same privacy trade-off as author rooms (§6) and
  the same off switch: joining one tells trackers your IP is interested in that post.
- **A `threads { roots }` frame**, answered with the logs of the authors that replied to
  those roots, newest reply first, capped per answer — "send me the repliers", expressed in
  the existing `msgs` machinery, which is what partial replication would otherwise need a
  per-message exception for.

**Images.** Two additions to the policy of §7.2:

- Images of posts **you rewisped or quoted** are kept for good, like your own. Your
  followers see that post because of you, so your device has to be able to serve its bytes
  when the author is offline. (A restore from backup re-fetches them from peers: a backup
  holds your own images only, §3.1.)
- Display versions of rewisped and quoted posts in the home feed are prefetched with the
  posts around them, newest first, under the same metered-connection rules. A quote card
  shows the quoted post's first image; the thread page shows them all.

**Views.** `src/core/views.js` gained, all per person (§3.2) and all local:

- `repliesTo(id)` — direct replies, oldest first; `replyCountOf(id)`, `threadCountOf(root)`.
- `ancestorsOf(entry)` (as far as the chain is held, oldest first) and `threadRootOf(entry)`
  (verified where possible, claimed otherwise) — not to be confused with `personOf`, the
  root *log* of §3.2. Both stop after 64 steps, in case a client ever writes a chain
  designed to be endless.
- `rewisps: Map(messageId -> Set(person))`, `rewispsOf(id)`, `rewispsBy(person)`,
  `quotedBy(entry)`, and `entryOf(id)` for resolving a ref against what we hold.
- `postsBy` narrows to top-level posts and `repliesBy` is separate, so the post count stays
  a post count ("12 posts · 30 replies"), with `replyCountBy(person)` beside it. The
  composer's "Your images" total keeps counting every post of yours, replies included: it
  is about bytes on the device, not about the feed.
- `homeFeed()` stops returning bare entries and returns items instead. *As built*:
  `{ id, post, target, rewispedBy, time }` — no `kind`, because `post === null` already
  means the placeholder (and `target` then names the log to look in), and `rewispedBy`
  being empty already means an ordinary post. One item per post, so a post rewisped by
  three people you follow is one card ("Alice and 2 others rewisped"), and a post you
  already have from its author gains the rewisp line rather than a second card. Its place
  in the feed is the newest of the events that put it there, which is what a rewisp is
  for: it brings an older post back up. The feed holds top-level posts and quotes by you
  and the people you follow, their rewisps, and their replies **to you or to someone you
  follow** — a reply to a stranger is half a conversation, so it stays out of the home
  feed and shows on the person's page.
- `personFeed(person)` builds the same items for a person's page: their top-level posts
  and what they passed on.

**The interface.**

- The post card carries three buttons with the counts this device can see: reply, rewisp
  and like. Reply opens the composer in a dialog with the post above the box. Rewisp opens
  a small menu — *as built*, it does not toggle on click, because passing something on to
  everyone who follows you deserves the same breath as quoting it: the first item is
  Rewisp, or Undo rewisp once yours is on, and the second is Quote, which opens the same
  dialog with the post attached. A rewisp of yours turns the button green.
- The post's time links to its thread. *As built*: the reply count no longer opens the
  thread, since that button now writes.
- A rewisp in a feed is the original card under a line "↻ Alice rewisped".
- **Thread page** `#/p/<author>/<id>`: the chain above the post as far as it is held (and a
  "not here yet" row with the searching dot above it when it goes further), the post,
  highlighted, then the replies that reached this device, oldest first, 20 at a time, under
  a heading that says "replies here", with the reply box between the post and them.
  Nesting is still not built: every reply is flat with its "Replying to …" line, which is
  also what deep threads fall back to, so a long thread can't walk off the right edge of a
  phone.
- A reply shows "Replying to <name or short id>" above its text, from the ref's author
  alone — no need to hold the parent to name it.
- A quote rewisp carries a bordered card with the quoted post: its author, time, text
  (clamped) and, *as built*, its images, through the same component the feed uses rather
  than a single thumbnail. A quote card never renders its own quote.
- A person's page lists their posts and rewisps newest first, with their replies behind a
  second tab. Everyone lists posts, replies included, and adds no entries for rewisps: the
  post is already in the list.
- **Drafts are per target.** The text and images of a reply or a quote are kept under
  `reply:<id>` / `quote:<id>`, so closing the dialog or leaving the thread keeps what you
  wrote, each draft separate from the main composer's and from every other thread's. They
  live for the page's lifetime, like the main draft (§4.2), and are cleared the moment the
  message is published — including when publishing closes the dialog in the same breath.
- Browser tests find `.reply`, `.rewisp`, `.quote`, `.reply-line`, `.rewisp-line`,
  `.post.missing`, `.person-tabs`, `.composer-dialog`, `.rewisp-menu .do-rewisp` /
  `.do-quote` and the counts `.reply-count` / `.rewisp-count`.

**Rollout.** Release 1 (done): the validators accept `post.reply`, `post.quote` and the
`rewisp` type; views index them; the UI renders threads, rewisp lines, quote cards and
placeholders; rooms and the image policy follow refs. Release 2 (done): the reply, rewisp
and quote buttons, the composer in a dialog and under a thread. A client older than
release 1 rejects these messages and so stops following that log, which is why nothing may
be written before release 1 is everywhere — the same discipline images followed.

**Tests.** Node: the new bodies accepted and refused (`test/feed.test.js`); replies
grouped, an orphan reply keeping its claimed root, a false root regrouped once the parent
arrives, rewisp latest-wins across a person's device logs, feed folding and placeholders
(`test/views.test.js`); the referenced-author rooms, their cap, and the logs they ask for
(`test/rooms.test.js`); a rewisped post's images kept and prefetched, and dropped when the
rewisp is undone (`test/blob-exchange.test.js`); the refs a new reply carries, including
the root a gap in the chain leaves unverified (`test/views.test.js`). End to end, on the
built app: a reply reaching the post it answers and the thread page showing both, a rewisp
folding into one card with the line that says who passed it on, a placeholder for a post
nobody has, a quote card, and replies under the person's second tab; then the buttons
themselves — the box under a thread, the reply dialog on a feed card (and the draft it
clears), the rewisp menu passing a post on and taking it back, and Quote writing a post
that carries another.

### 4.4 Links to a post

*Built, in the fragment form below ([src/core/seed.js](../src/core/seed.js),
[src/ui/lib/share.js](../src/ui/lib/share.js), [src/ui/state/seeds.js](../src/ui/state/seeds.js),
`Share.jsx`), with the parameters marked* as built *where they differ from or refine the
plan. **Not** built, and deliberately: the move to path routing and an indexable seed,
which is the open decision at the end of this document, the author's publish-to-web
export, and a QR code.*

A post already has an address: `#/p/<author>/<id>`, the thread page of §4.3. Opening one
joins the author's room and puts their log in every `hello` while the page is up
(`ThreadPage`, `Rooms#view`, `Rooms#show`), so a link pasted between two people who both
run the app already resolved before any of this, and `MissingPost` already turned "I don't
hold this" into a live search. What was missing was an affordance to *get* the link, and
anything to look at while the log arrives.

**Building the link.** It is `location.origin + location.pathname` plus the hash, with the
query string **dropped**: the obvious anchor href inherits whatever the current tab was
opened with, so a link copied from a test tab would carry `?profile=` or `?trackers=` and
drop its recipient into a separate database with pinned trackers (§9, §5.1). The fragment
is not sent to the host, so under hash routing the host never learns which post was
shared — which the rest of this section turns out to depend on.

**What a recipient gets from a plain link.**

| Who opens it | What they see |
|--------------|---------------|
| Holds the post | The thread, at once |
| Runs the app, doesn't hold the post | The §4.3 placeholder with its searching dot; the post appears if the log arrives |
| A browser that has never run The Social | An identity is created silently (`bootstrap`), so nothing gates the page — but it stays a placeholder until the author's **whole log, from seq 1,** has arrived |
| Nobody online holds the log | A placeholder, for good |

The last two rows are what the seed is for, and the third is structural: the store needs
`seq` contiguous (§4), so a lone post is rejected as a `gap`. No amount of work on the
link can make one post appear on its own — which is why the seed is shown rather than
stored.

**The seed.** Because every message is self-authenticating (§1), the link can carry the
message itself, and the reader can prove it genuine while holding nothing at all:

```
<origin><path>#/p/<author>/<id>?s=<base64url(deflate-raw(JSON { m: post, p?: profile }))>
```

The encoding is the one invite codes already use, `deflate-raw` then base64url, sharing
their bounded-decompress helper (`pipeBytes`, [src/core/encoding.js](../src/core/encoding.js))
so a hostile link cannot expand into memory. On arrival: decompress under a byte cap,
`verifyMessage(m)`, then require that the id it returns equals the `<id>` **in the path**.
That last check binds the payload to the address it travels under, so an edited seed is
dropped rather than shown — belt and braces behind the signature. Nothing is reported to
the reader when a seed fails: the page falls back to the placeholder it would have shown
anyway.

`m` must be a `post`, which is what keeps a `dm` from ever travelling in a link and what
makes the thread page the only thing a seed can stand in for. `p` is the author's profile,
so the card shows a name rather than a short id, and it is kept **only when the same log
signed both**: a profile counts in the root log (§3.2), so nothing in a link can prove
that a device log's post belongs to the identity a seeded profile names, and guessing
would let a link put someone else's name above a post. A post from a linked device
therefore travels without one, which is exactly what its own log holds.

*As built*, the author in the path is checked too, when the caller passes one: the thread
page knows both halves of its own address, so a seed has to agree with the log the link
names as well as with the message id.

**Why it cannot be stored, and where it goes instead.** A seeded message is a message
outside its chain, which is exactly what §4 forbids: `ingest` answers `gap` and changes
nothing. So the seed goes in a **side store** (`SeedStore`) — a small, bounded, least
recently used cache of link-carried messages that only the thread page and `QuoteCard`
consult, through `useEntry`, and only when the store itself doesn't hold the id. It must
stay invisible everywhere else: not in `clock()`, not in `hello.have`, not in reply,
rewisp or like counts, not in any feed. Nothing can gossip it by accident, since there is
no path that forwards what the store rejected, but it is an invariant to state rather than
an accident to rely on, and `test/seed.test.js` asserts each of those absences. The real
log keeps arriving in the background, and the page swaps to the stored entry the moment it
lands.

*As built*: it holds 32 messages, lives **in memory** for the page's lifetime, and is
created by `bootstrap` beside the store. Nothing is persisted — a reload reads the link
again — so a stranger's post never reaches IndexedDB. Recency follows what someone opened
rather than how often React repainted: rendering reads through `peek`, and the thread page
counts the use when it opens.

**What a seed is worth beyond links.** It needs no peers, no trackers and no network: a
seeded link renders when the whole network is dark. That fixes the fourth row of the
table above, which nothing else in this design does — a seeded link is a permanent,
verifiable, serverless copy of one post. Images render too, from the inline `thumb` of
§4.1, with no blob transfer: a blurred placeholder at the right aspect ratio and the
right reserved size, since the post declares both.

The display version does **not** follow while the post is only a seed, and that falls out
of §7.2 rather than needing a rule of its own: `Media#want` serves only hashes its image
index found in a **stored** post (`if (!ref) return`), and a seeded post is not stored. So
a link can never make a device fetch bytes on a stranger's say-so, and the full image
appears when the log does. That also answers, in the safe direction, the one question this
section would otherwise have had to decide.

**Replying from a seed works.** A `reply` ref needs ids, not held messages (§4.3), and the
seeded post's own body carries its `reply.root`, so `views.replyRefsTo` computes the
honest root from the seed alone — which is what §4.3 already prescribes for a chain this
device cannot see the top of.

**Sizes**, measured (`test/seed.test.js`). A message's `author`, `prev` and `sig` are
about 175 characters of incompressible base64, so the floor is around 320 characters of
code whatever the post says; 200 characters of prose make it 434, and the longest
possible post about 1,500. Seeding the author's `profile` message as well costs about 200
more and is worth it, since the card then shows a name instead of a short id. A real
thumbnail is base64 of compressed image bytes, so it is noise the seed has to carry
whole: one image comes to about 1.8 KB and two to about 3 KB, while four run past any
length a chat client will leave alone. So the seed is written only while the code fits a
cap — 4,000 characters by default, which takes one or two images — and above it the plain
link is offered instead. A QR code would want to stay under about 800, so it is offered
for text posts only *(not built: no QR encoder is bundled, and invite codes don't have
one either, §5)*.

**Only verifiable seeds.** The whole value is that the reader checks the signature. A link
carrying unsigned "preview text" would let anyone put words in someone's mouth on a page
that looks like The Social, so there is no such form: either the seed verifies against the id in
the path, or the page falls back to the placeholder.

**Two commands, not one.** "Copy link" and "Copy link with the post in it" are different
decisions and are offered as such. A plain link tells every service it passes through an
author id and a message id; a seeded one tells them the content. For a public post that is
the point, but it is the sharer's choice to make. A `dm` is never seedable.

*As built*: a share button on every post card opens a menu with those two items, the
seeded one carrying a second line about what it trades, and shown only while the post fits
a link. Where the browser has a share sheet it is offered first, with the plain link, since
that is the one someone means when they tap Share. A post that came from a link is marked
`.post.seeded` and carries a line saying so: its signature has been checked, so its text
and author are not in question, but the thread around it may be missing and the author may
have published since.

**Search engines, and why the fragment is where the seed lives — or isn't.** Crawlers
ignore fragments: since the `#!` scheme was retired, `…/#/p/<a>/<id>` is crawled as the
app's own URL, so under hash routing every post collapses into one indexable page. But
dropping the `#` alone buys nothing, because **Googlebot fetches over plain HTTP and
supports neither WebSockets nor WebRTC**: during a crawl the app can reach no tracker and
no peer, so a path-routed copy of the app would index its own spinner. The crawler has to be handed
the post in the HTTP response, which means the seed has to move out of the fragment and
into the query string, behind a host that rewrites unknown paths to `index.html`. Then the
page is self-contained, and a JS-set `<title>`, `<meta name="description">` and
`<link rel="canonical">` to the seedless form are enough, since Google renders JavaScript.

That is a real trade, not a free win:

- **The host sees the content.** In the fragment, the seed never leaves the browser, and
  the host never learns which post was shared. In the query string, its access logs and
  any CDN in front of it see the text of every shared post, for every reader and not only
  for crawlers. §1 is about not depending on infrastructure we operate, not about hiding
  public posts, so this is compatible — but it is a choice, not a consequence. It is also
  the reason the built form keeps the seed in the fragment: of the two, only that one can
  be undone later.
- **Hosting.** This used to be an obstacle and no longer is. On GitHub Pages there were no
  rewrite rules, and the `404.html` trick answers with HTTP 404, which is not indexed; the
  move to Cloudflare reduced that whole objection to one line of configuration
  (`not_found_handling`, see [wrangler.jsonc](../wrangler.jsonc)). Note what this does and
  does not change: the host can now do it, so the question is no longer *whether we can*
  but only the trade above — the host seeing the content, and the consent asymmetry below.
  A rewrite rule is still static hosting, so §1 holds either way.
- **Preview cards stay impossible.** Slack, WhatsApp and the rest run no JavaScript at
  all — they are not Googlebot — so no routing change and no seed produces an unfurl card
  for a post. *As built*, `index.html` carries static, generic Open Graph tags, so the card
  describes The Social rather than being blank, and no `og:url`, so none of them contradicts the
  fragment the link carries. What they show is one fixed picture,
  [`public/social-preview.png`](../public/social-preview.png) — the mark, the name and
  what the app is — drawn by `npm run social-image`
  ([scripts/make-social-image.js](../scripts/make-social-image.js)) from the same shapes
  as the icons, and committed like them. Its URL in the tags is absolute, the one absolute
  URL in a build that is relative everywhere else, because the crawler reading those tags
  has nothing else to resolve it against. It is not precached (`vite.config.js`): only a
  crawler ever asks for it. That is the end of it.

**The consent asymmetry.** Under hash routing a post cannot be indexed. With seeded path
links, the **sharer** decides whether someone else's post enters a search engine; the
author never agreed and cannot object. Nothing can prevent it: anyone holding the post can
mint the seed, and a `noindex` field in the body would cost two releases (§4), be advisory
only, and be trivial to strip. The defensible reading is that a public post is public and
the seed only makes quoting it convenient and *verifiable* — but it is written here as a
known consequence rather than discovered later.

**Publishing a post on purpose** is the author-consented answer to the same wish, and the
only one that gets preview cards: an export that writes one small static HTML file —
the post as markup, real Open Graph tags, a real `<img>` for the display version, the
signed message inline, and a link into the app — for the author to put on a host of their
own. It does nothing for ordinary share links; it solves discoverability and previews
properly, which the fragment was never going to.

**Rollout.** No message format changes and nothing new is ever written to a log, so the
two-release discipline of §4 does not apply: a client that knows nothing of seeds reads a
seeded link as the plain `#/p/<author>/<id>` it already handles and ignores the parameter.
Only the move to path routing is a one-way door, because the links already shared would
be fragment-shaped.

**Tests.** `test/seed.test.js`: a seed encoded and decoded, with and without the profile;
one refused for a bad signature, for an id that doesn't match the path, for the wrong log
in the path, for a message that isn't a post (so never a `dm`), for a damaged or empty
code, and for a payload that expands past the cap; a borrowed profile dropped while the
post stands; the cap declining to write a code for the longest posts and for four images;
the side store bounded, with reading counting as a use; a seeded post absent from
`clock()`, from the store, and from every name, count and feed `views` derives; and the
refs a reply written from a seeded post carries, including the claimed root it passes on.
`test/share.test.js`: the link built from the app's own address with the query string
dropped, so no `?profile=` or `?trackers=` travels; both links offered, the seeded one
decoding back to the post; the seed inside the fragment and the query string empty; only
the plain link for a post past the cap; and sharing surviving a browser with no share
sheet. End to end, on the built app (`test/e2e/app-scenario.js`): the share menu offering
both items; then, in a browser with no identity and a post **no peer has ever held** —
written in the test rather than published — the plain link showing the placeholder, a
properly signed decoy under the wrong id refused, a damaged seed refused, and the real
seed rendering the post with its author's name and the blurred placeholder from its inline
thumbnail, marked `.post.seeded` with the `.seeded-note` beside it, while staying out of
that browser's feeds and listings.

*Not covered by a test*: the page swapping to the stored entry once the log arrives. It
falls out of `useEntry` preferring the store, and the seed tests pin the preference, but
no test watches the swap happen.

### 4.5 Video in posts

*Both releases done. A client **accepts, stores, replicates, keeps, fetches, plays — and
writes** a video. `isPostBody` takes a `video` body, `VideoIndex` (`src/core/videos.js`)
reads a manifest against the post that names it and makes its segments askable, the poster
goes through the image path as an ordinary image, §7.4's storage policy is in place — video
has its own class in the eviction order and what is kept of somebody else's is its opening
— and the card plays: press play and the manifest, then every blob it names, is fetched,
joined into one file and handed to `<video>` (`PostVideo.jsx`, `useVideo` in
`src/ui/state/media.js`). What a followed author's video costs before anybody presses
anything is a setting of its own (§7.4). The composer is §4.6.*

*That order was the point. The field had to be accepted everywhere before anything wrote
it, because §4's validation is exact and a rejected message turns every later message of
that log into a permanent silent gap. Of §7.4's scheduling — a `playing` priority with a
readahead window, rarest-first, the `bhave` frame — none is built: a video's blobs are
asked for as one batch when a screen asks to play, and the exchange's own ordering decides
the rest. Nor is MSE: a clip is held whole before it plays (§4.5's "shortcut worth taking
first"), which is what makes the write path above the only thing release 2 needed.*

Video follows images (§4.1) wherever it can: the bytes never enter the log, the post
carries references, and the bytes travel as content-addressed blobs that any peer can serve
and nobody can swap. One thing differs, and it decides everything else — **a video does not
fit in a blob**.

`MAX_BLOB_BYTES` is 1 MB, and a blob is hashed whole on arrival against what some signed
message committed to (§7.2). Raising that ceiling to video sizes would mean holding tens of
megabytes in memory to hash them, would make one failed transfer cost the whole file, and
would be refused outright by every peer still running the current cap. So a video is **cut
into segments that each fit under the ceiling that already exists**, and the post points at
a small manifest that lists them.

```
post: {
  text?, sensitive?, reply?, quote?,
  video?: {
    hash, bytes,     // the manifest blob and its size
    type,            // 'video/mp4' (fragmented) or 'video/webm'
    width, height,   // 1–8192 px, as an image variant
    ms,              // duration, ≤ LIMITS.videoMs
    total,           // init segment + every media segment, ≤ LIMITS.videoBytes
    poster: { hash, type, width, height, bytes },   // a still, on the display-image budget
    thumb,           // base64url blurred placeholder, 16–1000 chars
    alt?             // ≤ 420 chars
  }
}
```

- **`video` excludes `images`, and a post carries at most one.** Four videos in a card is a layout problem, a bandwidth problem, and the autoplay pattern this project exists not to be (§4.6).
- **`poster` is an ordinary image variant** — same fields, same 350 KB display budget, same blob store, same transfer path, same eviction rules. The feed shows a poster where it would show an image, so a video nobody plays costs exactly one image.
- **`thumb` is the inline placeholder of §4.1**, so a card has something to show before any byte arrives, and `width`/`height` reserve its box.
- **`total` and `ms` sit in the signed post**, not only in the manifest. That is the point: a reader's client can refuse a video over the limits without fetching anything, and the card can say *"12 MB · 0:47"* before spending a byte. A feed that quietly spends someone's data allowance is the thing being avoided here, and only a signed number can be trusted to prevent it.
- Limits, in `LIMITS` since release 1: `videoMs` 60 000, `videoBytes` 25 MB, `manifestBytes` 1 MB (the blob ceiling itself, as `zoomBytes` is), sides as for images. **The first two are now frozen**, because release 2 writes videos against them. A lower cap rejects posts that already exist; a higher one lets a post be written that every client on the old cap rejects. Both make the gap of §4, so moving either is a two-release change: a release that accepts the new bound, a wait, and only then a release that writes to it.
- The manifest and the poster are different blobs with different declared sizes, so a post that gives them the same hash is refused. `thumb` is 16–1000 base64url characters, `alt` is optional and at most 420, and the field set is otherwise complete: every other key is required, since a video missing its poster or its duration is a card that cannot be drawn.

**The manifest** is a blob like any other — fetched like any other, hash-checked like any
other — and it is the only thing the post names directly:

```
{ v: 1, mime, codecs, width, height, ms,
  init: { h, b },
  seg: [ { h, b, ms }, … ] }
```

`codecs` is the string a player hands to `MediaSource.isTypeSupported` — bounded at 120
characters and held to a narrow charset, because an author writes it and it ends up
concatenated into a MIME type; `init` is the
initialisation segment every media segment needs in order to decode; each `seg` entry is one
blob's hash, size and duration. At roughly 60 bytes an entry, a manifest holds thousands of
segments well inside the 1 MB blob cap, so the format imposes no duration limit of its own.
The limit is `LIMITS.videoMs` — a policy number, which is where a policy belongs.

**The chain of trust closes at every hop.**

```
post signature → manifest hash + bytes → init and segment hashes + bytes → BlobStore.put
```

§7.2's rule is that only a hash a signed post references is ever requested, at the size that
post declared. Video extends it by exactly one link: *only a hash a signed post, or a
hash-verified manifest, references — at the size that post or manifest declared*. A peer
sending anything else fails the check images already fail, and a blob nothing declares a
size for is still never asked for at all.

**The hook for that second link already existed**, and this is now built.
`Media.addSource()` was made for DM attachments, whose hashes live inside a sealed payload
the blob layer cannot read ([MESSAGING.md](MESSAGING.md) §8): it answers
`(hash) => { bytes, author, keep }` from somewhere other than `ImageIndex`. A video's
segments are the same shape of problem for a different reason, so the integration is one
more source — `VideoIndex` (`src/core/videos.js`), holding the manifests this device has
verified, each contributing its segments once it arrives. Before the manifest is here, a
video is a poster and a duration; after it, it is a list of ordinary blobs.

Four things that validator has to get right, each of which is a way for a signed promise to
be broken by a blob that is nevertheless exactly what the post asked for:

- **The segments may not add up to past `total`.** `init.b` plus every `seg[].b` is bounded
  by the figure the post signed, because that figure is the only thing a reader saw before
  agreeing to spend anything. A post saying 12 MB and a manifest listing 80 is this design's
  central promise broken, and the hash check cannot see it: the bytes *are* the manifest the
  post named. A repeated segment counts once per entry, which is how a composer must count
  it too — fetching the same blob twice is a saving, not a budget.
- **The manifest may not contradict the post** about container, dimensions or duration. The
  card reserved a box and said a length from the signed numbers before any of this arrived.
- **A refusal is final, and is remembered.** The bytes match a hash the author signed, so no
  peer has a better copy and refetching returns the identical thing. Such a video is
  *unplayable*, not unavailable: nothing retries it, and the distinction is one the interface
  will have to make (§7.4's availability display is about the other case).
- **Two posts may name one manifest**, and then they have to describe it identically. The
  first declaration wins and a post that disagrees gets no reference at all — its copy of the
  video does not resolve, rather than its promise being quietly swapped for somebody else's.
  Refusing the manifest outright would let anyone un-publish a video by posting a false copy
  of it.

The poster is deliberately **not** in there. It is an ordinary display-size image variant, so
it sits in `ImageIndex` with the images, which is what makes "a video nobody plays costs
exactly one image" true of the code and not only of this paragraph: same budget, same
transfer, same keep rule, same eviction.

**Playing it, and the shortcut worth taking first** (built). Playing a video while it is
still arriving means Media Source Extensions, and on an iPhone that means
`ManagedMediaSource` rather than plain `MediaSource`. But concatenating a fragmented-MP4
initialisation segment with its fragments yields an ordinary playable file, so with
`videoBytes` capped the first release holds the segments, joins them (`joinVideo`), and
hands the result to `<video>` through an object URL — exactly what `src/ui/state/media.js`
already does for images, with no MSE anywhere. Segmenting then earns its keep purely as
transfer and storage (§7.4), and MSE becomes a later addition for starting before the end
has arrived rather than a prerequisite for having video at all. The end-to-end scenario
records a real clip in the browser, cuts it into segments, sends it between two tabs and
plays what comes out the other end, because whether a joined file decodes is the one claim
a fixture cannot make. It is also what caught the policy that refuses it: a video needs
`media-src blob:` in the CSP, and without it every `<video>` fails while every image on the
page is fine ([INSTALL.md](INSTALL.md) §4).

**What a card shows**: the blurred `thumb` first, then the poster when it arrives, in a box
of the video's own shape; *"12 MB · 0:47"* from the signed numbers; the `ALT` badge when
there is a description; and a play button. Pressing it is what spends the bytes — until
then not one segment is requested, unless the reader's own setting prefetched the opening
(§7.4), which is the same decision taken in advance. While the clip comes down the badge
says *"0:28 of 0:47 ready"* over a ring that fills, and a video that cannot be completed
says how far it got and goes on trying, with a retry beside it, rather than parking
somebody on a spinner. Two cases offer nothing to press, because a press that cannot do
anything is worse than a picture of one: a manifest already refused (*unplayable*, above),
and a post that came in a link (§4.4), whose blobs no stored log declares a size for — as
its images are, equally and for the same reason.

**Nothing autoplays.** A poster, a duration and a play button; the bytes move when somebody
asks for them. Muted autoplay in a feed is a bandwidth decision made on the reader's behalf
and an attention pattern this project has no reason to adopt (§1). What does start by
itself is the clip the reader already pressed play on, once it is all here: that press is
what they asked for, and making them press a second thing for the same answer is not
restraint. `sensitive` applies unchanged: the poster is blurred and nothing is fetched —
poster included — until Show.

### 4.6 Posting video (composer)

*Built, both paths. It is the only part of this document that depends on a dependency, and
the support figures below were checked in December 2026 and will move. What building it
found, against what this section predicted, is at the end (§4.6.1).*

Recording needs a camera, and one runtime has none to give: inside a Freenet container
`getUserMedia` fails with "Invalid security origin", because the frame's origin is opaque.
The composer offers no record button there ([FREENET.md](FREENET.md) §6 Phase 3) — a clip
filmed elsewhere and imported still posts, which is the half of this section that needs no
camera.

Video is re-encoded on the device, for the two reasons images are (§4.2): re-muxing rebuilds
the container, so GPS position, device serial and capture time do not survive it, and
re-encoding is the only way to bound the bitrate. The original file never leaves the device.

**The encoder is WebCodecs, and costs nothing.** `VideoEncoder` uses the platform's hardware
encoder; on a phone that is the difference between a usable composer and a hot, flat battery.
What WebCodecs does *not* have is any notion of a container — it can neither read the file
somebody picked nor write one a browser will play. That, and only that, is the
library-shaped hole.

**The library is [mediabunny](https://mediabunny.dev/)** (MPL-2.0, zero dependencies,
tree-shakeable, the successor to `mp4-muxer` and `webm-muxer`, both deprecated in its
favour). What in it matches this design closely enough to be worth naming:

- `Conversion.init({ video: { width, height, fit, quality, keyFrameInterval } })` is resolution reduction and compression in one call — `fit` being `'fill' | 'contain' | 'cover'`, `quality` a `Quality` (`new Quality({ bitrate: 1.2e6 })`, or a preset such as `QUALITY_MEDIUM`). There is no `bitrate` option on a conversion; bitrate is set through `quality`, and setting it always forces a transcode, as does `keyFrameInterval` — which is what the design wants in both cases.
- **A track is copied, not re-encoded, unless something forces otherwise**: "it will always try to perform a copy conversion by default, if the config permits". Transcoding is forced per track by `width`, `height`, `rotate`, `crop`, `frameRate`, `codec`, `quality`, `keyFrameInterval` or `process`. So **audio passthrough is the default** — give the `video` options and leave `audio` alone — which is the Safari-before-26 path of the table below, and it is a documented property rather than a trick. Whether a given source's audio codec can sit in the chosen container is the part still to be confirmed on a device.
- Codec support is not asked about up front: with no `codec` set, a conversion picks one the environment can encode, and if there is none the track is discarded with reason `no_encodable_target_codec` and `conversion.isValid` turns false. So the support check is `isValid` and `discardedTracks` before `execute()`, not a `canEncode` call. Progress is `conversion.onProgress`, set before `execute()`; `cancel()` makes a pending `execute()` throw.
- `new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration })` written to a `StreamTarget` emits **fragmented MP4 in pieces as it encodes**. Set the keyframe interval equal to the fragment duration (2 s) and the fragment boundaries *are* the segment boundaries of §4.5: each segment independently decodable, each a seek point, each about 300 KB at 720p and 1.2 Mbps. Nothing has to parse or re-split the encoder's output — the segmentation falls out of the muxer.
- Its licence leaves ours alone. MPL-2.0 names AGPL-3.0 a Secondary License (§1.12) and §3.3 permits the combination, so the AGPL over this project stands unchanged; the obligation is per-file — keep mediabunny's licence headers, don't claim its trademark.

It is nonetheless the first dependency in the data path, which §2.1 has so far kept clear of
them, so it belongs in `src/ui/lib` beside `image-encode.js` and never in `src/core` or
`src/net`.

**`ffmpeg.wasm` is refused**, and not over its licence — GPLv3 and AGPLv3 are mutually
compatible, so even an x264 build would be legally fine. It is refused because its core is
~30 MB against a service worker that precaches one whole build of about a megabyte
([INSTALL.md](INSTALL.md)), which trades away the one promise that an installed copy keeps
working with no network; because its multithreaded core needs `SharedArrayBuffer`, hence
COOP/COEP cross-origin isolation, and silently falls back to single-threaded when it doesn't
get it; and because software encoding on a phone is slow enough and hot enough to lose the
post. If it has a place here at all it is on the seed peer ([SEED.md](SEED.md)), which is
Node and has none of these constraints.

**What the platform actually supports**, and so what the composer has to do:

| Engine | `VideoEncoder` |
|--------|----------------|
| Chrome / Edge, Android included | 94+ |
| Firefox desktop | 130+ |
| **Firefox for Android** | **no** |
| **Safari 16.4 – 18.7** | **partial: the video interfaces, not the audio ones** |
| Safari 26+ | full |

That Safari row is the constraint that shapes the composer rather than any of the above: on
an iPhone before Safari 26 the video can be encoded and the audio cannot. A social network
that posts silent clips is not shipping video. The way out is that **`AudioEncoder` is only
needed to *change* the audio** — the source's already-encoded AAC or Opus frames can be
demuxed and re-muxed untouched, which needs no codec at all, and at 128 kbps a minute of
audio is about a megabyte, not worth re-encoding anyway. Mediabunny copies a track through by
default, so this is the documented behaviour and not a trick played on it; what is left to
confirm on a device is that a real source's audio codec is one the chosen container accepts,
and that Safari does not reach for `AudioEncoder` anyway. The spike in `test/spike/video/`
is what answers both.

So, in order:

1. **WebCodecs + mediabunny**, full re-encode — Chromium, Firefox desktop, Safari 26+.
2. **The same pipeline with the audio passed through** — Safari 16.4–18.7, pending that check.
3. **`MediaRecorder` over a canvas `captureStream()`** — no library, works nearly everywhere Firefox for Android included, but real time (a 60 s clip costs 60 s of waiting) with `videoBitsPerSecond` as the only control.
4. **Refused, with a reason** — which §4.2's composer already does for images it cannot handle, so the pattern and its translated strings exist.

Tiers 1 and 2 are `src/ui/lib/video-import.js` and are the same code: whether the audio is
copied or re-encoded is one option, and which happens is decided per file rather than per
browser (§4.6.1). Tier 3 as a *conversion* is not built — a file this device cannot encode
is refused with a reason rather than replayed in real time — but **recording** is, which is
the same API doing the work that matters, and it covers the device that has no encoder as
long as the clip is one being filmed rather than one already on disk.

**Recording in the app needs none of this.** `MediaRecorder` on a constrained
`getUserMedia` stream (`{ video: { width: 1280, height: 720, frameRate: 30 } }`,
`videoBitsPerSecond` about 1.2 Mbps) is already compressed, already reduced, already
chunked, and encodes while filming, so there is no transcode to wait for. It is the cheap
half, it is probably the common case on a phone, and it should ship first; importing a file
is what the library is for.

The rest mirrors §4.2. A single rendition — 720p on the long side, ~1.2 Mbps, audio at 128
kbps — because a ladder means encoding the same minute several times on a device that has
better things to do. A poster frame, chosen by the author or taken at the first keyframe,
encoded through the existing image path so it is an ordinary image variant. Alt text, and
the Sensitive toggle, both behaving as they do for images. Progress and a cancel button,
because this is the first thing in the app that takes minutes. The byte display of §4.2
extends to say what the whole video will cost and what is already stored, since §9 is where
that number lands. And if the encode cannot finish — memory, a codec that isn't there, a
tab the system killed — the composer says so and keeps the draft, rather than leaving
somebody watching a bar that will not move.

**Measure before building**: wall-clock and thermal behaviour for 60 s of 1080p down to 720p
on a mid-range Android and an iPhone; the tree-shaken bundle delta against the ~1 MB
precached build; whether audio passthrough works on Safari before 26; and peak memory on a
long source, because a phone killing the tab mid-encode is the failure that matters most.

### 4.6.1 What building it found

Three of those four are still open, because they need devices this was not built on, and
`test/spike/video/` is still the harness for them. One is answered, and two things nobody
listed turned out to matter more.

- **The bundle delta is 770 kB raw, 197 kB gzipped**, against an app of about 300 kB
  gzipped — tree-shaking does not reduce it, and narrowing the input formats to the video
  containers changes it by nothing at all. That is too much to put on every install for a
  thing only somebody importing a file ever needs, and too useful to fetch twice. So the
  encoder is **one named chunk that the service worker knows about and does not precache**
  (`assets/video-encoder-*`, vite.config.js): it is fetched the first time a file is
  imported and kept in that build's own cache from then on, so a device that only records
  pays nothing and a device that has imported once can import again with no network. It is
  the one exception to "one cache per build, nothing opportunistic" in `src/sw.js`, and it
  keeps that property rather than bending it — the list is fixed when the build is written.
- **The library builds its workers out of `blob:` URLs**, and `worker-src 'self'` refuses
  them. It surfaces as `Color/alpha merge worker error` in the middle of a conversion that
  was going fine, on the built site only, because the dev server sends no policy. Mediabunny
  ships a standalone worker bundle for exactly this, found through
  `globalThis[Symbol.for('mediabunny:workerUrl')]`, so the fix was to serve that file from
  our own origin rather than to let `blob:` workers into the policy for everything. This is
  the second time a CSP directive has been what stood between video and working, after
  `media-src blob:` in §4.5 — and the second time only the end-to-end scenario found it.
- **The poster is taken from the clip's own output, not from the source file**, which was
  not the plan and is better than it. It makes one step out of two paths; it gives the
  poster the dimensions the card will reserve; and loading those bytes in a `<video>` is the
  only check there is that *the file a reader will join* decodes at all. A reader's refusal
  of a video is final (§4.5), so a browser whose recorder or muxer wrote something unplayable
  is caught on the device that wrote it instead of by everybody who follows it. The size the
  frames decode at is then what the post and the manifest both declare, which removes the
  one disagreement no reader could have caught: a post and a manifest that agree with each
  other and not with the pixels.
- **Fragment sizes came out as predicted**, which is the claim §4.5 rests on: a conversion
  at 1.2 Mbps with the keyframe interval equal to the fragment duration produces fragments
  of a few hundred kilobytes, well inside `MAX_BLOB_BYTES`, and `mp4.js` finds their
  boundaries in the muxer's output without re-splitting anything. The check that none
  exceeds the blob ceiling is in `buildManifest` all the same, because a bitrate is a
  request and a ceiling is a rule.
- **Recording needed one thing the design did not mention.** `MediaRecorder` is asked for
  data every 500 ms rather than every 2 s, and the chunks are grouped into segments
  afterwards (`groupChunks`). Grouping is what lets a segment be closed on bytes as well as
  on time, and it is what lets a two-second clip still have an initialisation piece *and* a
  media segment, which a manifest requires. A timeslice bounds duration; only grouping
  bounds size.

What is written, then: `video-record.js` (the camera, tier 1), `video-import.js` (the
encoder, tiers 1–2), `mp4.js` (promoted out of the spike), `video-sizes.js` (the rules, pure
and tested in Node), `video-poster.js` (the still, and the decode check), and `videos.js`
(the manifest, the blobs and the signed body). `test/video-compose.test.js` checks what the
builder writes against the real `parseManifest` and `isValidBody` rather than against a copy
of them, and the end-to-end scenario takes a clip through the real composer in one tab —
re-encoded, cut up, described, published — and plays it in the other. Its source is recorded
from a canvas rather than from a camera, because **headless Chrome has no camera to grant**:
`getUserMedia` stalls there instead of answering either way, whatever
`--use-fake-device-for-media-stream` promises, so the recorder itself is checked only as far
as opening it. Everything downstream of the pieces is shared, and that is what the run
covers.

## 5. Discovery and signaling

All signaling sources sit behind one **Discovery** interface:

```
join(topic)          start finding peers for a topic
leave(topic)         stop
on('peer', (conn, topic) => …)
```

A *topic* is `global` or `author:<id>` (§6). The rest of the system never knows
which mechanism produced a connection.

| Mechanism | How | Requires | Visibility |
|-----------|-----|----------|------------|
| **WebTorrent trackers** (default) | Announce on a shared info-hash; the tracker relays SDP offers/answers between peers in the same swarm | Public `wss://` trackers, from a list each client keeps up to date (§5.1) | Tracker sees IPs, SDPs and which info-hashes you join; never content |
| **Freenet contracts** | One contract instance is one room; peers put signed offers and answers in it and subscribe to it | A Freenet node the browser can reach: always inside a Freenet build, and on the open web when one is found on the machine and the page's origin is loopback ([FREENET.md](FREENET.md) §12.5) | The network sees who is in a room, as a tracker swarm does; no named server sees anything |
| **Manual invite** | Copy/paste (or QR) a compressed offer code, then an answer code | Any side channel | Fully serverless |
| **BroadcastChannel** | Tabs of the same browser discover each other | Nothing | Dev/testing |

- **Non-trickle ICE**: wait for ICE gathering to finish so each side sends a single offer/answer.
- **STUN**: public servers, spread across regions. A peer only ever learns its *own* mapping from STUN, so the two sides need not share a server: each uses whichever answers, and the candidates meet through signaling. Entries that don't answer cost nothing beyond the 3 s gathering timeout.
- **No TURN by default, and never ours** (`src/net/turn.js`, Network → Relay). A relay is the person's own — self-hosted, or a service they pay for — so nothing is shipped or fetched and the "no backend we operate" rule holds. With none set, a peer behind symmetric NAT (~10–20% of peers, so ~p² of *pairs*) may fail to connect directly but still receives data via multi-hop gossip, which is why no relay is needed for the feed to work.
- **Relay-only** is a separate switch, and does two things gossip cannot: peers see the relay's address instead of ours, and the connection survives a network that drops peer-to-peer UDP, because TURN reaches the relay over TCP — over TLS on 443 with a `turns:` address, which on the wire is an ordinary HTTPS connection. It costs latency and throughput, and the relay's operator learns who talks to whom and how much, but **not what they say**: DTLS terminates at the peers, so a relay forwards ciphertext. It is ignored unless a relay address parses, because `iceTransportPolicy: 'relay'` with no relay gathers no candidates at all and nothing could connect.
- **An unusable relay never reaches the browser.** A `turn:`/`turns:` entry without *both* a user name and a password makes the `RTCPeerConnection` constructor throw `InvalidAccessError` (per spec, and browsers do), which would break every connection the app makes rather than only the relay. So a relay counts as usable only with credentials, and `turnConfig()` falls back to the STUN-only default for anything else — a settings object from an older version or a restored backup cannot stop the app connecting.
- **Test relay** (Network → Relay) allocates on the relay with a throwaway connection, gathering relay-only so that a single candidate proves it works. A failure is reported from the `icecandidateerror` the browser passes on, which is the only place a rejected password is ever visible: a relay refusing credentials is otherwise indistinguishable from one that is simply quiet.
- **Tracker protocol notes**: one WebSocket per tracker carries announces for many info-hashes. Info-hash = first 20 hex chars of `SHA-1(namespace + "/" + topic)`. Peer id = 20 random characters, shared across trackers and topics so one remote peer is never connected twice.
- **Either side may dial**: a peer answers any offer unless it is already connected (or connecting) to that tracker peer id. If two peers dial each other at once (glare), each ends up holding one answered and one accepted connection to the other; both keep the one initiated by the smaller tracker peer id and close the other. (An earlier rule, "only the smaller id initiates", deadlocked per-author rooms: a newcomer with a large id was never dialed by members that already had enough peers.)
- **Offers only where someone is**: the tracker's announce reply carries the room size (`complete + incomplete`, which counts us). The first announce in a room goes out without offers; offers follow, right away, only if the reply shows somebody else there. Empty rooms never spend an `RTCPeerConnection`. At most 30 unanswered offers exist at once.
- **Announce cadence**: every 30 s while a room wants peers; afterwards the tracker's `interval`, clamped to 30–120 s. The global room makes 3 offers per announce until we have 8 connections.
- **Connect timeout**: a tracker whose socket hasn't opened after 15 s is given up on and retried with backoff (2 s doubling to 60 s). A firewall that drops packets would otherwise leave it "connecting" for minutes.
- **Through a Freenet contract**, where a node is reachable ([src/net/freenet-signaling.js](../src/net/freenet-signaling.js), [FREENET.md](FREENET.md) §6 Phase 2). The topic is the same `global` or `author:<id>`; the room is the contract instance whose *parameters* are `blake3("the-social/rendezvous/v1/" + epoch + "/" + namespace + "/" + topic)`, so two peers derive the same room from a topic without being told it — what an info-hash does for a tracker swarm, which is why this can replace one. Envelopes are signed with a key generated per session, not the profile's: a room already says which author it is about, and a long-lived signing key would tie every room a device joins together, which is exactly what a random tracker peer id avoids. Rooms expire by rotating every half hour rather than by a TTL, for reasons worth reading before changing it ([FREENET.md](FREENET.md) §11). Inside a Freenet build this is the *only* mechanism, because there the trackers are not merely undesirable but unreachable; everywhere else it runs alongside them, and a peer that has both is what keeps the two populations one network ([FREENET.md](FREENET.md) §12).

### 5.1 The tracker list

Public WebTorrent trackers come and go. Each client keeps its own list, updates it while running and saves it (meta `trackers`), so a restart begins from what worked last time ([src/net/tracker-book.js](../src/net/tracker-book.js)). Trackers come from three sources, in order of trust:

| Source | Where from | Used |
|--------|-----------|------|
| **Built-in** | `DEFAULT_TRACKERS` in the code | Always |
| **Site** | `trackers.json` next to the app, fetched at start and every 6 h (every 30 min after a failure) | While listed, and for 30 days after the last fetch that listed it |
| **Peers** | The `trackers` field of a peer's `hello` (§7): up to 8 trackers that answered that peer in the last 7 days | Reserve only (below) |

- **Why the site list is trusted and peers are not.** The site list comes from the server that sends the code, so it adds no new party to trust. A peer could name a tracker it runs, which would see the IPs and per-author rooms of whoever uses it, so it would learn who follows whom (§6). Peer-named trackers therefore form a **reserve**. One enters the reserve once **two different identities** name it, or once it has answered us before. It is used only while **fewer than 2 trusted trackers work**. Then up to 3 reserve trackers are added, those that answered us most recently first. A reserve tracker in use stays for the session until it goes down itself, so the list doesn't flap. A reserve tracker that went down is tried again after an hour.
- **Health.** A tracker *works* when it answers an announce on a connection; it is *down* after 3 connection attempts in a row fail (no answer, refusal, or the 15 s timeout). Both are saved, so if the trusted trackers were down when the page closed, the reserve is in use from the first second of the next start.
- **Overlap.** Clients meet only on trackers they share. Dropping a tracker from the site list removes it from clients only 30 days later, so old and new lists overlap. Add a new tracker first and remove the old one later; never swap the whole list at once. A failed or empty site fetch changes nothing.
- **Forgetting.** Untrusted entries are dropped once nobody has listed or named them for 30 days, unless they answered us in the last 90: those stay as fallbacks. At most 64 entries are kept. Peer-named ones that never worked for us are evicted first, so peers naming many trackers can't push out the ones that worked.
- **What is accepted.** Only `wss://` URLs to DNS names: no IP literals, no `localhost` or `.local`/`.lan`/`.internal` names, no credentials. A peer can't point us at a device on our own network.
- **Overrides.** `?trackers=<urls>` uses exactly those trackers: nothing is fetched, learned or shared (development and tests).
- **Maintenance.** `npm run check:trackers` tests every built-in and site tracker with a full offer/answer relay through two simulated peers (`-- --candidates` adds the community list at ngosang/trackerslist). Keep `DEFAULT_TRACKERS` and `public/trackers.json` in step.

## 6. Per-author rooms

### Idea

Besides the global swarm, every peer joins a tracker swarm for each author whose log
it holds or wants:

```
info_hash = SHA-1("p2p-social/v1/author/" + authorId)[0..20]
```

The swarm for Alice contains Alice herself (when online) and everyone replicating her
log, i.e. exactly the peers worth connecting to for her data. This answers
"who has Alice's log?" with no DHT, using the trackers we already depend on.

### Rules

Implemented as described here (milestone 5, brought forward), with the
parameters marked *as built* where they differ from or refine the original plan.

1. **Membership means "I replicate this author."** A peer joins `author:X` only if X is in its replication set (§7.1). It always joins its own room, so followers can find it directly.
2. **Room budget.** At most **N = 24 rooms** at once (configurable). Priority *(as built)*:
   1. own room;
   2. the profile on screen, so opening someone's profile always looks for them;
   3. followed authors, most recently active first (activity = their newest message we hold, or when we followed them, whichever is later; interaction signals such as likes and DMs come later);
   4. **referenced authors** *(§4.3, built)*: authors of posts that you or the people you follow replied to, rewisped or quoted, what a page is waiting for first and then the newest reference, at most 8 of the budget so they cannot crowd out follows;
   5. **on-demand rooms**: profiles viewed in the last 10 minutes.

   Authors past the budget still replicate through gossip from peers met elsewhere.
3. **Connection budget.** Connections belong to peers, not rooms. Limit: **≤ 30 live connections** in total, with a target of **2 per author room** and **8 for the global room** *(as built)*.
   - A connection *serves* `author:X` if the remote is X or holds X's log (from its `hello`/`want` clock, or because it sent us X's messages). For our own room, peers that *want* our log count too: they are our followers.
   - A room under target announces **with** offers (2 per announce), and only when the tracker reports somebody else in the room (§5).
   - A room at target announces **without** offers (`numwant: 0`): it stays discoverable to others but spends no new `RTCPeerConnection`s.
   - Offer generation (ICE gathering) is the expensive part, so it only happens for under-served rooms.
4. **One connection, many rooms.** A peer met in Alice's room joins normal gossip for everything both sides replicate. Duplicates are removed by tracker peer id across rooms and trackers, and by identity after `hello`.
5. **Leaving.** Unfollowing, or dropping out of the budget, sends `event: "stopped"` for that room after a 2-minute grace period. Existing connections stay open while they are useful.
6. **Announce cadence.** Follow the tracker's `interval`, clamped to 30–120 s. Cost per interval: rooms × trackers announces over a few sockets, which is cheap as long as most rooms are announcing without offers.

### Interaction with replication

- Connections record the topic that produced them. When a peer comes from `author:X`, `X` is synced first in the initial exchange.
- Being in a room doesn't promise fresh data; the clock exchange in `hello` settles who sends what.
- **Usefulness eviction**: when an author room has nobody serving it, others are in the room, and we are at the connection limit, close the peer that has contributed least (fewest new messages, then longest since the last one), never the last connection serving a joined room, and never a connection made by invite code or between tabs.
- **Wanted logs**: followed and viewed authors go into `hello.have` with seq 0, and are sent as a `want` to peers already connected when you follow someone. This is what tells the author (and holders) that you replicate them.

### Failure modes

| Case | Behaviour |
|------|-----------|
| Popular author (large room) | The tracker hands out a random subset; the 1–3 per-room target keeps the cost flat |
| Author with no online holders | Room is empty; fall back to multi-hop gossip from the global swarm |
| Sybil peers flood a room and serve nothing | Per-room connection cap plus usefulness eviction; signatures make bad data harmless, so the attack only wastes slots |
| Tracker down | Several trackers in parallel; a kept list with a reserve learned from peers (§5.1); per-author rooms degrade to global plus gossip |

### Privacy trade-off

Joining `author:X` reveals to trackers, and to peers in that room, that **your IP is
interested in X**. Follows are public messages anyway, but linking an IP to interests is
new information. Salting doesn't help, because anyone can compute the hash from a known
ID.

Mitigations:
- A **"private follow"** option that replicates via gossip only, never joining the room *(not built yet)*.
- A global setting to disable per-author rooms entirely *(built: Network → Author rooms)*.
- **Relay-only mode**, which hides the IP from peers (but not from the tracker, which still sees which rooms the IP joins) *(built: Network → Relay, §5; needs a relay of one's own)*.

## 7. Replication (gossip)

- One ordered, reliable data channel per peer; JSON frames.
- `hello { v, author, all, have: {authorId: latestSeq}, more, session, trackers }`, the first frame on every connection. `have` covers the sender's replication set (seq 0 = wanted but not held), which tells the other side what to push; it is **what the sender will serve** rather than an inventory of what it holds, which is what lets a per-author refusal (§7.3) be declared instead of faked. `all: true` asks for every log the other side holds, including ones not listed (open replication, v1). `v` is the protocol version; a mismatch closes the connection. `session` is a random id per page load (8–32 letters and digits), used only to resolve duplicate connections; older peers don't send it. `trackers` lists up to 8 tracker URLs that answered the sender in the last 7 days (§5.1); older peers neither send nor read it. `more` is explained below.
- **A clock does not fit in a frame.** It carries one entry per log held or wanted, ~49 characters each, so it grows without bound while a data channel refuses any message over 256 KiB (Chrome's limit whatever the remote advertises; 64 KiB is the size every implementation accepts). An unchunked clock therefore made `channel.send` throw, which closed the connection — so a peer that knew of more than ~5 460 logs silently lost the ability to handshake with anyone, with nothing to show for it. The clock is now split into chunks of at most 48 KB: the first travels in the `hello` with `more: true`, the rest follow as `have { have, more }` frames, the last without `more`. The receiver holds its answer back until the clock is whole, since answering a partial clock would push logs the remaining chunks account for; a clock that stops arriving is answered with what came, after the hello timeout. Logs wanted but not held are sent first, because a peer too old to read `have` frames sees only the first chunk, and there a missing "I want this" costs data while a missing "I hold this" only costs duplicates. Unknown fields and unknown frame types were already ignored, so this needed no protocol bump. The same chunking applies to `want`, whose entries are independent requests and so need no `more`.
- Each side sends what the other lacks for authors in the other's set, in ~64 KB batches with backpressure (`bufferedAmountLowThreshold`).
- New messages are forwarded to all other connected peers; duplicates (already stored) are not forwarded, which ends flooding loops.
- Gaps: on receiving seq 10 while holding 5, send `want { have: {author: 5} }` (throttled per peer and author).
- **Multi-hop**: data flows through intermediate peers, so direct connectivity to an author isn't needed.
- Duplicate connections between the same identities:
  - **Different sessions** (the remote reloaded, restored a backup on a new device, or came back from a crash): keep the newcomer. The older connection is almost certainly dead, kept only until WebRTC notices (~15 s); refusing the newcomer would cut the identity off for that long. Only the side holding both connections decides.
  - **Same session** (both sides dialed at once), or a peer without `session`: a deterministic rule (keep the connection initiated by the lexicographically smaller ID) closes the same one on both sides.
  - The one cost: the same key live in two browsers at once (a copied key, which §3.2 avoids) takes the connection over from itself whenever either reconnects. Linked devices have keys of their own and don't compete.
- **Leaving the page** (`pagehide`) closes every connection, so peers see the tab go at once instead of after the WebRTC timeout. A page restored from the back/forward cache reloads, since nothing in it is running any more.

### 7.2 Image transfer

Images are pulled on demand, never pushed with gossip (`src/net/blob-exchange.js`, policy in `src/net/media.js`).

- Every connection has a second negotiated data channel, `blobs` (id 1), beside `gossip` (id 0), with its own send queue, so image transfers never delay gossip. A third, `chat` (id 2), is negotiated for conversation traffic (docs/MESSAGING.md §7) and nothing sends on it yet; it is open from release 1 so that a peer running the stage that uses it finds the channel there rather than waiting out a timeout.
- `hello` carries `blobs: true` when the sender serves images. Older peers don't, and are never asked.
- Frames: `{ t: 'bget', hash }` asks for a blob; `{ t: 'bnone', hash }` refuses (not held, or more than 4 MB still queued for that peer); a binary chunk is `hash (32 bytes) | offset (u32 BE) | total (u32 BE) | ≤ 16 KB of data`, in order.
- Only hashes a signed post references are requested, with the size the post declared. A chunk that disagrees with that size, or bytes that don't hash to the request, end the attempt; that peer is not asked for the blob again for 60 s.
- Sources: peers holding the author's log first, then the most useful. At most 2 blobs in flight per peer and 6 in total; 15 s without a chunk moves on to the next peer. A blob nobody connected has stays wanted and is retried when peers connect.
- When: display versions load when a post comes within 800 px of the screen (so a hidden tab loads none); zoom versions when the viewer zooms in. Display versions of followed authors' posts (and your own) are prefetched in the background, newest first, except sensitive posts, and except on metered connections (Save-Data or mobile data, as Chromium reports it) under the default setting, and **only as far as the storage ceiling allows** (§9): prefetching stops at the first image that no longer fits the room left for kept blobs, so the set it holds is the newest that fit. Network → Images: Always / Not on mobile data / Never. A video's poster is an image and is in all of this; the video itself is not, and has a setting of its own (§7.4).
- Not relayed: if no connected peer has a blob, it waits for one that does.
- Posts you rewisped or quoted count as your own for keeping and prefetching (§4.3), so your followers can get their images from you.

### 7.1 Replication set ("social distance")

Yourself + people you follow (hop 1) + people they follow (hop 2), plus on-demand
authors while viewed. Blocked authors are purged and refused (§7.3). This set defines both
what is stored and which per-author rooms are candidates (§6).

Scaling path: replace full-clock `hello` with SSB-style EBT (delta clocks, per-feed subscriptions).
Chunking the clock (§7) removed the cliff, not the cost: a handshake still spends ~49 bytes per
log known, on every connection, so a node holding 100 000 logs sends ~4.8 MB of clock to each
peer it meets. Delta clocks are what makes that proportional to what changed instead. Note also
that the social-distance set does not by itself shrink the clock much: follow 23 people who each
follow 100 and the set is already ~2 300 logs.

### 7.3 Block, mute, and why there is no boycott

*Built ([src/core/blocks.js](../src/core/blocks.js), `Store#purge` / `setRefuse`,
[src/ui/components/blocks.jsx](../src/ui/components/blocks.jsx),
`BlocksCard.jsx`), with the parameters marked* as built *where they differ from or refine
the plan. The block list had been promised since milestone 4 (§13), and §7.1 has always
said blocked authors are "purged and refused"; this section is what that sentence means,
plus the two questions it raises — whether a refusal is public, and whether refusals add
up.*

**What a network with no authority can and cannot have.** Blocking needs nobody's
permission: it is a statement about what one device stores, serves and shows, and every
device already decides that for itself. Banning needs an authority that can make an
identity stop existing, and there is none — an identity is a keypair (§3), so a banned
person makes another in a second, and no peer is obliged to honour anyone's list.
Reporting sits between the two, and only half of it is impossible: the *accusation* is easy,
being a signed message like any other, and it is the *adjudication* that has nowhere to
happen. So what replaces a report here is not a complaint to someone but a declaration to
everyone, and what replaces a ban is the sum of what the people who read it chose to do.

**Two different acts, kept apart.** Muting is about attention; blocking is about
participation. Collapsing them into one control would force everyone who wants quiet to
make a public statement.

| | Mute | Block |
|---|---|---|
| Where it lives | `meta.mutes`, this device only | a `block` message in your log, public |
| Who learns it | nobody | anybody, the target included |
| What it does here | hides their posts, replies and rewisps in every view | hides, **and purges and refuses their log** (§7.1) |
| What it does elsewhere | nothing | counts for the people who follow you (below) |
| Undoing it | at once, leaving no trace | a second message with `value: false`; the first stays in the log for good |

**The message.**

| Type | Body |
|------|------|
| `block` | `{ target, value: bool }` |

`target` is a bare author id, not a ref (§4.3): a block is about a log, and a log is what
rooms and gossip are already keyed by (§6, §7), so nothing has to be found. Validation is
the usual exact field set — two keys, an author id, a boolean. **Latest wins per person**
across all of an identity's logs, by time, like `follow`, `like` and `rewisp` (§3.2):
`block` joins `byTime`. Blocking an identity blocks its device logs with it, since a device
log is attributed to the root that links it (§3.2), and blocking a device key blocks its
person. A log that blocks itself is **ignored rather than refused**, because refusing a
validly signed message stalls the rest of that log for good (§4) and a self-block is
harmless.

**What a block does to replication.**

- The author leaves the replication set (§7.1): held messages are purged, later ones
  refused, their room is left (§6 rule 5), and their images drop out of the keeps (§7.2).
- Their replies and rewisps are refused, a rewisp pointing at one of their posts is hidden,
  and their posts are never fetched for someone else's rewisp — already specified in §4.3.
- They contribute no hop 2. A blocked author's own follows never widen the set, since the
  log they would be read from is not held; and a blocked author stays out of the set even
  when somebody you follow follows them.
- This is the one place where the store drops a validly signed message on purpose, so a
  blocked log stalls here permanently. **Unblocking does not repair it**: the log goes back
  into the wanted set at seq 0 and peers serve it again from seq 1, like any log this device
  never had.
- *As built*, refusal answers about a **log** while a block is about a **person**, and what
  connects the two are the `device` messages in a root log the block has just purged. So the
  logs known at the time are written down (`meta.blockedLogs`) and stay refused afterwards,
  through a restart as well. What that cannot cover is a device linked *after* a block:
  nothing here can attribute it, so it replicates as some stranger's log until its person is
  recognised another way.
- *As built*, a block on another device of the person's arrives as an ordinary message, and
  reading our own logs on every change is what makes it take effect here too — purge
  included. That is also why `Blocks` opens before the network does: what this device
  refuses has to be settled before the first message arrives.
- *As built*, a blocked person's **conversation** leaves the Messages list and the unread
  count (`src/ui/state/chats.jsx`), because nothing new of theirs is carried and a badge for
  it could never be cleared. Its history is not deleted — it is this device's own plaintext
  and the only copy there is (§3.1) — so unblocking brings it back. Muting is about
  attention and leaves conversations alone.
- *As built*, a **seeded link** (§4.4) from a hidden person renders nothing. A seed needs no
  peers at all, so without this it would be the one way left to put a post in front of
  somebody who has refused to carry them.

**Blocks that add up: the replacement for reporting.** The useful part of a report is not
that an authority sees it, it is that *many* of them arrive. A signed public block gives
that for free, and a client can read it without anybody adjudicating anything.

- Count only the blocks of **people you follow** (hop 1), never a global total. A global
  count is brigadable by anyone willing to make keypairs (§12: free key-pair IDs make Sybil
  attacks cheap), while a count over the graph you chose costs an attacker your trust first.
- **Demote, never refuse.** A post whose author *n* of the people you follow have blocked is
  collapsed behind a line, not dropped: refusing on a neighbour count would stall that
  author's log on this device for good (§4) — a permanent consequence drawn from a number
  that can change tomorrow.
- The threshold belongs to the reader (People → Blocks: off / 1 / 2 / 5, default 2), and
  the collapsed post says what it is — "4 people you follow blocked this", opening to the
  names — never a verdict, and always openable.

**Why there is no boycott.** An earlier idea for this section was a *boycott*: keep
replicating someone, keep saying so, and quietly decline to pass their messages on —
sabotage dressed as help. It is not built, and it is not a gap:

- **There is no chokepoint to stand on.** New messages go to every connected peer,
  multi-hop (§7), and §6 puts every peer replicating an author into their room, where a
  reader is handed a random subset of the holders. A boycott deletes one edge from a graph
  built to be redundant; suppressing a post would mean standing on every path between every
  holder and every reader.
- **It cannot coordinate, so it cannot be moderation.** Silent sabotage is
  indistinguishable from an ordinary peer that is asleep, metered (§7.2), evicted (§6) or
  past its room budget — which is what makes it undetectable, and equally what makes it
  worthless: one boycott is noise, and aggregating boycotts takes an announcement, which is
  a signed public message, which is the block above.
- **It costs the wrong people.** The author still posts and their followers still get it
  from their room. The ones who stop seeing it are downstream of the boycotter — their own
  followers, who never chose it and have no way to find out.
- **The version that works is the attack this design already defends against.** To make it
  bite you join the author's room, let readers dial you *because* you look like a holder,
  and serve nothing; with a target of 2 connections per room (§6) a few such peers starve a
  room of real holders. §6 already lists exactly that as a failure mode — "Sybil peers flood
  a room and serve nothing" — answered by the per-room cap and usefulness eviction. The
  defences against hostile eclipse are therefore precisely what defeats boycott-as-a-feature.
  The two cannot both be built.

**What `have` means.** The boycott question forced a definition that had been left
implicit. `hello.have` (§7) is **what the sender will serve**, not an inventory of what it
holds: a blocked author is absent from it because the sender will not serve that log, and
both halves of that sentence are true at once. Read the other way — as what is held — every
per-author policy becomes a lie, and EBT's delta clocks (§7.1) would inherit it. Nothing in
the frame changes; this is a reading, and it is the one the rest of the design assumes.

**Costs, written down rather than discovered later.**

- **A public block is itself a weapon.** It tells the target who blocked them, and it hands
  anyone a list of people to aim at; block-lists-as-target-lists is a thing that happens on
  networks that have them. That is why mute sits beside it and comes first in the menu, and
  why the block dialog says plainly that a block is a public message which cannot be taken
  back, only countermanded.
- **Aggregation is majority rule in a small neighbourhood.** Twenty people who follow each
  other can bury someone for the twenty-first. Weighing hop 1 only, demoting rather than
  hiding, and showing the count with its names is as far as this design goes to keep that
  visible; a reader who disagrees sets the threshold to off.
- **Nothing stops propagation among people who want the content.** A block subtracts edges
  from the device that makes it; it cannot subtract them from anyone else's. A network where
  a post can be stopped is a network with a chokepoint, and this one is built not to have
  one. That is a property rather than an omission, and §11 says so.

**One thing a purge broke, and the fix.** `Store#size` used to stand for the store's
content, because a store only ever grew: `linkDevices` and the reference scan behind the
room set (§6) both memoized on it. A purge makes a store shrink, and a shrunk store can
reach a size it held before, so both now key off `Store#version`, which counts every change
to what is indexed. Nothing else about the store's interface changed.

**Rollout.** A new type costs two releases (§4): release 1 accepts, stores and replicates
`block` and writes none, release 2 writes them and reads the counts. **Both halves are in
the code**, so the discipline is in the deploy rather than in the source: ship it once with
the write path unreachable — the two menu items and `BlocksCard` are the only callers — and
flip it on once that release is everywhere. Until then, a `block` message makes an older
client reject it and lose the rest of that log. Mute needs neither release, being local.

**Tests.** Node (`test/blocks.test.js`, `test/feed.test.js`): the body accepted and refused;
latest wins across a person's device logs, with a self-block ignored; a blocked author
purged, their later messages refused rather than reported as a gap, and gone from the clock;
unblocking answering `gap` again, so the log arrives from seq 1; a block from another device
of ours purging here too, and the refusal surviving a restart once the links are gone; a
blocked person's device logs refused with them; a muted author hidden while still
replicated, published nowhere, and back at once when unmuted; neither act able to hide
ourselves; a hidden person out of the feed along with the rewisps pointing at their posts
and their replies, while their own page still lists them; the count weighed over hop 1 only,
never over a stranger's block, and never against ourselves or someone we follow; a blocked
person losing their room and leaving the wanted set; and a purge dropping the images of the
log it dropped.

End to end, on the built app (`test/e2e/app-scenario.js`): muting from a post card's menu,
the post leaving Everyone while **IndexedDB still holds her log** — read from storage, since
that is the whole difference between the two — and coming back at once when unmuted from the
Blocks card; then blocking through the dialog, with its text checked for both the words that
matter, her messages gone from storage, and a post written afterwards never arriving;
unblocking and the whole log returning from the start; and finally the collapsed card —
someone Bob follows blocks Carol, Bob stops following her and sets the threshold to one,
and the post folds behind its count and opens again on one press.

*Not covered by a test*: the "who" line that lists the blockers by name, and the note under
a collapsed card.

### 7.4 Video transfer

*Mostly built, and dependent on §4.5. Written here because the transfer side is what
decides whether video is worth having, and because most of it is a change of policy rather
than of protocol. In place: a verified manifest's segments are blobs the exchange fetches
like any other, at the size the manifest declared; the storage policy below — video's own
class in the eviction order (§9) and keeping the opening rather than the whole; the
prefetch setting, with the opening of a followed author's clip as its default; and the
availability reading the card shows. The poster is on the image path throughout (§4.5),
prefetching included — it used to read a post's `images` and so never reach one, which made
a video the single card that arrived blank on a device that had everything else waiting.*

*Not in place: how what is wanted is **ordered**. There is no `playing` priority and no
readahead window, no rarest-first, no endgame and no `bhave`, so the blobs of a clip
somebody pressed play on are wanted all at once, at the same priority an image on screen
has, and the exchange serves them in the order they were asked for. That is enough for a
clip of a minute and no more; it is the part to build when there is traffic to tune it
against.*

Because a video is a manifest plus segments that each fit `MAX_BLOB_BYTES` (§4.5), **nothing
on the wire has to change**: `bget`, `bnone` and the chunk frame carry a segment exactly as
they carry an image, the 16 KB chunking is the same, the hash check on `put` is the same, and
distinct segments are already independent jobs the scheduler in `blob-exchange.js` can place
on different peers at once. What changes is scheduling, policy and one added frame.

- **A third priority, above `visible`.** `PRIORITY` is `{ visible: 0, prefetch: 1 }`; playback needs `playing: -1` for the segments the player wants now. Within that tier requests go in playback order across a readahead window of a few seconds, not all at once — the window slides as playback advances, and `drop(priority)` already exists to cancel it when the reader pauses or scrolls away.
- **Rarest-first outside the window.** For keeping and prefetching, ask for the segment the fewest connected peers hold. It is BitTorrent's rule and it answers video's actual failure mode — the segment nobody kept — while sequential order answers the player's. The two tiers do not conflict because they are different tiers.
- **An endgame.** With a handful of segments outstanding, request each from every peer that has it and cancel on first arrival. Without it a single slow peer stalls playback at ninety-odd per cent, which is the worst available place to make somebody wait.
- **In-flight limits become per class.** `maxPerPeer` 2 and `maxTotal` 6 are tuned for 200 KB images; sustaining 1.2 Mbps means more segments in flight across more peers, and no one peer is obliged to be fast.
- **One new frame, `bhave`.** Asking blind costs a `bnone` round trip and a 60 s refusal per peer *per hash* — for thirty segments across five peers, most of the start-up time. A peer is instead asked once, by manifest hash, and answers with a bitmap of the segments it holds, updating it as more arrive. Unknown frame types are already ignored, so a peer too old to answer simply doesn't, and blind requesting is the fallback: no protocol version bump (§7).
- **The video itself waits to be asked for** (built). Posters are prefetched with the image policy; of the clip, Network → Videos decides: *Whole videos* / *First few seconds* / *Never*, defaulting to the first few seconds and never on a metered connection, whatever the image setting says — stricter than that setting and deliberately so, since a minute of video is ten megabytes against a picture's two hundred kilobytes. Its own card rather than a fourth option on the images one, because it is a different size of decision. The default is worth the space it takes: what it fetches is exactly what is kept (the opening, below), so pressing play starts at once and nothing is spent twice. One pass does images first, then openings, then — where asked for — bodies: the first two share the kept-blob budget (`keepRoom`), while a body is bounded by the cache (`cacheRoom`), which is the class it lands in. Prefetching a body means having it early, never holding it longer.
- **What is kept is the opening, not the whole** (built). Images of followed authors are kept for good so their followers can serve them (§7.2); applied to video that fills the store with fifty clips. Instead a followed author's poster and first segments are kept — enough that pressing play starts instantly — and the body of the video lives in the cache and ages out. Your own videos stay in the class nothing evicts, which is also the class that can overrun the ceiling (§9). What counts as the opening is derived from the manifest, not decided per blob: the initialisation segment plus the media segments covering `OPENING_MS` (6 s) or `OPENING_BYTES` (1 MB), whichever runs out first, and never fewer than one segment, since an opening that keeps nothing is not one. Both bounds, because they part company — six seconds is under a megabyte at 720p and four times that at the top of `videoBytes` — and the byte bound is what makes the cost of following someone who posts video predictable: about a megabyte a clip, so a hundred of them is a fifth of the default ceiling, the share the image cache already has. The manifest is kept with the opening, since nothing else about a video can be found without it; one already known to be unplayable (§4.5) is kept by nothing, because no second reading of it comes out differently, here or on a peer we served it to.
- **A video you passed on is the one place this departs from the image rule.** The images of a post you rewisped or quoted are *yours* for storage purposes (§4.3): nothing evicts them, because your followers see that post because of you. A video gets its opening kept on the same reasoning and stops there, outside the never-evict class. A rewisp is one tap and a clip is ten megabytes a minute, and `full` (§9) is the one state the store cannot leave on its own — so what can reach that class stays bounded by what you wrote, not by what you passed along. Your followers still get an opening out of you, which is what a rewisp owes them.
- **Not relayed, as with images**: a segment no connected peer holds stays wanted until one appears.

**Availability is the part that is genuinely different** (built, except for starting early).
A 200 KB image is served by anyone who once scrolled past it; a 20 MB video needs a peer
holding all of it, or several holding overlapping parts. Segmenting is what makes the second
case work — **a partial holder is still useful** — so availability stops being a yes or no
and becomes a proportion, which the interface says out loud (*"0:28 of 0:47 ready"*) and
acts on. The proportion is a proportion and not a prefix: it counts every segment held,
wherever in the clip it sits, because the segments do not arrive in order and a reading that
stopped at the first hole would stand still while the rest came down. A video that cannot be
completed shows how far it got and goes on trying, rather than parking somebody on a spinner
or handing them an error they can do nothing with. What is not built is *start when enough is
in*: release 1 joins the fragments, so it starts when all of it is in (§4.5), and starting
earlier is what MSE buys.

Two costs that images never raised, stated here rather than discovered later. **Serving one
20 MB clip to fifty followers is a gigabyte of upload from somebody's laptop**; follower-to-
follower exchange is what blunts it, and segmenting is what makes that possible, but the
author's first hour is expensive and there is no arranging otherwise. And **the seed peer
([SEED.md](SEED.md)) becomes load-bearing** in a way it is not for text: a seed holding
video is a content delivery network in all but name, which is the shape this project exists
to avoid. That is a decision to take deliberately, not a detail to let follow from the code.

One consequence worth being explicit about: a cache of strangers' video is a heavier thing to
hold than a cache of strangers' images, and §7.3's refusals are the only control over it.
That argues — independently of the storage arithmetic, which argues the same way — for video
bytes never being prefetched or kept for anyone outside the follow graph: fetched when
asked for, cached, and dropped early.

## 8. Cryptography

- **Signatures**: Ed25519 on every message.
- **DMs: sealed box with hidden recipients** (built; the design and what comes after it
  are in [MESSAGING.md](MESSAGING.md), whose stage A this is).
  - A random content key encrypts the payload (AES-256-GCM).
  - For each recipient, including the sender so they can read their own sent messages, an ephemeral X25519 key plus HKDF-SHA256 derives a key-wrapping key for the content key.
  - The envelope lists **no recipient IDs**. Clients trial-decrypt `dm` messages (one key agreement per entry) and keep what opens. Observers see that a DM exists and who sent it, not who receives it. Entries are shuffled.
  - The plaintext is **padded to a size bucket** (256, 1024, 4096 bytes, then as much as
    fits) before it is sealed, so the length of a box says little about the length of
    what was written.
  - The plaintext includes `from` and `to`; readers require `from` to be the identity the
    log's `author` belongs to (§3.2), which prevents re-posting someone else's ciphertext
    as your own.
  - Opening one costs a key agreement per entry, so each `dm` is tried **once**: the
    plaintext of what opens is kept, and how far each log has been read is kept with it
    (§9). A conversation also puts the other person's logs in `setWanted` **without
    joining their room** (§6), so a conversation is replicated without telling the
    trackers who talks to whom.
  - **Attachments** are prepared like a post's images (§4.2) and then encrypted under a
    random key each; the blob stored and transferred is the ciphertext, and its hash —
    its address — is the hash of that ciphertext. So any peer can relay a DM attachment
    and none can read one. The key travels in the sealed payload.
  - **Forward secrecy** is [MESSAGING.md](MESSAGING.md) stage B, and it is built. A second
    envelope, `chat`, carries a message under a Double Ratchet: every device publishes a
    signed prekey bundle in its own log, two devices agree a session with X3DH the first
    time they speak, and each message has a key of its own that is discarded when it is
    used. An 8-byte lookup tag in the frame says which chain a message belongs to, so a
    peer replicating thousands of frames it cannot read spends a map lookup on each rather
    than a key agreement. The sealed box above stays for a conversation whose other side
    publishes no bundle — an older client — and such a conversation is the only one that
    still carries the warning. One consequence: a spent key makes its ciphertext
    unreadable to everyone, so a conversation's plaintext is the only copy, and the backup
    carries it (§3.1).
  - **Group chat** is [MESSAGING.md](MESSAGING.md) stage C, and the group half of it is
    built. A group is **sender keys per epoch**: an epoch is a membership generation that
    lives only in the conversation's encrypted state — who is in a group is never a public
    message — and in it each member device holds one sender chain, distributed once over
    the pairwise sessions above. A frame is encrypted once under a message key from its
    sender's own chain, so a group of sixty costs what a 1:1 costs, and it is the **same
    `chat` envelope with a shorter header**, which is why groups needed no new message type
    and no release of their own. Sender keys do not grant impersonation here, because every
    frame is still a message in its sender's own signed log. Order, delivery and gaps come
    out of a vector clock each frame carries and out of nothing else: there are no delivery
    receipts to send and no metadata to leak by sending them. What is **not** built is the
    other half, strands and conversation rooms: a group frame is still a message in the
    public log, so the volume metadata above applies to it too.
- **Backup**: PBKDF2-SHA256 (600k iterations) + AES-256-GCM over the whole file (§3.1).
- **Peer handshake**: unauthenticated in v1 (stored data is self-authenticating). Later: a signed challenge in `hello` bound to the DTLS fingerprints.
- Ed25519/X25519 support is checked at startup; the app refuses to run without it.

## 9. Storage

- **Asked for before anything else.** Preflight opens a database of its own and throws it away again (`src/core/support.js`), and the app refuses to start if it cannot: there is no copy of an identity anywhere but the device, so a browser that denies storage cannot run this in a degraded way or a read-only one. It has to be asked by *using* storage rather than by looking for it — every browser has an `indexedDB`, including those that will not let it be opened. A page in a sandboxed iframe without `allow-same-origin` has an opaque origin and is denied all persistent storage, with `indexedDB.open()` throwing `SecurityError` ([FREENET.md](FREENET.md) §2 — that is how Freenet serves a page); private browsing modes have their own versions of the same refusal, and some report it on the request instead of throwing, so both shapes are handled. What the browser said goes on the failure page under the explanation, untranslated, because it is the only part that says which refusal this is.
- **IndexedDB**, not localStorage (≈5 MB, strings only, blocks the page).
- Object stores: `messages` (key = message id, index on author) and `meta` (keys, settings — the notifications read mark `noticesSeenAt` among them, [NOTIFICATIONS.md](NOTIFICATIONS.md) §4.4 — last backup, block list, room priorities, the wake keys other people have handed this device and the pushes it owes (`push`, NOTIFICATIONS.md §5.3), and the handful of lines the service worker shows on a lock screen in the reader's language (`pushStrings`, §5.5)); since schema v2, `blobs` (image bytes by hash) and `blobMeta` (`{ hash, bytes, lastUsed }`, the only part read at startup); since schema v3, `chatMessages` (the plaintext of the DMs this device has opened, §8), with the meta keys `chatScan` (how far each log has been read) and `chatState` (what was read, accepted or declined, which is local and published nowhere); since schema v4, `strands` (per-conversation logs, kept out of `messages` so that nothing deriving state from the logs this device replicates can see one — docs/MESSAGING.md §3.2), empty until the stage that writes it; since schema v5, `chatSessions` (one ratchet session per pair of devices, with its skipped keys — docs/MESSAGING.md §9), written with strict durability, because a session the browser forgot after sending is one whose chain the other side has moved past; since schema v6, `chats` (one record per group: its current epoch, the one it replaced, who proposed it and who invited us) and `groupChains` (one sender chain per group, epoch and device — docs/MESSAGING.md §4.5), also strict, and separate from each other because they have opposite lifetimes and opposite rules: a group record belongs in a backup and a chain must never be in one.
- **A second backend, for the one runtime that allows no IndexedDB at all.** `openBackend()` in `src/bootstrap.js` is the only place a backend is chosen, and on Freenet it chooses `src/core/freenet-backend.js`, which keeps the same ~28 methods over a Freenet delegate's secret store instead ([FREENET.md](FREENET.md) §6). Records are grouped into 16 segments per table by a hash of their id, so a write touches one segment rather than the table, and writes made in the same tick are coalesced into one flush — a store whose unit is a value and whose writes cost 14 ms each needs both. `?profile=<name>` becomes a key prefix there rather than a database name. Nothing else in the app knows which backend it has, which is the point: the interface was already the seam, and `memory-backend.js` had already proved it was implementable.
- **Images** (`src/core/blobs.js`): every put is checked against its hash. Two ceilings bound what is held, and eviction is least recently used first within each:
  - **`cacheBytes`**: images nothing protects — strangers' posts, fetched because you scrolled past them. First to go.
  - **`totalBytes`**: *everything*, the kept images included. Images of your own and of the people you follow (and of posts you rewisped or quoted, §4.3) are kept for good, so your followers can serve them while the author is offline — but "for good" used to mean "unmeasured", and the cache limit filtered them out before it counted. Following two hundred people who post pictures then grew this store without any limit at all. Since IndexedDB's quota is **per origin and shared with `messages`, `chatSessions` and `groupChains`**, that growth does not stop at missing images: it eventually fails the strict-durability writes forward secrecy depends on, and a ratchet session that cannot be written back is a conversation that cannot be decrypted. Hence a ceiling over the lot.
  - Past the ceiling the cache is spent first, then followed authors' images, which the network can serve again. **Your own images and DM attachments are never evicted** — nobody else is obliged to hold them, so a store made only of those stays over the ceiling rather than losing a picture that exists nowhere else. The backup (§3.1) is what bounds *that*.
  - Background prefetching (§7.2) asks `keepRoom()` what is left and stops there. Without that it would queue every image of everyone followed, and on a full store it would re-download all night what eviction had just removed. `cacheRoom()` is the same question for the class nothing keeps, and bounds the one thing prefetched into it: the body of a video, where the reader asked for whole clips (§7.4).
  - **Both ceilings are a share of what the browser actually granted** (`ceilingsFor`), read from `navigator.storage.estimate()` at open and re-read before a prune at most every ten minutes, because the quota shrinks as the disk fills. Blobs may take half of it, never less than 64 MB and never more than 4 GB, and `RESERVE_BYTES` (64 MB) is never spent on them whatever the quota says — that reserve is the whole point, since it is what `messages`, `chatSessions` and `groupChains` write into. A quota too small to leave the reserve yields a ceiling of 0: hold nothing but what cannot be evicted, which is honest where a ceiling that cannot be met is not. They were fixed constants until now, which was wrong in both directions — an origin granted 20 GB held 512 MB for no reason, and one granted 600 MB kept a ceiling it could not honour, squeezing the stores the ceiling exists to protect. The constants remain as the fallback for a browser that reports no quota, and they are exactly what the rule returns at the ~1 GB a persisted origin gets in the stingiest browser, which is where they came from.
  - **`pressure()`** is what the reader is told (Network → Images), since a store that is full should not be something only the code knows: `evicting` when kept images are at the ceiling and the oldest of a followed author's are being spent — normal operation, and recoverable, because a peer can serve them again — and `full` when blobs nothing may evict are over it by themselves. `full` is the one state the store cannot leave on its own, so it is the one that says what to do about it: back up, then delete some posts with pictures.
- **Video** (§4.5, §7.4; built) is why the ceilings above stopped being constants. One minute of 720p is about 10 MB, so even a 512 MB `totalBytes` holds roughly fifty clips against some 2 500 images — which is why a followed author's video is cache class rather than kept (the poster and opening segments excepted, §7.4), and why video has **a class of its own in the eviction order** rather than competing with images for the same bytes: unprotected video first, then unprotected images, then others' kept video, then others' kept images, and never one's own. `BlobStore` asks a third question beside `keep` and `mine` — `video(hash)`, answered by `Media.isVideo()` from `VideoIndex` — and orders each of its two steps by it, which is what makes four classes out of two. Video is the cheaper thing to lose as well as the heavier to hold: a segment is fetched because somebody pressed play, so losing one costs a wait that was going to happen anyway, where losing an image punches a hole in a card already on screen. Your own videos remain in the class nothing evicts, so they are also what can push the store past its ceiling; the composer's byte display (§4.6) and the backup (§3.1) are the only things bounding that, and a backup carrying a few minutes of video is a file of a different order from one carrying images — it likely needs an option to leave them out.
- In-memory index loaded at startup for fast views, with a running byte total beside it so `pressure()` costs nothing to ask on every put: own ≤ kept ≤ total, so nothing can be at the ceiling while the whole store is under it, and only then is every blob classified.
- `navigator.storage.persist()` to reduce eviction, asked for at open and its answer ignored — WebKit grants it on heuristics (one of them being a Home Screen web app) and is reported to resolve `false` where it ought not, so `false` means nothing and there is nothing useful to do with either answer yet.
- **Safari deletes all of this on a timer**, which no other engine does: ITP removes every script-writeable store — IndexedDB, localStorage, the service worker and its cache — after 7 days of Safari use without a click, tap or keystroke on the site. Here that is not a cache miss but the account: the root key, the log, and the conversation plaintext that §8's ratchet leaves no second copy of. The one exemption is an **installed copy**, whose data WebKit keeps in a store of its own — which also means installing starts an empty database and mints a *second* identity unless a backup (§3.1) is carried across first. [INSTALL.md](INSTALL.md) §8 has the rule, the quotes and the order to do it in; the app says so itself in the Backup card, to the reader it is true of and no other (`src/ui/lib/storage-risk.js`, INSTALL.md §8.3).
- **Cache Storage**, separately from all of the above: one entry, `the-social/<build>`, holding the app's own files so it starts with no network ([INSTALL.md](INSTALL.md)). About a megabyte, replaced whole on a new build and never grown by use, but it does come out of the same per-origin quota as the stores above — one more reason the ceilings there are not the whole picture.
- **Deleting a log.** `deleteAuthor(author)` drops every message of one log in a single strict transaction — the one place a validly signed message is deleted on purpose (§7.3). One transaction because a half-purged log would be a gap the store would try to fill from peers. No schema version: the `author` index it uses has been there since v1. The block and mute lists are meta keys (`mutes`, `blockedLogs`).
- **Web Locks**: one tab at a time writes a profile, so two tabs never write the same log (which would fork it). Where the browser has no Web Locks the app runs unprotected rather than not at all, and a *refused* lock is treated as an absent one — presence is not usability, and in a sandboxed frame `navigator.locks` is there and denies every request ([FREENET.md](FREENET.md) §10). The cost is named rather than hidden: in a Freenet container two tabs of one profile are not kept apart. The lock is not a refusal, though — ownership follows the person (`src/session.js`). A second tab asks for the profile over a BroadcastChannel, the tab holding it stops and lets go, and the tab left behind shows its last screen frozen until it is returned to, when it asks for the profile back. A tab merely in the background keeps running and keeps its peers: only another tab asking, or the browser announcing it is about to freeze this one, ends a turn. Before it sleeps a tab gives the lock up, since a sleeping tab can answer nothing; one that answers nothing anyway has the lock taken with `steal`, after a pause long enough to tell "asleep" from "busy". Stealing from a tab that is still shutting down is the one thing here that could fork a log, so the asking tab waits 1.5 s on silence but 10 s on an answer — a stop waits for the writes already under way, and a big replication pass is slow — and it asks again every 100 ms, so two tabs opened in the same instant (neither holding anything yet when the other first asks) still end in a handover rather than a theft.
- `?profile=<name>` keeps separate databases and identities for local testing.

## 10. The interface's language

The interface is translated into **English, French, Italian, Spanish, Chinese, Japanese and Arabic** (`src/ui/i18n/`). Everything here is client-side; nothing about the choice is sent anywhere.

**Choosing one** (`i18n/resolve.js`), in order:

1. `?lang=<code>` in the address — an override for tests and for links, never saved.
2. the choice saved before, from the language menu in the top bar.
3. the browser's own languages, best match first.
4. English.

There is no server to read an `Accept-Language` header with (§1): `navigator.languages` **is** that preference list, as the browser holds it, and is what step 3 reads. Only base subtags are matched, so `fr-CA`, `es-419` and `zh-TW` each get the one translation we have (`i18n/languages.js`).

The choice lives in **localStorage** under `wisp/lang`, not with the other settings in IndexedDB (§9), for two reasons: it is needed synchronously, before anything is opened, so the first paint is already in the right language; and a startup that fails before the database opens still has to say why in a language the person reads. It is per browser, not per `?profile=` slot — the interface's language belongs to the person reading, not to an identity.

`main.jsx` resolves the language and awaits its catalogue **in parallel with `bootstrap()`**, so there is no flash of English before the first render.

**The catalogues** (`i18n/messages/<code>.js`) are flat maps of dotted keys to text. A message is a string, or an object keyed by plural category when the wording depends on a count; the category comes from `Intl.PluralRules` for the language, so Arabic gets its six forms and Chinese and Japanese get one without the catalogue saying which language needs what. Placeholders are `{name}` (`{{` and `}}` are literal braces); a number is written in the language's own digits and grouping; `<b>…</b>` marks the part a sentence should emphasise, which `rich()` turns into `<strong>` so no catalogue holds JSX. Dates, relative times, sizes and lengths of time follow the **chosen interface language**, not the browser's locale (`i18n/formats.js`): reading in one language and seeing dates in another is the bug that avoids.

English is bundled; the other six are **lazy `import()` chunks** (~9 KB gzipped each), loaded when that language is chosen. A key a translation is missing falls back to English rather than going blank.

**Right to left.** Arabic needs more than `dir="rtl"`: Material UI still emits physical properties (`marginLeft`, `left`, `translateX`). So the direction switches three things at once (`Root.jsx`) — `<html dir>`, `theme.direction`, and a second Emotion cache whose stylis plugins are `[prefixer, rtlPlugin]` (`src/ui/styles.js`). That last one is what actually mirrors the switches, tabs and menus. A `sx` prop can therefore keep using physical names (`ml`, `pl`): the plugin flips them.

**The boundary with `src/core` and `src/net`.** Those layers have no dependencies and know nothing about the interface (§14), and their Node tests assert their English wording. So an error carries a **`code` and `params` alongside its English `message`**: `ImageError`, `BackupError`, `PairingError`, `BootError`, and the fault objects in `turn.js`. The UI translates by code (`errors.<code>` in the catalogue) and falls back to the untranslated `message` when it has no entry — a reader never sees a bare key. Text that came from somewhere else, such as a TURN server's own explanation of a failure, travels as a separate `detail` and is appended verbatim, never translated.

`index.html` stays English: its "Starting…" placeholder, the `file://` hint and the `<noscript>` line have to work with no JavaScript at all, and the build's CSP allows no inline script to pick a language for them.

**Adding a language** is an entry in `languages.js` and a file in `messages/`. `test/i18n.test.js` then requires it to have exactly English's key set, every plural form `Intl.PluralRules` asks of it, and no placeholder the code does not pass.

## 11. Threat model

| Threat | Mitigation |
|--------|------------|
| Forged or modified posts | Signatures + hash chain |
| Malicious relay peer | Every message re-validated on receipt |
| Spam / Sybil identities | Social-distance replication, blocking, size caps, per-room connection caps, usefulness eviction; rate limits later |
| Bogus or oversized images | Only blobs a signed post references are fetched; size checked against the post per chunk, hash checked at the end; 350 KB / 1 MB caps; 100 MB cache for strangers' images, 512 MB over all images (§9) |
| XSS via content | User text only ever rendered as text (React escapes it; no `dangerouslySetInnerHTML`); CSP allows scripts only from the app's origin (inline styles are allowed for Material UI). The built page carries it ([vite.config.js](../vite.config.js), [public/_headers](../public/_headers)); the dev server does not, because hot reload needs an inline script |
| DM eavesdropping | End-to-end encryption, hidden recipients, padded to size buckets (§8) |
| Passing someone else's DM off as your own | The plaintext's `from` must be the identity whose log the message sits in (§8) |
| A DM attachment fetched by a stranger | The blob is ciphertext, addressed by the hash of that ciphertext, and the key is inside the sealed payload; relaying one reveals nothing ([MESSAGING.md](MESSAGING.md) §8) |
| A conversation telling the trackers who talks to whom | The other person's logs are wanted from every peer, but their room is never joined for a conversation (§6, `Rooms#converse`) |
| Trackers / observers | See IPs, connection metadata and room membership (interest in authors), never content; private-follow option |
| A relay reading what it carries | It can't: DTLS terminates at the peers, so a relay forwards ciphertext. It does see IP pairs, timing and volume — not topics, so unlike a tracker it can't learn who follows whom. None is shipped: a relay is only ever one the person set themselves (§5) |
| Device theft | Keys as safe as the browser profile; backup is password-protected; a linked device can be removed from the main device (§3.2) |
| Claiming someone else's device (and its posts) | A `device` link needs the device key's signature over the root id (§3.2) |
| Replies and rewisps pulling strangers' whole logs onto your device | Refs are followed only from your own posts, those of people you follow, and what is on screen; referenced rooms are on-demand and capped at 8 of the budget; blocked authors are never fetched; every log is still validated and size-capped (§4.3) |
| Thread hijacking: a reply claiming a popular post as its root | Grouping prefers the root of the parent once the parent is held, which moves the reply to its real thread (§4.3) |
| A ref to a message nobody ever wrote | Indistinguishable from one not yet arrived; the placeholder says so and the search is given up, so a forged ref costs one lookup, not a growing queue |
| Joining a pairing room | Frames are encrypted and authenticated with a key derived from the 100-bit one-time code; without the code nothing can be read or sent (§3.2) |
| A link carrying forged content | A seed is verified like any message, and `messageId` must equal the id in the path, so a link can only carry what its author signed. There is no unsigned form (§4.4) |
| A link used to push content at someone | A seed is shown only on the page the person opened: never stored, never forwarded, never counted, with the block list applied and the sensitive blur intact before anything renders (§4.4) |
| The host, or a CDN, reading shared posts | In the fragment the seed never leaves the browser. In the query string — the only indexable form — it does, for every reader; that is why the two share commands are separate (§4.4) |
| Someone whose posts you don't want to carry | A block purges and refuses their log, leaves their room and drops their images; a mute hides them without telling anyone (§7.3) |
| Harassment, with no authority to appeal to | No ban exists and none can. Blocks are signed, public and countable, so the blocks of people you follow demote an author for you without anybody adjudicating (§7.3) |
| Brigading the block count | Only the blocks of people you follow count, never a global total, and they demote behind a line rather than refuse (§7.3, §12) |
| A badge a stranger can light up | A notice from outside the people you follow is in its own section, counted on its own and never on the bell: identities are free, so the set that reaches you is the set you chose ([NOTIFICATIONS.md](NOTIFICATIONS.md) §4.5) |
| A mention that lies about whose name it is | The label is read from the mentioned id's own profile, never from the author's text, and the short id is beside it as everywhere else; where no profile has arrived the author's text is shown as unverified ([NOTIFICATIONS.md](NOTIFICATIONS.md) §3.3) |
| A mention used to put text in front of someone | A mention from outside the people you follow is a row under *Everyone*: no badge, no toast, no push (NOTIFICATIONS.md §4.5) |
| A mention pointing at a log nobody holds, to make a client chase it | A mention is an author id, not a ref: it is a link and a notice, and fetches nothing on its own — it joins no room and queues no lookup (NOTIFICATIONS.md §3.1) |
| A new body field forking the logs of clients that predate it | Two releases with a wait between them, and the acceptance rule frozen at the first, so no later writer can publish what an earlier reader refuses — `mentions`, like stage B's `chat` and the `video` field before it (§4, NOTIFICATIONS.md §2) |
| Anyone being able to wake your phone | A push needs a wake key, and a wake key is a private message sent only to the people you follow and the conversations you accepted. There is no server of ours in the path, so the subscription *is* the secret (NOTIFICATIONS.md §5.3, §5.4) |
| Someone you follow using your wake key to spam you | Only the person who did the thing may push it, from the device they did it on, so holding a key is not a licence to send anything: at most 10 an hour per recipient, nothing about an event older than an hour, `Topic` collapsing the rest. Blocking them drops the key, and it expires in a month anyway (NOTIFICATIONS.md §5.4, §5.6) |
| The push service reading what it carries | The payload is encrypted to the subscription's own keys (RFC 8291), carries no text at all — a kind and an id, with the name read from the profile the device already holds — and is padded to a fixed size, so its length says nothing either (NOTIFICATIONS.md §5.5, §5.9) |
| The push service learning *when* things happen for you | Unavoidable: it is Google's, Apple's or Mozilla's, and timing cannot be padded away. Which is why push is off by default and says so in the person's own words before it is turned on, rather than after (NOTIFICATIONS.md §5.9) |
| A notification flood after restoring a backup | A restore sets the seen mark to now, as does a first launch; what is new is measured on this device's own `receivedAt` and never on a sender's `ts` (NOTIFICATIONS.md §4.4) |
| A sender backdating a like to push it to the top of your notifications | Order is `sortTime`, already capped at when we received it; whether a notice is unseen is `receivedAt` alone, which is local and unsigned (§4, NOTIFICATIONS.md §4.4) |
| A crawler, or a page load, arriving as a person | A visit writes nothing: a device's prekey bundle waits for the person's first message, so there is no log to replicate. Any such log — a crawler's that an older build let through, or one made on purpose — is left out of every listing, which asks for a profile, a post, or a follow of your own, and never for a log or for somebody else's follow (§3) |
| A peer that claims to replicate an author and serves nothing (eclipse, "boycott") | Per-room connection cap and usefulness eviction (§6), and `have` read as what a peer will serve (§7, §7.3), so a refusal is a declaration rather than a lie |

**Known limits**
- Deletes are best effort.
- Reply and rewisp counts are local: a thread is spread over the repliers' logs, so no client can know it holds all of it (§4.3). The interface says "replies here" rather than claiming a total.
- A reply by someone whose log this device doesn't hold is invisible until it arrives; under v1's open replication most do, which is a reason to keep it a while longer.
- A rewisp or quote of a post nobody online holds stays a placeholder.
- A log that is nobody — a page load's, a seed's — is still carried and still replicated: under open replication (§7) a device holds a log before anything about it can be judged. §3's rule keeps it out of the listings, not off the disk, and nothing can take back the ones older builds put on the network.
- Devices are added and removed only on the main device; if it is lost without a backup, so is the ability to change them (§3.2).
- Restoring a backup older than the log can fork it if the person posts before the newer messages arrive from peers (§3.1).
- **Forward secrecy reaches as far as the other side's client.** A conversation ratchets
  when the other person's devices have published prekeys ([MESSAGING.md](MESSAGING.md)
  stage B, built); with an older client it falls back to the sealed box, where one X25519
  key opens every message ever sent to it and the ciphertexts are replicated to strangers
  who keep them. Such a conversation says so, and only such a conversation does.
- A conversation's plaintext in IndexedDB is now **the only copy**: a ratcheted message
  cannot be read from the log again. So losing the browser profile without a backup loses
  the conversation, which is what made the backup carry it (§3.1, §9).
- **How long a message stays readable is bounded by the keys kept for it.** A message
  whose key has been spent is unreadable to everyone, including us — the point of stage
  B — and an undelivered frame stops being deliverable after 30 days or 2000 skipped keys,
  whichever comes first.
- **A frame's length still says roughly how long the message was**: the padding of
  MESSAGING.md §5 is designed and not built.
- **A device paired after a conversation started sees none of what was ratcheted before
  it.** Pairing hands over the logs, not the conversations; a backup is how history moves
  today (MESSAGING.md §12).
- A DM is a message in its sender's log, so everyone replicating them stores it and can
  see that *some* private message was sent, when, and roughly how big. **A group frame is
  the same**, and tells an observer no more: a frame names no group and holds one key entry
  whatever the group's size, so a replicating stranger cannot tell a group frame from a 1:1
  frame, let alone who else is in it (MESSAGING.md §15).
- **Two members of a group can disagree about who is in it.** There is no server to put
  two membership changes in order, so concurrent ones are merged by a rule — removals win
  over additions — and the group says when that happened. MLS exists to fix this and needs
  a delivery service we do not have (MESSAGING.md §6.2, §20).
- IPs are visible to peers by default (inherent to WebRTC). Relay-only mode hides them (§5), but needs a relay of one's own, and the trackers still see the IP and which rooms it joins.
- WebRTC gathers candidates on every local interface, so a peer can learn the real IP of someone behind a VPN. Relay-only mode is the fix.
- A shared post never gets a preview card in a chat app: those scrapers run no JavaScript, and no server holds the post (§4.4).
- Whether a post can be found by a search engine is the sharer's decision, not the author's (§4.4).
- **A block is a public message**: the target learns who blocked them, and it cannot be taken back, only countermanded by a second message, with both staying in the log for good (§7.3).
- **A block subtracts edges only from the device that makes it.** Nothing can stop a post spreading among people who want it; a network where one could is a network with a chokepoint (§7.3).
- Mutes live in `meta` and are not in a backup (§3.1), so a restore loses them, while blocks come back with the log. Putting them in the manifest would cost a version of it.
- Blocking stalls that author's log on this device for good, since it refuses validly signed messages (§4). Unblocking re-fetches the log from seq 1 rather than resuming it (§7.3).

## 12. Kademlia: decision

**Not in v1.** Kademlia assumes cheap datagrams to arbitrary nodes. In browsers every
connection costs signaling plus ICE (seconds), only a few dozen connections are
practical, churn is high, and free key-pair IDs make Sybil/eclipse attacks cheap. Our
reads follow the social graph (gossip), not arbitrary key lookups.

Per-author rooms (§6) cover the main need, finding holders of a log, with existing
trackers. Kademlia stays an optional v2 Discovery backend (same `join`/`leave`
interface), used only for:

- signed, short-lived provider records ("peer P has author A");
- relaying SDP through existing connections to reach a peer by ID;
- reducing tracker dependence after bootstrap.

Data replication stays on gossip.

## 13. Roadmap

| Stage | Discovery | Replication |
|-------|-----------|-------------|
| v1    | Global tracker swarm, manual invites, BroadcastChannel | Gossip, open set |
| v1.5  | **Per-author rooms** (§6), done | Gossip, social-distance set (open set for now) |
| v2    | Optional Kademlia overlay for provider records and SDP relay | Gossip; EBT |

Milestones:
1. Core: crypto, feed format/validation, store, Node tests.
2. Network: WebRTC wrapper, gossip, BroadcastChannel and manual signaling.
3. UI: profile, posts, follow, like, people; global tracker swarm.
4. DMs, block list, backup/restore. Backup/restore done (§3.1, including own images and
   conversations); **DMs done** (§8 and [MESSAGING.md](MESSAGING.md) stage A:
   conversations, message requests, encrypted attachments, history, the Messages section),
   and **forward secret** (MESSAGING.md stage B: device prekeys, X3DH, the Double Ratchet,
   both releases). **Group chat is done too** (MESSAGING.md stage C: epochs, sender chains,
   causal order, and the group screens), ahead of milestone 12. The **block list is done**
   (§7.3: a local mute, a public `block` message, purge and refusal, and counts over the
   people you follow — which is also where the boycott idea was weighed and declined), its
   two releases being a deploy order rather than two commits. Still open is the other half
   of stage C — strands and conversation rooms, which is
   what would take chat off the public log.
5. Per-author rooms with connection and room budgets (done, ahead of 4); social-distance replication.
6. Hardening: authenticated handshake, rate limits, EBT. Relay settings (own TURN, relay-only) done (§5).
7. Images: release 1 (accept, store, transfer, display, viewer) done; release 2, the composer (client-side resizing, alt text, sensitive toggle, §4.2), done. Own images are in the backup (§3.1); encrypted DM images come with the DM screen.
8. Multi-device: device logs, pairing by code, removal (done, §3.2).
9. Threads: replies, rewisps and quote rewisps (§4.3). Release 1 (accept, store, replicate, show) done; release 2 (the buttons that write them) done. Nesting, thread rooms and the `threads` frame come with social-distance replication.
10. Interface languages: English, French, Italian, Spanish, Chinese, Japanese and Arabic, with right-to-left mirroring and a switcher that remembers the choice (done, §10).
11. Links to posts (§4.4): the share affordance and seeded links that render with no network
    at all, done. Path routing and an indexable seed are the open decision below; the
    publish-to-web export and a QR code are not built.
12. Messaging ([MESSAGING.md](MESSAGING.md)): stage A done (§8), stage B — forward
    secrecy — done in both releases, and stage C's **group chat** done: epochs, sender
    chains, causal order, delivery and gaps out of the clocks, and the group screens. The
    rest of stage C, **strands and conversation rooms**, is designed and not built, and
    three things have to be decided before it can be (MESSAGING.md §21): whether chat moves
    off the public log at all, where a 1:1's `convoSecret` comes from when it has no shared
    symmetric secret, and how two conversations with one peer share the `chat` channel.
13. **PWA/offline is done** ([INSTALL.md](INSTALL.md)): a manifest and generated icons, so
    the app installs to a home screen and opens without browser chrome; a service worker
    that precaches one whole build, so it starts with no network at all — which for an app
    with no backend means an installed copy outlives the host it came from — and a new
    build still lands on a single reload, because the page takes a waiting worker itself
    rather than waiting to be fully closed. Not built alongside: an install prompt of our
    own.
14. **Video** (§4.5, §4.6, §7.4): **both releases done**. A video is a manifest blob plus
    segments that each fit the existing 1 MB blob ceiling, so the wire protocol is unchanged
    and the work is in policy: a keep rule that holds the opening rather than the whole, a
    class of its own in the eviction order, a prefetch setting of its own — all built — and
    the scheduling that is not: a `playing` priority with a readahead window, rarest-first
    outside it, an endgame, the `bhave` bitmap. Two things came **before**
    it rather than with it. The first is **done**: the ceilings in §9 are a share of what
    `navigator.storage.estimate()` reports instead of constants, and `pressure()` tells the
    reader when the store is full — worth having for images alone, which is why it shipped on
    its own. The second is the library check in §4.6, above all whether audio can be passed
    through on Safari before 26, since the iOS path depends on it; the harness for it is
    built (`test/spike/video/`, with what each number decides in its README) and waiting to
    be run on real devices. **The deploy clock has been started anyway**, because it is the
    longest pole and costs nothing to start: `isPostBody` accepts a `video` body, and a card
    shows the placeholder, the size and the length without fetching anything (§4.5). That
    commit freezes the field set — the one part of this that cannot
    be revised cheaply — so if the spike's numbers come back wanting a field that is not
    there, the answer is another two-release cycle, not an edit. **Release 1 is now
    complete**: the manifest validator and the second link in the chain of trust, the poster
    on the image path (§4.5), video's own class in the eviction order and the
    opening-rather-than-the-whole keep rule (§7.4, §9), the prefetch setting, and
    download-then-play with the availability reading beside it. It was built ahead of the
    spike's numbers on the same reasoning as the field set: none of it is a thing the
    numbers can invalidate. A manifest format no encoder's capabilities bear on, an eviction
    order that holds whatever bytes happen to be here, and a player that concatenates
    fragments are all indifferent to which library writes them — and the end-to-end scenario
    proves the last of those against a real recorded clip rather than against the
    assumption. **Release 2 is now complete too**: the composer (§4.6), both of its paths —
    recording with `MediaRecorder`, which needs no dependency, and importing a file through
    WebCodecs and mediabunny, which is the one dependency in the data path and is not
    precached (§4.6.1). `LIMITS.videoMs` and `LIMITS.videoBytes` are frozen from here, since
    posts are now written against them (§4.5). What is still not built, and all of it
    optional: MSE playback, a `playing` priority with its readahead window, rarest-first
    outside it, an endgame, and the `bhave` bitmap. Three of §4.6's four measurements are
    also still open, because they need a mid-range Android and an iPhone rather than a
    development machine — encode time, thermals, peak memory, and whether audio passes
    through on Safari before 26. The code takes either answer: audio is copied where the
    container accepts it, re-encoded where there is an encoder, and the clip is silent and
    says so where there is neither.
15. **Mentions and notifications** ([NOTIFICATIONS.md](NOTIFICATIONS.md)): designed,
    settled and **done, all five stages**. What is built is
    the half that needed nothing from anybody: a **notifications screen** at
    `#/notifications`, derived from the logs already held — likes, reposts, replies,
    mentions and new followers, grouped one row per thing of yours, split into *People
    you follow* and *Everyone* because a badge a stranger can light up is a badge nobody
    trusts — with a bell in the top bar, a read mark measured on this device's own
    `receivedAt` and never on a sender's claim, a toast while the app is open, and
    `navigator.setAppBadge` on an installed copy. No protocol change, no permission
    prompt, nothing published and nothing stored but one number (`noticesSeenAt`). Stage
    2 is the accepting half of mentions: a post **may** carry `mentions`, a list of
    spans of its own text each naming an author id, the body validator admits it under a
    rule frozen at that release, the card renders each span as a link to that person —
    labelled from the profile the id publishes, never from the author's text, with the
    short id beside it as everywhere else — and the fifth notice kind exists. Nothing in
    that release writes one, which is exactly what it is for: the day of the two-release
    rule runs from when it is deployed. **Stage 3 is the writing half**, and it is now
    built: typing `@` in the composer looks back from the caret for what is being typed,
    offers the people this device knows of — those already in the thread first, then
    whom you follow, then who follows you, matched on name, on a word inside it and on
    short id, with yourself and anyone muted left out — and writes `@Name` into the box.
    Where each name *sits* is worked out once, when the post is published, by looking
    for it in the final text, so editing is never tracked and a name edited away is
    simply not a mention; what the composer produces is refused by the same validator
    every reader checks a mention with, so release 2 cannot write what release 1 would
    not take. **Stage 4 carries the same thing into conversations**, and it is built: a
    `mentions` field in the payload rather than in a body, accepted in all three of them
    — stage A's sealed message, stage B's frame and stage C's group message — under that
    same frozen rule, and written by the same completion in the message box, where the
    people already in the conversation head the list. A payload is cheap to extend where
    a body is not: a reader that does not know the field drops one message instead of
    forking its author's log, so accept still ships before write but needs no day between
    them. Naming somebody in a conversation raises no notice — a payload is not in the
    logs notices are derived from, and the conversation's own unread count is what tells
    you. **Stage 5 wakes an installed phone through Web Push without a server we
    operate**, which is the one thing milestone 13 assumed was impossible: the push
    service is the vendor's, already on the device, and a peer's browser posts to it
    directly. What one person hands another is a **wake key** — the subscription plus the
    VAPID keypair it was made with — sent as a payload in an existing conversation, so it
    needs no new message type and no wait; a payload a client predates is one dropped
    message rather than a forked log. It goes to the people you follow and the
    conversations you accepted, which is the same set the badge counts, and holding one is
    not a licence to send anything: **only the person who did the thing may push it, from
    the device they did it on**, at most ten an hour, nothing about an event older than an
    hour, and `Topic` collapsing the retries. The payload carries a kind and an id and
    **never any text** — the name on the lock screen is read from the profile the
    receiving device already holds, which is also why a push may arrive before the post
    does — and it is padded to a fixed size, so the push service learns only that
    something happened and when. That last part cannot be removed, only declined, which is
    why the feature is **off by default** and says what it costs in the person's own words
    above the switch rather than after it. One thing is genuinely owed: the cross-origin
    POST that all of this rests on is **not** promised by RFC 8030 — it is how Google,
    Mozilla and Apple happen to run their endpoints — and the probe written to check that
    against the three real browsers (`npm run probe:push`) has not been run yet. The code
    is written so that a vendor who refuses is one person who never gets woken rather
    than an error anybody reads. Two things decided the order of all of it: a post body is
    validated with `hasExactKeys`, so a new `mentions` field forks the log of every client
    that predates it and mentions needed the same two-release deploy as stage B and video;
    and a push is a key that rings somebody's phone, so it is the one place in this design
    where the conservative line was taken on every question at once.

## 14. Open decisions

- **Stack**: decided for the UI: React + Material UI, built with Vite (`src/ui`). The core and networking (`src/core`, `src/net`) stay plain ES modules with no dependencies, loaded directly by Node and browser tests. Still open: TypeScript, and libraries for the lower layers (Trystero, Dexie, `@noble/curves`).
- **Network scope**: one global network vs named communities (`?net=<name>`, which would prefix every topic).
- **Defaults for privacy**: per-author rooms on by default (recommended), or opt-in.
- **Replies in the home feed** (§4.3): the plan keeps out replies to people you don't follow (half a conversation). Mastodon shows them all, Twitter hides them; worth revisiting once there is enough traffic to judge.
- **Thread rooms** (§4.3): whether they ship with social-distance replication or earlier, and whether they follow the author-rooms switch or get one of their own.
- **Whether posts should be findable** (§4.4): hash routing keeps the seed out of the host's logs and keeps every post out of search; path routing with the seed in the query string is the only arrangement a search engine can index. The hosting half of that cost is now paid — Cloudflare rewrites — which makes this easier to do and no more decided. The two are not a middle ground — they are a decision about what kind of network this is, sharpened by the author never having agreed to either. Whether the author's own publish-to-web export ships alongside is a separate question.
- **Whether a refusal is public at all** (§7.3): mute alone keeps every refusal private, and
  therefore uncountable — which leaves nothing to replace reporting with, since the whole
  substitute is that many declarations arrive and a client can read them. A public `block`
  buys the count and costs the target a list of who blocked them, permanently. Shipping both,
  with Mute first in the menu and the count weighed over hop 1 only, is the position taken
  here rather than a settled answer; so is the default threshold of 2.
- **Whether there is video at all** (§4.5): **decided — there is.** Both halves are built,
  and the reasoning that framed this as a question still holds: it works for *short clips* —
  a minute, 25 MB — not for video in any larger sense. Beyond that the storage ceiling, the
  author's upload, and the promise that followers carry you all fail together, and no amount
  of segmenting repairs them; hosting real video needs somebody volunteering storage and
  bandwidth, which is a server with a different name. So what was decided is that a
  60-second ceiling is a feature, and that one dependency is worth paying for it — paid for
  as narrowly as it could be: it is in `src/ui/lib` and not in `core` or `net`, it is behind
  a dynamic import, it is not precached, and recording a clip never loads it at all (§4.6.1).
  The limits are frozen now (§4.5), which is the part of this decision that cannot be taken
  back cheaply.
- **Which codecs** (§4.6): still open, and now open with the defaults visible rather than in
  the abstract. H.264 and AAC play everywhere and are patent-encumbered, which for a network
  nobody owns is a real objection and not a theoretical one. VP9 or AV1 with Opus are
  royalty-free and smaller, with weaker coverage on Apple's media-source path. There is no
  option that is both free and universal, so this is a choice about which cost to accept.
  What the two paths do today, and what either could be told to do instead in a line:
  **recording** prefers VP9 then VP8 with Opus in WebM and falls back to H.264 in MP4 where
  that is all the browser offers, which is Safari — the royalty-free pair wherever the device
  has one, taken as the position until somebody decides otherwise. **Importing** sets no
  codec at all and lets the conversion pick what this device can encode into a fragmented
  MP4, which in practice is H.264 (`avc1.64001e` on the machine this was written on). That
  asymmetry is not a decision; it is two defaults, and the choice should still be made on
  purpose.
- **Whether a video may also be a torrent** (§4.5): the trackers already borrowed for
  signaling (§5) are the torrent network used for introduction, which costs nothing and
  carries no bytes. Letting an author *additionally* publish a video as a torrent — a magnet
  in the post, for mirroring and archiving with ordinary tools — would cost nothing either
  until somebody used it. What it would cost then is privacy of a kind the rest of this
  document is careful about: a per-video info-hash announced to a public swarm is an
  enumerable list of which addresses want which content, and in a swarm the bytes go to
  whoever asks rather than to the follow graph, so §7.3's refusals stop applying. Adopting
  WebTorrent as the *transport* is a separate and worse idea — it duplicates a swarm that
  already exists, and its v1 info-hash is SHA-1 where everything here is SHA-256 — but a
  magnet as an additional locator the author opts into is a values question, the same shape
  as findability above. Hashing segments as BEP 52 does (a SHA-256 merkle tree over 16 KB
  blocks, which is already the chunk size in `blob-exchange.js`) would keep that door open at
  no cost, and would catch a bad chunk on arrival instead of after the whole segment, which
  is worth having whatever is decided here.
