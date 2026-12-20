# The Social — Seed peer

Status: built, not yet deployed · Last updated: 2026-12-20

Built in [seed/](../seed/), with the deployment runbook in
[seed/README.md](../seed/README.md); nothing in `src/` was changed. §10 lists what the app
could later do to help, none of it needed to start.

A **seed** is an ordinary peer of The Social that never closes its tab: the real app, in a headless
Chromium on a VPS, driven by a small Node script. It exists for one reason — a network
with nobody online shows a newcomer an empty feed, and no first user ever has a reason to
come back. The seed is the peer that is always there to hand them the network.

It is deliberately *not* a server. It gets no API, no privileged frame, no write access to
anyone's log; it speaks the same protocol as a phone in a pocket (DESIGN.md §7) and the rest
of the network cannot tell it apart from one, except that it is always up. Nothing in
`src/` needs to know it exists — stage 1 below runs against the deployed app at
<https://thesocial.website/> with **zero changes to the app**.

---

## 1. What it buys, and what it does not

Open replication (v1) is what makes this work at all: every peer sends
`hello { all: true }` and so asks for *every log the other side holds*
([swarm.js:205](../src/net/swarm.js#L205), DESIGN.md §7.1). A seed that has been up for a
week therefore holds every log it has heard of, and announces all of them in its `have`
clock. A lone newcomer joins the global room, meets the seed, and receives the whole
network in one handshake.

| It does | It does not |
|---------|-------------|
| Give a lone newcomer a non-empty feed, from one connection | Guarantee an archive: it holds only what it heard while up (a log nobody ever brought it is not there) |
| Keep posts reachable while their authors are offline | Replace the author for **zoom-size** images: those are only ever fetched on zoom, never prefetched (§7.2), so the seed won't hold them |
| Relay between two peers that can each reach it but not each other — gossip forwards every new message to all other peers (§7) | Act as a TURN relay. A symmetric-NAT pair still can't open a direct channel; they get data through the seed instead, which is the designed fallback (§5) |
| Carry DM ciphertext like any peer, unable to read a word of it (hidden recipients + ratchet, MESSAGING.md) | Help a conversation whose both parties are offline — there is nothing to carry yet |
| Make per-author rooms non-empty for the authors it follows (§6) | Make *every* author findable by room: the room budget is 24 (§5 below) |
| Run the exact code users run, so its bugs are their bugs | Have any authority: it cannot forge, edit or censor a signed message |

**It is not a moderation point.** Open replication means the seed stores and serves
anything validly signed that reaches it, images included, on a disk the operator is
responsible for. §8 gives the dials that bound this; the block list (DESIGN.md §7.1,
not built) is what will eventually make it a choice.

## 2. Why a browser, and why puppeteer

`src/core` and `src/net` are plain ES modules with no dependencies, so a native Node peer
looks tempting. It is the wrong trade here:

- **No WebRTC in Node.** It would need `node-datachannel` or `werift` behind a
  `Peer`-shaped adapter — a second transport implementation, native, on the critical path.
- **No IndexedDB.** `MemoryBackend` loses everything on restart, so a seed needs a new
  filesystem backend — a third storage backend to keep in step with
  [idb-backend.js](../src/core/idb-backend.js) and its five schema versions.
- **Divergence is the real cost.** A Node peer is a *different implementation* of the
  thing users run. Its handshake bugs would be invisible to `npm run test:browser` and to
  every user, which is the opposite of what a seed is for.

Running the deployed app in Chromium costs ~400 MB of RAM and buys exact fidelity: when a
release changes the protocol, the seed is already running that release the moment it
reloads. Puppeteer rather than the dependency-free CDP client in
[scripts/lib/chrome.js](../scripts/lib/chrome.js), because a seed is unattended where a
test is watched, and it wants three things that client does not have: a permission grant
for durable storage (`overridePermissions`, the difference between an archive and a cache),
a `disconnected` event so a dead browser becomes an exit rather than a hang, and a
maintained browser download for a box with no Chromium of its own. It lives in its own
package (§6) so the app keeps its zero-dependency install and nobody downloads a Chromium
to run `npm test`.

## 3. Shape

```
                 VPS (1 vCPU, 2 GB, 20 GB), as an ordinary user
  ┌─────────────────────────────────────────────────────────────┐
  │  systemctl --user: wisp-seed.service   (Restart=always)     │
  │    └── node seed.js [--env seed.env]        the driver      │
  │          │ CDP (127.0.0.1, ephemeral port)                  │
  │          └── Chromium --headless=new                        │
  │                --user-data-dir=~/.wisp-seed/chrome          │
  │                └── one tab:                                 │
  │                    thesocial.website/?profile=seed          │
  │                      · identity + logs in IndexedDB         │
  │                      · WebRTC to peers                      │
  │                      · wss:// to public trackers            │
  └─────────────────────────────────────────────────────────────┘
```

**Nothing here is privileged**, and nothing lives outside the operator's home: the
browser (puppeteer installs one under `~/.cache`), its profile, the configuration file and
the service unit are all theirs, managed with `systemctl --user`. Root would buy a seed
nothing — it makes outbound connections and writes one directory — and asking for it would
make a peer look like infrastructure, which is the opposite of the point.

The driver owns the *lifecycle*; the page owns the *protocol*. The driver never reaches
into the services: it clicks what a person would click. Two consequences worth stating
plainly — the driver depends on class names in the UI (§7), and anything the UI cannot do,
the seed cannot do either (§9).

### The driver's loop

Once, at startup:

1. **Launch Chromium** with the persistent profile, and grant the origin
   `persistent-storage` so the app's `navigator.storage.persist()` succeeds — without it
   the whole archive, identity included, is evictable under disk pressure.
2. **Open one page** at `…/wisp/?profile=seed&lang=en#/home` (query *before* the hash).
   `lang=en` only so any error text in the log is readable; every selector is a class name.
   Ready = `.composer textarea`; a `.fatal` card instead means a boot failure (§9), logged
   with its text.
3. **Onboard, or reconcile.** If `.profile-form.welcome input[name=name]` is there, fill
   the configured name and bio and submit: the identity exists from then on and the form
   never appears again. Otherwise compare the published name and bio on `#/me` with the
   configuration and save only if they differ, so changing `WISP_NAME` and restarting is
   enough, and restarting without changing anything publishes nothing.
4. **Settle the settings.** On `#/network`: `input[name=internet]` on,
   `input[name=rooms]` on, `input[name=local]` off,
   `input[name=imagePrefetch][value=…]` per §4, and
   `input[name=videoPrefetch][value=never]` in both configurations — each clicked only when
   it is wrong, because each click writes a settings record.

Then, every minute:

5. **Follow** (§4), bounded to eight new follows per cycle.
6. **Report health** (§7) as one JSON line on stdout, from `#/network`, where the page
   then rests: the counts are read off that page, and resting there also means no feed is
   rendered and no image is fetched for a screen nobody is looking at.
7. **Reload daily, exit weekly.** A reload picks up a new release of the app and sheds the
   heap. The weekly restart is an `exit 0` for systemd to act on, rather than code that
   tries to tidy a browser that has been up for a week.

Nothing in the loop is clever, and that is the point: every step is a no-op when the last
one left the page in the right state, so a crash at any point costs a minute. The same
goes for failure — the driver logs and exits rather than repairing itself, because
`Restart=always` is better at that than anything it could do (§9).

## 4. Follows: why a seed should have a social graph

A seed with **no follows at all** still replicates every log it hears and still serves a
newcomer the whole network, because of `all: true`. Following buys two specific things:

- **Rooms.** [Rooms](../src/net/rooms.js) desires a room for each *followed* author (§6
  priority 3). An author whose room the seed sits in is findable by anyone who opens their
  profile, without going through the global room first.
- **Images that last.** [blobs.js](../src/core/blobs.js) keeps images of *me and people I
  follow* for good, and treats everything else as a 100 MB LRU cache. Prefetching
  (`Images: Always`) only pulls display versions of followed authors' posts. So a seed that
  follows nobody holds roughly no images, and an offline author's pictures stay offline.

**Video is `Never` in both** ([DESIGN.md](DESIGN.md) §7.4). A poster is an image and comes
with the images; the clips themselves do not, at any follow count. The arithmetic says so —
a minute of video is ten megabytes against a picture's two hundred kilobytes, so an archive
that held clips would be a video host wearing a seed's clothes — and so does the point of
the thing: a seed holding video is a content delivery network in all but name, which is the
shape this project exists to avoid. That belongs to an operator who decides it on purpose,
not to a default.

Two configurations follow, and the choice is an operator's, not a default:

| | **Relay** | **Archive** (recommended to kick-start) |
|---|---|---|
| Follows | none | everyone it learns of |
| `Images` | Never | Always |
| `Videos` | Never | Never |
| Holds | every log's text | text + display-size images of followed authors |
| Disk after 1 000 posts | a few MB | a few hundred MB |
| Operator holds | other people's text | other people's text and pictures (§8) |

**How it follows, with no app change.** The People page (`#/people`) lists everyone the
seed knows of as a person — anyone with a profile, a post, or a follow of the seed's own
(`views.knownAuthors()`; a page load's log, and another seed's, are neither listed nor
followed, DESIGN.md §3) — each row carrying a `.follow` button whose class
becomes `.follow.on` once followed — a state the driver can read without reading any
language's text. So: click the first `.follow:not(.on)` on the page, repeatedly, a handful
per cycle — never a `.follow.on`, which would *unfollow*. Re-querying each time is not
pedantry: the list sorts the people you follow first and re-sorts after every click.

For the ids in `WISP_FOLLOW`, which the seed may never have heard of, the driver goes to
`#/u/<id>` instead. That page renders the same button for any valid id, whether or not
anything of that author has arrived, and its `on` class says whether the follow already
exists — which is what keeps a cycle from writing a duplicate follow every minute. (The
`.follow-form` on `#/people` would also publish the follow, but it cannot tell us that.)
Opening the profile has a second, welcome effect: it puts that author's room on the
on-demand list for ten minutes (§6), so the seed starts looking for them at once.

**The budget bites at 24.** Follow more than `DEFAULT_ROOM_BUDGET` authors and the extra
rooms simply aren't joined; those logs still replicate by gossip, so nothing breaks, but
the seed stops being *findable* for them. Fine while the network is small, which is exactly
when a seed matters. §10 is the change that lifts it.

**The cost.** The seed's follows are public messages, and its room memberships tell the
trackers that this IP is interested in these authors (§6, privacy trade-off). For a seed
this is not a leak but a description: it is interested in everyone, it says so, and it has
no privacy to lose. Its profile bio should say what it is — `.profile-form input[name=name]`
and `[name=bio]` on `#/me` — so nobody takes it for a person who never speaks.

## 5. Budgets, and what a seed is allowed to spend

Everything here is the app's own default, unchanged, which is the main argument for stage 1
being enough:

| Limit | Value | Where |
|---|---|---|
| Live connections | ≤ 30 | `Network.maxPeers` |
| Global-room target | 8 | `DEFAULT_GLOBAL_TARGET` |
| Per-author-room target | 2 | `DEFAULT_ROOM_TARGET` |
| Author rooms | 24 | `DEFAULT_ROOM_BUDGET` |
| Announce cadence | tracker `interval`, clamped 30–120 s | DESIGN.md §5 |
| Image cache (unfollowed) | 100 MB LRU | `DEFAULT_CACHE_BYTES` |

A seed at full stretch is 30 WebRTC connections and a few WebSockets: a rounding error on
any VPS. The expensive part of this deployment is Chromium, not The Social.

**Firewall.** Nothing needs opening inbound: the trackers are outbound `wss://`, WebRTC is
hole-punched, and a stateful firewall's `RELATED,ESTABLISHED` rule is what lets the replies
back — exactly as on a phone behind a router. But there is one case where a public box can
do what no phone can, short of running a relay (§5): a peer behind **symmetric NAT** cannot
hole-punch with a firewalled seed, because its packets arrive from a port the seed never
learns and are dropped before ICE sees them. Such a peer normally still gets everything
through multi-hop gossip — except when the seed is the *only* peer online, which is the
case a seed exists for. Allowing inbound UDP on the ephemeral range therefore buys the seed
the ~10–20% of newcomers it would otherwise meet only through someone else
(seed/README.md §1, "The firewall").

## 6. Files

```
seed/
  package.json          puppeteer, nothing else; not part of the app's install
  seed.js               the driver (§3): launch, onboard, settle, follow, health
  config.js             --env and the WISP_* variables, with defaults and checks
  smoke.js              does the driver still fit the app? dist/ + mock tracker
  scenario.js           does a seed do what it is for? three browsers, one minute
  seed.env.example      every variable, commented out, to copy to seed.env
  README.md             the deploy runbook
  deploy/wisp-seed.service    a systemd *user* unit
```

Configuration is `WISP_*` variables, which normally come from a file: `seed.env` beside
`seed.js`, or `--env <file>`, read with Node's own `process.loadEnvFile`. A variable
already set in the environment overrides the file, which is Node's rule and the useful way
round: a seed is configured by a file it owns, and tried differently for one run with
`WISP_MODE=relay node seed.js`. No `EnvironmentFile=`, no `/etc`, nothing a seed needs
root to read.

| Variable | Default | Meaning |
|---|---|---|
| `WISP_URL` | `https://thesocial.website/` | The app to run. A local `dist/` for a dry run |
| `WISP_PROFILE` | `seed` | `?profile=`: database and identity name |
| `WISP_NAME` | `The Social — Seed` | Name used at onboarding |
| `WISP_BIO` | (a sentence saying what it is) | Published once |
| `WISP_DATA_DIR` | `~/.wisp-seed` | Chromium profile; **this is the identity**. Keeps the old name on purpose (RENAME.md §7) |
| `WISP_MODE` | `archive` | `archive` or `relay` (§4) |
| `WISP_IMAGES` | from the mode | `always` \| `unmetered` \| `never` |
| `WISP_FOLLOW` | — | Comma-separated author ids to follow at any cost |
| `WISP_AUTOFOLLOW` | on in archive mode | Follow everyone the People page lists |
| `WISP_FOLLOW_MAX` | `24` | Stop auto-following past this many (the room budget) |
| `WISP_RELOAD_HOURS` | `24` | Page reload; picks up new releases. 0 to never |
| `WISP_RESTART_HOURS` | `168` | Exit for systemd to restart. 0 to never |
| `WISP_INTERVAL_SECONDS` | `60` | Between cycles: follow, then report health |
| `WISP_CHROME` | puppeteer's own | `executablePath`: the system Chromium instead of the downloaded one |
| `WISP_TRACKERS` | — | `?trackers=`: exactly these. Development and the smoke test |
| `WISP_NO_SANDBOX` | off | Run Chromium with no sandbox (Ubuntu 23.10+, unless the browser is granted user namespaces) |

A bad value stops the process at once rather than halfway through onboarding: a seed is
unattended, and a typo in an author id would otherwise be a follow that silently never
happens.

### Where Chromium comes from, and why there is no Dockerfile

One Node process and one browser on one box, with one operator. A `systemctl --user`
service already gives `Restart=always`, `MemoryMax=` and the journal, as that operator,
with no root anywhere; a container would add a layer between them and `journalctl` and
three new ways to lose the identity — a volume that wasn't persisted, a `/dev/shm` too
small for Chromium's renderer, and Chrome's sandbox needing `--cap-add=SYS_ADMIN` or being
switched off. It would also want a daemon that does run as root, to isolate a process that
needs no isolating. Use a container only if the VPS already runs everything in one; then the
image is `ghcr.io/puppeteer/puppeteer`, `--init`, `--shm-size=1g`, and `WISP_DATA_DIR` on a
named volume you back up.

The one thing Docker would have solved is Chromium's system libraries, so solve it
directly, once, in the runbook:

- **Anywhere, and the default** — `npm install`, then `npm run browser`, which puts a
  Chromium in `~/.cache/puppeteer`: no privileges, upgraded with the package. Two things
  make that a step of its own rather than a detail, and both bit on the first real
  deployment:
  - puppeteer's install script would fetch the browser, but recent npm declines a
    package's install scripts until allowed, so the failure surfaces at the seed's first
    launch instead of at install time. Hence `launch()` turning it into instructions
    rather than a stack trace (§9).
  - the download is a zip, and a minimal VPS has no `unzip`. `@puppeteer/browsers` will
    extract in process instead, if it can resolve the optional peer `yauzl` — so this
    package depends on `yauzl` itself, and needs no `unzip` and no root. That only works
    for the *local* CLI: `npx puppeteer browsers install chrome` fetches a copy of its own
    under `~/.npm/_npx` which cannot see this package's `node_modules`, and fails with
    "no zip archiver is available". `npm run browser` is the form that works.
- **A browser the box already has** — `PUPPETEER_SKIP_DOWNLOAD=1 npm install` plus
  `WISP_CHROME`. On Debian, `apt install chromium` is a proper package with its
  dependencies (`/usr/bin/chromium`). On Ubuntu, Google Chrome's own `.deb`
  (`/usr/bin/google-chrome-stable`), because Ubuntu's `chromium` is a snap and a confined
  browser cannot open a `--user-data-dir` outside the user's home — it fails in a way that
  looks like a bug in The Social.
- **If it won't start**, it is missing system libraries, which puppeteer's troubleshooting
  page lists (`libnss3`, `libatk-bridge2.0-0`, `libgbm1`, `libxkbcommon0`,
  `libpango-1.0-0`, `libasound2`…) — the only line in the runbook that really wants
  `sudo`, and it wants it once.
- **If it starts and dies with "No usable sandbox"**, the box forbids unprivileged user
  namespaces, which is where Chromium's sandbox comes from (Ubuntu 23.10+, AppArmor). The
  seed does not quietly add `--no-sandbox`: the sandbox is what contains a bug in the code
  that decodes a stranger's image, so dropping it is the operator's decision, taken by
  setting `WISP_NO_SANDBOX=1`. The alternative keeps it — an AppArmor profile granting
  `userns` to that one binary, in seed/README.md §1 — and is worth the one `sudo` on a box
  that will run for months.

## 7. Operating it

**Health**, one JSON line a minute to stdout, hence to journald:

```json
{"t":"2026-12-11T09:14:02Z","event":"health","up":86400,"peers":6,"trackers":[3,4],
 "rooms":9,"messages":812,"storageMB":94,"heapMB":210}
```

Everything in it is readable from the page the driver already has open, which is why
`#/network` is where it rests between cycles:

| Signal | How |
|---|---|
| Trackers connected / known | `#/network`: `.status-list.trackers .dot.open` vs `li` |
| Author rooms | `.status-list.rooms li[data-author]` |
| Peers | `.status-list.peers li`, with `.status-list:not(.trackers):not(.rooms) li` beside it for app versions from before that class existed — the deployed one, until it is built again |
| Messages held, from anyone | `indexedDB.open('p2p-social/seed')`, count `messages` (as [test-live.js](../scripts/test-live.js) reads the tracker book) |
| Disk | `navigator.storage.estimate()`, which needs no parsing of a localized string |
| Heap | `performance.memory.usedJSHeapSize` |

**Alert on**: `peers === 0` for 10 minutes, `trackers[0] === 0` for 10 minutes, `messages`
flat for 24 h while `peers > 0`, `heapMB` past 1 200, or the driver restarting more than
three times an hour. The first two are the ones that mean the seed is not doing its job.

**Back up `WISP_DATA_DIR`.** It holds the only copy of the seed's identity and of
everything it has collected that nobody else still has. `systemctl stop`, `tar`, start —
weekly is plenty, and it is also the only way to move the seed to another box without the
network seeing a brand-new stranger. Optionally the app's own encrypted backup
(`.backup-open` on `#/me`, download intercepted by the driver) gives a portable,
password-protected copy; it is a nice-to-have, not the mechanism.

**The selector contract.** The driver depends on the same class names the browser tests
do — a contract the README already states ("keep those when changing markup"). The
selectors it uses are exactly: `.profile-form.welcome input[name=name]` and `[name=bio]`,
`.profile-form button[type=submit]`, `.composer textarea`, `.fatal`,
`input[name=internet|rooms|local]`, `input[name=imagePrefetch][value=…]`,
`.person .follow`, `.people .follow:not(.on)`, `.follow-form`, `.status-list.trackers`,
`.status-list.rooms li[data-author]`. Fields are set with the native-setter trick from
[scripts/lib/chrome.js](../scripts/lib/chrome.js), because React ignores `el.value = x`,
and everything is clicked through the element rather than at a point on the screen: the
switches are invisible inputs and a follow button is often below the fold.

`seed/smoke.js` runs the whole driver against a freshly built `dist/` with
[the mock tracker](../scripts/lib/mock-tracker.js), in a throwaway profile, and checks
seven things: it onboards, publishes the configured name and bio, settles the four
settings, follows a configured id **exactly once** (a second pass must find it followed, or
the seed would write a duplicate follow every minute), reads the people list **without
unfollowing anyone** (the same button toggles both ways, so a wrong selector would undo a
follow every cycle), reports health with the tracker connected, and comes back from a
restart with its identity and its archive and nothing republished. So a UI change breaks a
test on a laptop instead of a seed on a VPS at 3 a.m. It touches no public tracker and
belongs in CI.

`seed/scenario.js` (`npm run scenario`) checks the claim rather than the plumbing: Alice
posts and leaves, Bob arrives alone, and Bob must see her post with nothing online but the
seed — which is exactly what is false when no seed is running. Three separate browsers, so
none can meet over BroadcastChannel, the mock tracker again, and the seed started as its
own process the way the service starts it. It passes in about a minute, Bob seeing her post
under a second after opening the feed, and it is the only test that exercises the loop's
auto-follow for real.

Neither of them proves the protocol works, and neither should: the seed adds no protocol
code, so that stays the app's own `npm test`, `test:browser` and `test:live`. That is the
fidelity argument of §2 collecting its dividend — there is no second implementation to
test.

## 8. What the operator is signing up for

- **The disk holds other people's content**, unencrypted and unmoderated, because that is
  what replication is. In `relay` mode that is text; in `archive` mode, pictures too. The
  dials are `WISP_MODE` and, bluntly, which authors the seed follows.
- **The box holds a private key** — the seed's own. Stolen, it lets someone speak as the
  seed and read DMs *sent to the seed* from that point (the ratchet means not the earlier
  ones, MESSAGING.md stage B). It cannot touch anyone else's log: every message is signed.
  So: an ordinary user (the seed never needs more), `UMask=0077` on the service so the data
  directory stays that user's, no SSH agent forwarding, and treat the box as one that will
  eventually be rooted. Running unprivileged is not only hygiene here — a seed that needed
  root would be a worse seed, because fewer people would run one.
- **Other people's DMs pass through it as ciphertext** it cannot read, now and
  retroactively. Worth saying out loud because it is the question everyone asks about a
  node like this.
- **The trackers see its IP** and every room it joins, as with any peer.
- **AGPL §13.** The seed is a modified/extended deployment of The Social being run for others to
  use over a network. Keeping `seed/` in this repository, which is public, is what keeps
  that obligation satisfied without further thought.
- **Not a single point of failure, if there are two.** Two seeds, different providers,
  different `WISP_PROFILE`s, bootstrapped to follow each other: then a reboot, a provider
  outage or a bad release leaves one standing. One seed is still infinitely better than
  none, but plan for the second early, and ideally not on the same box — a shared IP gives
  the trackers no diversity at all.

## 9. Failure modes

| Case | Behaviour | Handling |
|---|---|---|
| No browser installed, or `WISP_CHROME` wrong | Nothing starts | Plain-text instructions (`npm run browser`) and exit 1, not a stack trace: it is a box missing one command |
| Chromium gets no sandbox (Ubuntu 23.10+) | Nothing starts | Plain-text instructions and exit 1: the AppArmor profile that keeps the sandbox, or `WISP_NO_SANDBOX=1`, never chosen silently |
| Chromium crashes or is killed | The driver's `disconnected` fires | Log `fatal`, exit 1, systemd starts a clean browser; the identity is in the profile dir |
| Driver crashes | systemd `Restart=always` | A fresh browser on the same profile dir, ten seconds later |
| Page boot fails (`.fatal`) | No services at all | Its text goes in the log, then exit 1 — a boot failure is a bad deploy or a broken box, not something to retry silently |
| Two tabs for one profile | The second takes the profile over, the first goes to standby and stops seeding | Cannot happen: the driver uses the browser's one existing page and never opens a second |
| Browser storage eviction | Logs silently gone | `overridePermissions(origin, ['persistent-storage'])` at launch, so `navigator.storage.persist()` is granted; keep the disk under ~60% full, since quota is a share of what's free |
| Memory creep | Heap grows with the archive | Daily reload, weekly restart, `MemoryMax=1500M` as the backstop |
| All trackers down | No discovery; invites and existing peers still work | Nothing to do: the tracker book has a reserve learned from peers (§5.1) |
| A new release changes the protocol | Mismatched `v` closes connections | The daily reload *is* the upgrade path; deploy, then confirm `peers > 0` within a day |
| Disk full | IndexedDB writes fail | Alert on free space; `archive` mode is the one that grows |
| Abuse: a peer floods a log | Signed garbage, cheap to store | Per-room caps and usefulness eviction (§6); the real answer is rate limits, milestone 6 |

## 10. Later, if the network grows

Each of these is a change to the app, and none is needed to start:

1. ~~**A class on the peers list**~~ — done: `<StatusList className="peers">` in
   [StatusCards.jsx](../src/ui/pages/network/StatusCards.jsx), one line, matching the
   convention the browser tests already rely on. It was the one brittle selector in §7.
   It reaches the seed when the app is next deployed, which is why the driver reads both.
2. **Budget overrides for a seed.** `Rooms` already takes `budget`, `Network` already takes
   `maxPeers` and `globalTarget`; only [bootstrap.js](../src/bootstrap.js) hard-codes the
   defaults. Reading `?rooms=`/`?peers=` there (clamped, and no-ops for normal users) would
   let a seed sit in 64 rooms and 60 connections. Cost: announces scale with rooms ×
   trackers, so it is a real decision, not a free one.
3. **A seed that needs no follows.** A room-selection reason "every author I hold", behind
   the same flag, gives the discoverability of §4 without the seed having opinions in the
   social graph. This is the clean version of what following-everyone approximates.
4. **A UI-less page**, like [test/e2e/image-peer.html](../test/e2e/image-peer.html): the
   same core and net modules, no React, no rendering. Cuts RAM substantially and removes
   the selector contract entirely — the driver would talk to a small exposed API instead.
   It gives up the fidelity argument of §2, so it is worth it only once the seed's cost
   actually hurts.
5. **A TURN relay on the same VPS** (coturn, `turns:` on 443). Unrelated to the seed, but
   it is the other thing a box in a datacentre can do for this network that no phone can
   (§5) — and each user still has to paste it in themselves, by design.
