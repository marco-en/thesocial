# Wisp

Wisp is a serverless peer-to-peer social network that runs in the browser: WebRTC between
peers, IndexedDB for storage, WebCrypto for signatures and encryption. The interface
is React + Material UI, built with Vite; the core and networking layers are plain
ES modules with no dependencies.

See [docs/DESIGN.md](docs/DESIGN.md) for the architecture, and
[docs/SEED.md](docs/SEED.md) for an always-on peer on a server, so that someone who
connects when nobody else is around still sees a network.

## Try it

Live at **https://marco-en.github.io/wisp/**, built and deployed from `main` by
[.github/workflows/pages.yml](.github/workflows/pages.yml) (GitHub Pages, source: GitHub Actions).

New to it? **https://marco-en.github.io/wisp/about.html** explains in plain language what
Wisp is, how to use it, and what it cannot do — no ownership of your data, no feed
algorithm, no ads, no servers. It is [public/about.html](public/about.html): one static
page with no JavaScript (the app's Content-Security-Policy allows no inline script) and
nothing fetched, which the build copies to the site root. The top bar of the app links to
it, and so does this line.

To run it locally:

```sh
npm install
npm start          # dev server with hot reload: http://localhost:8080
npm run build      # production build in dist/ (static files for any host)
npm run preview    # serve dist/ on http://localhost:8080
```

The built page carries a strict Content-Security-Policy (see [vite.config.js](vite.config.js));
the dev server doesn't, because hot reload needs an inline script.

Opening `index.html` or `dist/index.html` directly from disk doesn't work: browsers won't
load JavaScript modules from `file://`, so the page stays on "Starting…". Serve `dist/`
from any static server or host.

Open http://localhost:8080 and pick a name. To see two people talking on one machine,
open a second tab with its own identity: http://localhost:8080/?profile=bob. Tabs find
each other over BroadcastChannel; other machines are found through public WebTorrent
trackers, or connected directly with invite codes (Network section).

URL parameters:

| Parameter | Effect |
|-----------|--------|
| `?profile=<name>` | Separate identity and database (1–32 letters, digits, `-`, `_`) |
| `?trackers=<urls>` | Comma-separated `ws(s)://` tracker URLs instead of the kept list (nothing fetched, learned or shared) |
| `?lang=<code>` | Show the interface in `en`, `fr`, `it`, `es`, `zh`, `ja` or `ar` for this page only (not remembered) |

To develop without touching public trackers, run a local one with `npm run tracker`
and open `http://localhost:8080/?trackers=ws://127.0.0.1:8000`.

## Status

Milestones 1–3 are done: signed logs, storage, WebRTC, gossip, discovery (trackers,
tabs, invite codes) and the UI (profile, posts, follow, like, people, network).
Per-author rooms (from milestone 5) are done too: following someone, or opening their
profile, joins a tracker room where everyone who has their posts meets, so an ID alone
is enough to find them.
Identity backup (from milestone 4) is done: the profile section downloads a
password-encrypted file with your keys, your log, your images and your conversations, and
restores it in another browser (also offered on the welcome form).
Several devices per identity are supported: a new device shows a one-time code on the
welcome form, the main device enters it, and from then on the new device writes a log
of its own that everyone sees as yours. The main device can remove a device.
Threads are done (milestone 9): replies, rewisps (a retweet) and quote rewisps, with a
thread page at `#/p/<author>/<id>` with a reply box under the post, and a menu on the rewisp
button that passes a post on, takes it back, or quotes it. They shipped in two releases so
that no client met a message it would reject
(see [DESIGN.md §4.3](docs/DESIGN.md#43-replies-rewisps-and-quotes)); nesting, and the
thread rooms that would carry a whole conversation, come later.
The interface is translated into English, French, Italian, Spanish, Chinese, Japanese and
Arabic (milestone 10). A first visit follows the browser's own language preference — there
is no server, so `navigator.languages` is the `Accept-Language` list it would send — and
the menu in the top bar changes it and remembers the choice. Arabic mirrors the whole
interface, not just the text (see [DESIGN.md §10](docs/DESIGN.md#10-the-interfaces-language)).
Direct messages are done (the rest of milestone 4, bar blocking): a Messages section with
one-to-one conversations, encrypted end to end with hidden recipients, so an observer sees
that you sent a private message and never to whom. Attachments go through the same
resizing as a post's images and are then encrypted under a key of their own, so any peer
can relay one and none can read it. A first message from someone you don't follow waits in
a requests list, and accepting or declining tells the sender nothing. Starting a
conversation asks every peer for the other person's log but joins no room for them, so the
trackers learn nothing from it.
Messages are now **forward secret** ([MESSAGING.md](docs/MESSAGING.md) stage B): every
device publishes a signed prekey bundle in its own log, two devices that speak agree a
session with X3DH, and a message goes under a Double Ratchet — one key per message,
discarded on use, so a stolen device reads only what that device still holds and an
archive of captured traffic opens for nobody. Every round trip re-keys, so even a copied
device stops being able to read what comes next. Keys are checkable rather than merely
promised: they are messages in an append-only log, so nobody can swap one silently, and a
device starting a new session is detected rather than taken on trust. It shipped in two
releases, as threads did, so that no client met a message it would reject; a conversation
with a client too old to ratchet falls back to the sealed box of stage A. Which envelope a
conversation uses is decided per message and is no longer narrated on screen: it named a
property of the plumbing, not anything a reader could act on. Because a message key is spent on first use, a conversation's history is now local
plaintext and the only copy, so a backup carries conversations and their pictures too.
**Group chat** is done as well ([MESSAGING.md](docs/MESSAGING.md) stage C): a group is
made from the Messages section, which lists groups and people together. Underneath, a
group is sender keys per epoch — an epoch is a generation of the membership, and in it
each device holds one sender chain handed out once over the pairwise sessions above, so a
frame is encrypted once however many members there are and a group of sixty costs what a
one-to-one costs. The membership lives only in the conversation's encrypted state, so who
is in a group is never a public message, and a frame names no group at all: a stranger
replicating one cannot tell it from a one-to-one. A member holding everyone's keys still
cannot write as anyone else, because every frame is a message in its sender's own signed
log. Order, who has read what, and whether a message somebody read has not arrived all
come out of one vector clock each frame carries, so there are no read receipts to send and
no timing to leak by sending them — and the screens say all three, along with when a
concurrent membership change had to be settled by rule rather than agreed.

Next: taking chat off the public log (MESSAGING.md stage C's other half, which has
decisions to make first) and blocking.

| Module | Purpose |
|--------|---------|
| [src/main.jsx](src/main.jsx) | Entry point: starts the services, renders the UI |
| [src/bootstrap.js](src/bootstrap.js) | Support checks, one-tab-per-profile lock, storage, identity, networking |
| [src/ui/](src/ui/) | The interface: React + Material UI (see below) |
| [src/core/encoding.js](src/core/encoding.js) | base64url, UTF-8, canonical JSON, random ids |
| [src/core/crypto.js](src/core/crypto.js) | Ed25519 sign/verify, X25519 sealed boxes (hidden recipients), password and shared-secret encryption, key export/import, the ratchet's primitives (X25519 agreement, HKDF, HMAC, AES-GCM) |
| [src/core/feed.js](src/core/feed.js) | Message format, per-type body schemas, `createMessage`, `verifyMessage` |
| [src/core/refs.js](src/core/refs.js) | What a message points at: a reply's parent and root, a quoted post, a rewisp target |
| [src/core/seed.js](src/core/seed.js) | Links that carry a wisp: encoding a signed post into a URL, proving it is the one the link names, and the side store it lives in |
| [src/core/identity.js](src/core/identity.js) | Keypairs, load-or-create from a backend; on a linked device, the root id it belongs to |
| [src/core/devices.js](src/core/devices.js) | Which logs belong to which person: `device` links in root logs, removal, `rootOf`, `logsOf` |
| [src/core/backup.js](src/core/backup.js) | Identity backup: encrypted `.wisp` file with keys, own logs (devices included), own images, and conversations with their pictures; open, check, restore |
| [src/core/store.js](src/core/store.js) | Append-only logs with serialized writes; `publish`, `ingest`, `clock`, `entries` |
| [src/core/views.js](src/core/views.js) | Derived state per person (all their devices): profiles, follows, followers, likes, rewisps, threads, feeds |
| [src/core/chat.js](src/core/chat.js) | What a direct message carries: the sealed payload, padding, who it counts as being from, encrypted attachments |
| [src/core/chats.js](src/core/chats.js) | Conversations: opening each `dm` and `chat` frame once and keeping what opens, history, unread and request state, which envelope to send in |
| [src/core/epochs.js](src/core/epochs.js) | A group's membership as its members keep it: epochs, who may add, remove and promote, and merging two changes made at once |
| [src/core/groups.js](src/core/groups.js) | Groups: making and changing one, distributing a sender chain per epoch over the pairwise sessions, sealing and opening a group frame |
| [src/core/causal.js](src/core/causal.js) | Order, delivery and gaps in a group, out of the vector clock every frame carries |
| [src/core/ratchet.js](src/core/ratchet.js) | X3DH and the Double Ratchet: the handshake, root and chain keys, encrypted headers, lookup tags, skipped keys |
| [src/core/sessions.js](src/core/sessions.js) | This device's messaging keys and prekey bundle, the sessions it holds, which devices a message is addressed to, sealing and opening a frame |
| [src/core/idb-backend.js](src/core/idb-backend.js) | IndexedDB persistence (browser) |
| [src/core/memory-backend.js](src/core/memory-backend.js) | In-memory persistence (tests) |
| [src/net/peer.js](src/net/peer.js) | One WebRTC connection: negotiated data channel, non-trickle ICE, send queue with backpressure |
| [src/net/swarm.js](src/net/swarm.js) | Gossip: `hello`/`want`/`msgs` frames, catch-up, live forwarding, gap repair, duplicate-connection resolution |
| [src/net/tracker-signaling.js](src/net/tracker-signaling.js) | Discovery through WebTorrent trackers |
| [src/net/tracker-book.js](src/net/tracker-book.js) | The tracker list each client keeps and saves: built-in, site `trackers.json`, a reserve learned from peers |
| [src/net/local-signaling.js](src/net/local-signaling.js) | Discovery between tabs of one browser (BroadcastChannel) |
| [src/net/manual-signaling.js](src/net/manual-signaling.js) | Invite codes: compressed session descriptions to copy/paste |
| [src/net/network.js](src/net/network.js) | Wires discovery to the swarm; connection limit; global, per-author and pairing rooms, eviction; invite flow |
| [src/net/pairing.js](src/net/pairing.js) | Linking a new device: one-time codes, the encrypted pairing exchange, removal |
| [src/net/rooms.js](src/net/rooms.js) | Which author rooms to be in: own, viewed, followed, referenced by a post we hold, recently viewed; budget and grace period |

## The interface

| Path | Purpose |
|------|---------|
| [src/ui/Root.jsx](src/ui/Root.jsx), [src/ui/theme.js](src/ui/theme.js), [src/ui/styles.js](src/ui/styles.js) | Material UI theme (light/dark as CSS variables, follows the system or the toggle) and the style cache per writing direction (right-to-left mirroring) |
| [src/ui/i18n/](src/ui/i18n/) | The interface's language: which one to show and remembering it, the message catalogues (one lazy chunk per language), plurals and placeholders, dates and sizes, error codes from `core`/`net` |
| [src/ui/App.jsx](src/ui/App.jsx) | Providers and hash routes: `#/home`, `#/everyone`, `#/people`, `#/messages`, `#/messages/<id>` (one conversation, with a person or a group), `#/network`, `#/me`, `#/u/<id>`, `#/p/<author>/<id>` (a post and its thread) |
| [src/ui/layout/](src/ui/layout/) | App bar, side navigation (wide screens), bottom navigation (phones); `NAV_ITEMS` lists the sections |
| [src/ui/state/](src/ui/state/) | Hooks over the services: `useServices`, `useViews` (derived data), `useNetworkState`, `usePublish`, `useToast`, `useWantAuthor` (ask for a log a placeholder is waiting for), `useEntry`/`useName`/`useSeedFromLink` (a wisp that came in a link), `useChats`/`useConversation` (conversations) and `useAttachmentUrl` (fetch and decrypt a DM's picture), `useEmitterVersion` (any core emitter → re-render), `usePersistentState` |
| [src/ui/components/](src/ui/components/) | Shared pieces: post card and its reply/rewisp/like/share buttons, feed and post lists, quote cards and placeholders, composer (posts, replies and quotes, in a card or a dialog), sharing a link to a wisp, profile form, devices and linking, backup and restore, avatars, follow and message buttons, message bubbles and the conversation box, groups (making one, who is in it, adding, renaming, leaving), status dots, copy/code boxes |
| [src/ui/pages/](src/ui/pages/) | One component per section; the network section is split into cards |

To add a section: write a page in `src/ui/pages/`, add a `<Route>` in `App.jsx` and an
entry in `NAV_ITEMS`. Components read data through the hooks in `src/ui/state/`, never
from the services' internals, and write through `usePublish()`. Restyle from `theme.js`.

No text belongs in a component: every string is a key in
[src/ui/i18n/messages/en.js](src/ui/i18n/messages/en.js), read with `t('key')` (or `rich()`
when part of it is bold), and dates, counts and sizes go through `fmt` from `useI18n()`.
To add a language, add it to `src/ui/i18n/languages.js` and copy `en.js`;
`test/i18n.test.js` then checks that it answers every key, with every plural form that
language needs. Physical `sx` props (`ml`, `pl`) are fine: the right-to-left style cache
flips them.

The browser tests find elements by plain class names that components set for them
(`.composer`, `.post`, `.like`, `.status-list`…); keep those when changing markup.

## Requirements

- Node 22+ for tests and the dev server.
- A browser with Ed25519 and X25519 in WebCrypto (current Chrome, Firefox and Safari).
- A secure context: `http://localhost` for development, HTTPS when deployed.

## Tests

```sh
npm test               # Node unit tests
npm run test:browser   # headless Chrome: IndexedDB, WebRTC, signaling, and an app scenario
                       # with two users on the built app (local mock tracker; add -- --screenshots <dir>)
npm run test:live      # two Chrome instances meet through the real public trackers (needs internet)
npm run check:trackers # offer/answer round trip through every listed tracker (needs internet;
                       # -- --candidates also checks the community list)
```

Both browser commands build the app into `dist/` first. Set `CHROME_PATH` if Chrome
isn't found. The browser unit tests can also be run by hand: `npm start`, then open
http://localhost:8080/test/browser/.

## License

Copyright (C) 2026 marco-en

Wisp is free software: you can redistribute it and/or modify it under the terms of the
GNU Affero General Public License as published by the Free Software Foundation, either
version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE).

In short: anyone may use, change and share Wisp, but whoever distributes a modified
version, or runs one as a service that others use over a network, must make its source
code available under the same license.
