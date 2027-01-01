# The Social

**A free, open source, peer-to-peer social network that nobody owns.**

**[thesocial.website](https://thesocial.website/)**
**[thesocial freenet](http://127.0.0.1:7509/v1/contract/web/CkqBAtowq3pd9dFPYCxWtQ7qozKrTNmvFXDAJmP7j5bi/)**

The Social is one web page. You open it, and it runs on your own device and talks
**straight to other people's devices** — browser to browser, with nothing in between.
There is no server holding your posts, no company in the middle, no algorithm deciding
what you see, and nothing — including you — being sold.

The name is a claim. Everything else sold as a social network is a company's product with
an audience attached: the posts sit on their machines, the order is theirs to choose, the
account is theirs to close, and the person using it is the thing being sold. Strip that
out — no servers, no owner, no algorithm, no advertising — and what is left is people
talking to each other, which is the only part that was ever social. This is the only one
of these that is actually that, so it gets to be called The Social.

Fittingly, nobody can own the name either. "The Social" is two ordinary words and no
trademark office would grant anyone a monopoly on them — which is the correct arrangement
for a network that nobody owns. Take the name with the code if you fork it.

```
        the usual way                      peer to peer

    you     them    them                 you ─────── them
      ╲      │      ╱                     │ ╲       ╱ │
       ╲     │     ╱                      │   ╲   ╱   │
      ┌───────────────┐                   │     ╳     │
      │   a company   │                   │   ╱   ╲   │
      └───────────────┘                   │ ╱       ╲ │
                                        them ─────── them
```

Every line of it is here, in this repository, under the
[GNU AGPL v3](LICENSE): free software, forever, for anyone. What you are reading is not a
description of the product — it *is* the product. Read it, audit it, run your own copy,
fork it, improve it.

**[Open The Social](https://thesocial.website/)** ·
[What it is, in plain language](https://thesocial.website/about.html) ·
[The code](src/) · [The design](docs/DESIGN.md)

## Why this is not another social network

**Peer to peer, in the literal sense.** Not "decentralised" meaning a few hundred servers
run by a few hundred admins. There are no nodes but people. Your browser *is* a full node:
it keeps its own copy of everything you can see, signs what you write, and opens direct
WebRTC connections to the browsers of other people. A post you write is handed to the peers
you are connected to, they hand it to theirs, and it spreads outward along the follow graph
— the way gossip spreads in a room, not the way a broadcast goes out from a tower. Nobody
is a client and nobody is a host; everyone is both.

Two consequences that an ordinary network cannot offer. **Your followers carry you**: once
someone has your posts, they serve them to the next person who asks, so your words stay
reachable while your laptop is shut. And **the network gets stronger as it grows** — every
new person brings their own storage, bandwidth and connections. There is no capacity to
pay for, so there is no scale at which somebody has to start selling something.

**No servers.** Not "our servers are encrypted", not "we don't read your data" — there is
nowhere to upload anything to. Your posts are written in your browser, signed with a key
only you hold, and kept on your device. They reach other people because their browsers
asked yours for them. Nothing passes through a machine anyone operates, because there is no
such machine to operate.

**No owner, which is to say everyone is one.** There is no account to suspend, no company
to be acquired, no terms of service to be changed under you one morning. An identity is a
keypair, not an entry in somebody's database. If this project were abandoned tomorrow, the
network would keep running: whoever has the page has the whole thing.

**Open source, with no closed part anywhere.** There is no proprietary server component,
because there is no server; no hosted service with a private codebase behind it; no SDK
wrapping something you cannot read. The whole network is the code in this repository —
the protocol, the crypto, the storage, the interface — and the AGPL keeps it that way:
anyone may use it, study it, change it and share it, and anyone who distributes a modified
version, or runs one as a service others use over a network, must publish their source
under the same license. Open source here is not a goodwill gesture that could be withdrawn
in a later funding round. It is the only reason the promises above can be checked instead
of believed: you do not have to trust this README, you can read the code it describes.

**No feed algorithm.** Newest first. That is the entire ranking. Nothing is promoted,
nothing is buried, no reach is for sale, and there is no engagement to optimise because
there is no one who profits from your attention. You see what the people you follow wrote,
in the order they wrote it.

**No ads, and none possible.** There is no ad space to sell and no profile of you to sell
it against. The data that would be the product never leaves your machine in the first
place. The Social cannot be monetised without being rebuilt into something else.

**Private messages that hide who you talk to.** Direct messages and group chat are
end-to-end encrypted with forward secrecy — one key per message, thrown away on use — and
the recipient is hidden, so an observer sees that you sent something private and never to
whom. Keys are published in signed, append-only logs, so nobody can swap one silently
behind your back — and when the other side runs a client too old to ratchet, the
conversation says so rather than letting you assume otherwise.

**Moderation without a moderator.** There is nobody who can ban anyone, so The Social does not
pretend otherwise. You mute, which is private and local, or you block, which is a public
statement other people's clients can count. Refusal is distributed, like everything else
here.

**The one honest compromise.** Two browsers cannot find each other out of thin air: WebRTC
needs a moment of introduction. This is the only place where The Social touches
infrastructure at all — it borrows public WebTorrent trackers it does not run to put two
peers in touch, and once the connection exists the tracker is out of the loop. A tracker
learns that some IP is interested in some author; it never sees a post, a key or a message,
and it carries no data between peers. The Social also falls back to invite codes you copy
and paste, which need no infrastructure whatsoever: two people and a chat window are enough
to join the network.

And for anyone running a [Freenet](https://freenet.org/) node, the compromise can go away
entirely: the introduction happens in a Freenet contract, so no tracker is involved at all.
The app uses both ways of finding peers at once wherever it can reach both, which is what
keeps the readers on Freenet and the readers on the web one network rather than two
([docs/FREENET.md](docs/FREENET.md) §12).

Reaching both depends on where a copy was served from, and on nothing else: a node answers
a page on `127.0.0.1` and refuses one on a public domain, while a page the node itself
serves has no tracker in reach. So a copy served from the machine the node runs on is the
one that has both doors, and `npm run bridge` is that copy — a browser tab, not a server,
that joins the two halves for as long as it is open ([docs/FREENET.md](docs/FREENET.md)
§13).

## Try it

Live at **https://thesocial.website/** — no sign-up, no email address, no password given to
anyone. Pick a name and you are in.

Type that address rather than searching for it. The name is two of the commonest words on
the web and a search engine will send you anywhere but here; the address is short on
purpose, and it is the thing to pass to other people.

New to it? **https://thesocial.website/about.html** explains in plain language what this is,
how to use it, and what it cannot do. It is one static page with no JavaScript and nothing
fetched; the app's top bar links to it.

On a phone, **install it**: Android browsers offer it themselves, and on an iPhone it is
Share → *Add to Home Screen*. It then opens from an icon like any other app, and starts
even with no connection — which for an app with no backend means the copy you installed
keeps working whatever becomes of the address you got it from
([docs/INSTALL.md](docs/INSTALL.md)).

That address is a convenience, not an authority: it is this repository's `main` branch
built into static files. Clone it, build it, host it on your own domain, and you are on the
same network as everyone else — there is nothing to register and no gatekeeper to ask. The
domain is where to find this copy, not where the network lives.

To run it yourself:

```sh
npm install
npm start          # dev server with hot reload: http://localhost:8080
npm run build      # production build in dist/ (static files for any host)
npm run preview    # serve dist/ on http://localhost:8080
npm run bridge     # serve dist/ on 127.0.0.1:8080 as a bridge to a local Freenet node
```

Open http://localhost:8080 and pick a name. The quickest way to watch the peer-to-peer part
happen is two tabs with two identities: open http://localhost:8080/?profile=bob alongside
the first one, post from one, and watch it appear in the other with no server anywhere in
the path. Tabs find each other over BroadcastChannel; other machines are found through
public trackers, or connected straight to yours with an invite code you paste into a chat
(Network section).

Opening `index.html` from disk does not work — browsers refuse JavaScript modules over
`file://`, so the page stays on "Starting…". Serve `dist/` from any static host.

| URL parameter | Effect |
|-----------|--------|
| `?profile=<name>` | Separate identity and database (1–32 letters, digits, `-`, `_`) |
| `?trackers=<urls>` | Comma-separated `ws(s)://` tracker URLs instead of the kept list (nothing fetched, learned or shared) |
| `?lang=<code>` | Show the interface in `en`, `fr`, `it`, `es`, `zh`, `ja` or `ar` for this page only (not remembered) |

To develop without touching public trackers, run a local one with `npm run tracker` and
open `http://localhost:8080/?trackers=ws://127.0.0.1:8000`.

## Where it stands

The Social works today. Posts, follows, likes, profiles, people, threads (replies, reposts
and quotes), images, **video**, multiple devices for one identity, password-encrypted backup and
restore, per-author discovery rooms, mute and block, an interface in seven languages with
right-to-left mirroring, private messaging — one-to-one and groups, forward secret, with
hidden recipients — and **notifications**: a screen collecting the likes, reposts, replies,
mentions and new followers that are about something of yours, read straight out of the logs
your device already holds, with nothing published and nothing asked of anybody
([docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md)). A post may **name people**: a mention is a
signed span of the text plus the person's own id, so the name is a link to them, read from
the profile that id publishes rather than from what the post calls them. Typing `@` in the
composer offers the people your device knows of and writes the one you pick, and the post
tells them. That goes out a day behind the release that merely accepts the field, because a
new field in a signed body has to be accepted everywhere before anything writes it. The same
completion works in a conversation, where the span rides in the encrypted payload instead of
a post. It also **installs**: your browser will offer to put it on your home screen, where
it opens like any other app, starts with no network at all, and carries the unseen count on
its icon ([docs/INSTALL.md](docs/INSTALL.md)).

And an installed copy can now be **woken while it is closed**, with no server of ours in the
path: the push service that wakes a phone is the browser vendor's, already on the device,
and a peer's browser posts to it directly. So when somebody likes your post, *their* browser
is what makes your phone buzz — which means they need a key that does it, and the whole
design is about who gets one. The people you follow do, and nobody else; only the person who
did the thing may send a push, from the device they did it on; and the push carries a kind
and an id and no text at all, so the name on your lock screen is read from the profile your
own device already holds. The push service learns that something happened and when, which
cannot be padded away — so this is **off until you turn it on**, and the screen says exactly
that before it asks.

**Video** is a clip of up to a minute, recorded in the app or picked from a file and
re-encoded on your own device, cut into pieces that each fit the blob ceiling the rest of
the network already uses, and described by a small signed manifest — so a card can say
*"12 MB · 0:47"* before spending a byte of anybody's data, and nothing autoplays. Watching
one costs what you asked for and no more: a poster, and then the clip when you press play
([DESIGN.md §4.5, §4.6](docs/DESIGN.md)).

What is next: taking chat off the public log (conversation rooms and strands), which has
design decisions to settle first; and one check that is owed rather than built — the three
real push services answering a cross-origin POST, which is how this is run rather than
anything a standard promises. The full picture,
milestone by milestone, is in
[DESIGN.md §13](docs/DESIGN.md#13-roadmap); what is still undecided, and why, is in
[§14](docs/DESIGN.md#14-open-decisions).

## How it works, and how to work on it

The whole peer-to-peer idea in five lines. Everything you write goes into **your own
append-only log**, signed message by message with the key that *is* your identity. Peers
meet and trade clocks — *here is what I have, send me what I'm missing* — and then trade
messages over **WebRTC data channels**, directly, in both directions. Because every message
carries its author's signature, a peer that relays someone else's post cannot forge or alter
a word of it, which is what makes it safe for strangers to carry your words to each other.
Following someone joins a small **room for that author**, where everyone who holds their
log meets, so a public key alone is enough to find a person. Nothing in that chain needs a
server, and nobody in it has to be trusted.

- **[docs/DESIGN.md](docs/DESIGN.md)** — the architecture: identity, the signed append-only
  log, discovery, gossip replication, cryptography, storage, threat model, and the module
  map of the code.
- **[docs/MESSAGING.md](docs/MESSAGING.md)** — private messaging in detail: X3DH, the
  Double Ratchet, sender keys and epochs for groups.
- **[docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md)** — mentions and notifications: a screen
  derived from the logs already held, and how a closed phone is woken through Web Push with
  no server we operate — including who may hold a key that rings it.
- **[docs/SEED.md](docs/SEED.md)** — an always-on peer on a server, so that someone who
  connects when nobody else is around still finds a network.
- **[docs/INSTALL.md](docs/INSTALL.md)** — installing to a home screen, and why an app with
  no backend should start with no network: the manifest, the generated icons, and a service
  worker that precaches one whole build at a time.
- **[docs/DEPLOY.md](docs/DEPLOY.md)** — the release checklist. The live site is built and
  deployed from `main` by
  [.github/workflows/cloudflare.yml](.github/workflows/cloudflare.yml), which publishes
  `dist/` to Cloudflare's edge as static files; nothing of ours runs there, and any other
  static host would do. The same app can also be published to a Freenet
  node, which cannot be a pipeline — it needs the signing key — and is
  `npm run release:freenet` instead.

In short: the interface is React + Material UI built with Vite; the core and networking
layers are plain ES modules with no dependencies at all. That matters for an open source
project — there is no vendored black box in the data path, so the whole protocol can be
read end to end in an afternoon.

Issues, forks and pull requests are welcome; so is taking the code and building something
else with it. The design docs are written to be argued with, and
[DESIGN.md §14](docs/DESIGN.md#14-open-decisions) lists what is still undecided, with the
reasoning on each side rather than a verdict.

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

Both browser commands build the app into `dist/` first. Set `CHROME_PATH` if Chrome isn't
found. The browser unit tests can also be run by hand: `npm start`, then open
http://localhost:8080/test/browser/.

## License: free software, and built so it stays that way

Copyright (C) 2026 marco-en

The Social is free software: you can redistribute it and/or modify it under the terms of
the GNU Affero General Public License as published by the Free Software Foundation, either
version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE).

In short: anyone may use, study, change and share The Social, but whoever distributes a
modified version, or runs one as a service that others use over a network, must make its
source code available under the same license. The AGPL closes the loophole that lets a
company take free software, run it as a service and keep its changes — the exact move that
turns an open project into somebody's platform. Nobody gets to take this private.
