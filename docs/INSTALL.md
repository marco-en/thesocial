# Installing: the home screen and offline

Status: draft · Last updated: 2026-12-22

The app can be installed. On Android the browser offers it; on an iPhone it is Share →
*Add to Home Screen*. What you get is an icon that opens The Social with no browser
chrome around it, that starts **with no network at all**, and that — on Safari, where the
browser otherwise deletes a site's storage after a week of no taps — keeps what it holds
(§8).

This is [DESIGN.md §13](DESIGN.md#13-roadmap)'s last milestone, the "PWA/offline" half of
it. One piece of [NOTIFICATIONS.md](NOTIFICATIONS.md) is here and belongs to an installed
copy: the **count on the icon** (`navigator.setAppBadge`), which needs no permission, no
push service and no network, and which stays on the icon after the app is closed. What is
not here is being *woken* while it is closed — the push half, which that document argues
needs no backend we would have to operate, because the push service is the vendor's and a
peer's browser can post to one directly.

Three files do the whole of it:

| File | What it is |
|------|------------|
| [`public/manifest.webmanifest`](../public/manifest.webmanifest) | the name, the icons, the colours, and `display: standalone` — what makes a browser offer the install at all |
| [`src/sw.js`](../src/sw.js) | the service worker: a template, filled in by the build with the list of files one build consists of |
| [`scripts/make-icons.js`](../scripts/make-icons.js) | draws the icons, so no binary asset in this repository is unexplained |

Plus the lines that wire them in: the `<link rel="manifest">` and the Apple-only tags in
[`index.html`](../index.html), the registration in
[`src/register-sw.js`](../src/register-sw.js), the `serviceWorker()` plugin in
[`vite.config.js`](../vite.config.js), and two CSP directives (§5).

---

## 1. Why this is not a small thing for *this* app

For most sites, offline is a courtesy. Here it is closer to the point. The app has no
backend (DESIGN.md §1): the only thing the network is needed for is **fetching the app
itself** and finding peers. Cached, the app is a local program that happens to be written
in HTML — it opens, reads its own IndexedDB, shows your posts and your conversations, and
lets you write, with the host unreachable or gone for good.

That is also the honest answer to "what happens when thesocial.website disappears": people
who installed it keep the copy they have. A seeded link still renders (DESIGN.md §4.4),
a backup still restores, and the network is unaffected, because the host was never part of
it. The domain is where to find this copy, not where the network lives — and an installed
copy makes that literally true rather than just arguable.

## 2. The manifest

Nothing in it is absolute:

```json
"start_url": "./",
"scope": "./",
"icons": [{ "src": "./icons/icon-192.png", … }]
```

Every field in a manifest resolves against **the manifest's own URL**, so relative paths
keep the property that `dist/` runs from any path (`base: './'` in the Vite config — the
browser tests serve the built app at `/dist/`). An absolute `/` would work on the live
site and silently break everywhere else. There is deliberately **no `id`**: `id` resolves
against the *origin*, not the manifest, and its default — the `start_url` — is already
right.

**The icons** (`public/icons/`) are generated, not drawn by hand, by `npm run icons`.
The mark is three peers joined to each other and to nothing else: no hub, because there is
no server in the middle of this network. There are four sizes and two purposes:

- **192 and 512, purpose `any`** — the two Chrome insists on before it will install anything.
- **512, purpose `maskable`** — Android crops an icon to whatever shape the launcher uses,
  and only the inner 80% of the width survives it. This one is drawn smaller so the crop
  takes background and not the mark.
- **180, `apple-touch-icon`** — iOS reads none of the manifest's icons for the home
  screen. This is the one it takes, and it rounds the corners itself.
- **32**, the tab favicon, which was `data:,` until there was an icon to put there.

The generated files are **committed**. The CI build only runs `npm run build`, which copies
`public/` verbatim, so nothing regenerates them at deploy time.

The same mark, the same rasteriser and a small drawn alphabet
([`scripts/lib/`](../scripts/lib/)) also make `public/social-preview.png`, the card a link
to the app shows when it is pasted into a chat — `npm run social-image`, and
[DESIGN.md §4.4](DESIGN.md#44-links-to-a-post) for why that card can only ever be generic.

**`background_color` is the one unhappy compromise.** It paints the splash screen between
tapping the icon and the first frame, and a manifest can carry exactly one — no media
queries, no second value for dark mode. The app follows the system scheme, so one of the
two schemes gets a flash of the wrong colour. It is set to the light theme's paper. The
address and status bars, which *can* vary, do: `index.html` carries one
`<meta name="theme-color">` per scheme, and those win where they are understood.

## 3. The service worker

`src/sw.js` is a template with two tokens in it. At `closeBundle` — the last hook of the
build — the `serviceWorker()` plugin reads the finished `dist/` **from disk**, not from the
Rollup bundle, and writes `dist/sw.js` with the real file list and a hash naming the build.
From disk because half of what has to be precached (the icons, the manifest, `about.html`)
never enters the bundle: Vite copies `public/` verbatim, and when it does that relative to
the earlier hooks is not ours to rely on. Reading the directory once the build is over
cannot be wrong about what the build produced.

The hash is over the file list *and* the worker's own source. The names in `assets/` are
already content hashes, so an unchanged rebuild produces the same cache name and nobody
re-downloads the app; editing `src/sw.js` counts as a new build.

Four rules, and the reasons are the design:

**One cache per build.** `the-social/<hash>` holds exactly the files of one build and
nothing else. There is no opportunistic caching of whatever happens to be fetched, so the
cache can never end up holding half of build A and half of build B — the failure that
makes an app shell load an `index.html` pointing at assets that no longer exist. `install`
uses `cache.addAll`, which is all-or-nothing: a single failed file leaves the previous
worker in place rather than installing half an app.

One file of a build is deliberately left out of that install and fetched only if it is
ever wanted: the video encoder, `assets/video-encoder-*`, about 200 kB gzipped against an
app of some 300 ([DESIGN.md](DESIGN.md) §4.6.1). Only somebody importing a video file
needs it — recording one does not — so it is fetched the first time it is asked for and
kept in that same build's cache from then on. The property above is kept rather than bent:
the list of such files is fixed when the build is written (`DEFERRED` in `dist/sw.js`), so
a name that is not on it is still never kept, and what the cache holds is still one
build's files and nothing else.

**The worker never claims a page; the page takes the worker.** Claiming would swap the
cache under a running page, and that is not hypothetical here: the language catalogues and
the image viewer are lazily loaded `import()` chunks fetched *during* a session, so a page
that started on build A would ask for a chunk of build A and be handed build B's cache,
which does not have it. So a new worker installs in the background and waits — and
[`src/register-sw.js`](../src/register-sw.js) is what takes it out of waiting, with the
`skip-waiting` message, at the one moment that is safe: when the page is about to reload
itself into the new build. The claim and the reload are the same gesture, so nothing ever
runs on a cache that is not its own. See §4.

**A 404 stays a 404.** The worker answers navigations from the cache only for documents it
actually precached — the app itself, and `about.html`. It does not fall back to
`index.html` for unknown paths. The host is configured the same way
(`not_found_handling: "none"` in [wrangler.jsonc](../wrangler.jsonc), which is a deliberate
decision recorded there and in DESIGN.md §4.4), and a worker that quietly turned every 404
into the app would undo that decision **for installed users only** — the people least
likely to notice or report it.

**`trackers.json` is never part of a build.** The tracker list is read at start and every
6 hours, and a tracker stays in use for 30 days after it leaves the list (DESIGN.md §5.1),
so an edit to it has to reach clients promptly. The worker fetches it from the network
first and keeps the answer only as a fallback for a start with no network. Even that
fallback is a convenience: `DEFAULT_TRACKERS` is compiled into the bundle, so a first
offline start has a list regardless.

Everything else the worker leaves alone: non-`GET`, cross-origin, and anything outside its
own scope go to the browser untouched. It is the one piece of this app sitting between it
and the network, and it is written to get out of the way.

**In development there is no worker.** The build writes it, so `npm start` has no `sw.js`
and `registerServiceWorker()` returns early on `import.meta.env.PROD`. Offline start is the
one thing the dev server cannot show you; `npm run build && npm run preview` can.

## 4. How a new build reaches a running app

Left to the browser alone it often doesn't, and that is worth stating plainly because the
symptom is a lie: **a reload is not enough.** A waiting worker is activated when the
registration has no controlled client left, and reloading is never that moment — the
replacement page is created before the old one is torn down, so the registration always has
a client. Meanwhile the old worker answers the navigation from the old build's cache. The
page the person reloaded into is the one they were already on, the console says nothing,
and for a tab that is kept open or an app that is never fully quit, "the next time it is
closed" can be weeks.

So the page drives the swap, on one rule:

> A new build is taken the moment it is ready, **unless the person has already touched this
> page.**

Untouched, a reload costs nothing: nothing has been typed, nothing is open, and the app
comes back on the same hash route. Touched — the first `pointerdown`, `keydown` or
`touchstart` — a reload costs a draft, because `Composer` keeps its text, its picked
mentions and its attached images in memory for the page's lifetime
([`usePersistentState.js`](../src/ui/state/usePersistentState.js)). There the new build
goes on waiting, and the *next* load takes it; by then it is already installed, so that
load swaps within milliseconds.

What that looks like after a deploy is one press of reload: the page comes back on the old
build, the update check finds the new worker, it installs, the page takes it and reloads
itself. Two loads, one gesture.

The rest is plumbing, all of it in [`src/register-sw.js`](../src/register-sw.js):

- **`controllerchange` → `location.reload()`**, once, and only if the page *had* a
  controller to begin with — a first install has no old build to replace and must not
  reload anybody.
- **Update checks**: once per load (a navigation triggers one anyway, so this matters only
  when the load that registered the worker is the one that can't be checked), every 30
  minutes, and whenever a backgrounded tab comes back to the front and the last check is
  more than 5 minutes old. An installed app is resumed far more often than it is reloaded.
- **A loop guard**: at most two swaps per tab per minute, in `sessionStorage`. A reload loop
  would be total — the app would never finish starting — so it is capped rather than
  trusted. Where `sessionStorage` is refused, updates win over the net: the guard is a
  safety net, not the mechanism.

## 5. The two CSP directives

The policy is `default-src 'none'` and is written twice — a `<meta>` tag for anyone serving
`dist/` from a host that sends no headers, and a header in
[`public/_headers`](../public/_headers) for the live site. Both needed three additions, and
all three are the kind of failure that is invisible:

- **`manifest-src 'self'`** — without it the manifest falls back to `default-src 'none'`,
  the browser refuses to fetch it, the page carries on working perfectly, and the app
  simply cannot be installed.
- **`worker-src 'self'`** — the service worker and the image worker would fall back
  through `child-src` to `script-src 'self'`, which allows them, but that fallback chain
  has differed between browsers and a worker that fails to register fails silently. It is
  also the directive the video encoder has to be served around: mediabunny builds its
  workers out of `blob:` URLs, which this refuses, and the refusal arrives as
  `Color/alpha merge worker error` in the middle of a conversion that was going fine — on
  the built site only, since the dev server sends no policy. The library ships a standalone
  worker bundle for this, and the app points it at a copy served from this origin
  ([DESIGN.md](DESIGN.md) §4.6.1), so the policy stays as it is.
- **`media-src blob:`** — a played video is an object URL for a file joined out of blobs
  this device holds ([DESIGN.md](DESIGN.md) §4.5). Images have `img-src` and go on working,
  so the page looks entirely healthy while every `<video>` fails with *"Media load rejected
  by URL safety check"* — which is a message about CSP and reads like one about the file.
  Only the end-to-end scenario, which plays a real recorded clip, catches it.

`test/pwa.test.js` holds the two copies to each other, directive for directive, since
`public/_headers` warns that tightening one alone breaks the live site while every local
check still passes.

### The Permissions-Policy, which has the same problem

`public/_headers` also sends a `Permissions-Policy`, and it is worth its own paragraph
because it failed in exactly the way this section is about. It read
`camera=(), microphone=()`, which looks like a sensible default and is not: an empty
allowlist denies a feature to the page's **own** origin, not only to frames it embeds. The
recorder ([DESIGN.md](DESIGN.md) §4.6) then fails in the one way that looks like a bug in
the app — `getUserMedia` rejects with `NotAllowedError` *before any prompt is shown*, so
the person is told the camera was refused by somebody who was never asked. It is
`camera=(self), microphone=(self)` now, and `test/pwa.test.js` checks it, because nothing
else can: neither the dev server nor `npm run preview` sends the header, so the whole
local toolchain is green while the live site cannot film.

`canUseCamera()` in [`src/ui/lib/video-record.js`](../src/ui/lib/video-record.js) asks
`document.featurePolicy.allowsFeature('camera')` before offering the recorder at all, so a
deployment that does restrict the camera shows no camera button rather than one that can
only produce an error. That is the belt; the header is the braces.

## 6. Caching headers

`/sw.js` is `max-age=0, must-revalidate`. Browsers already bypass the HTTP cache when
checking for a new worker, but that is their courtesy, and a stale worker is a user stuck
on an old app with no way to notice. The manifest and the icons get a week: unlike
`assets/`, their names are fixed, so they can never be `immutable`.

## 7. What is tested

- **`test/pwa.test.js`** (Node) — the manifest has what a browser needs to offer an
  install, nothing in it ties the app to one path, every icon it promises exists at the
  size it claims, the page links what iOS reads instead of it, and the two copies of the
  CSP agree and allow both the manifest and the workers.
- **`test/e2e/update.js`** (headless Chrome, run by `npm run test:browser`) — **deploys**.
  It serves a copy of `dist/` as "build a" on a server of its own, lets the worker install
  and take control, edits that copy into "build b" behind the running app, and presses
  reload: the app must come back on build b, with build b the only cache left and the
  welcome form still rendering. Then it presses a key — a draft may now exist — publishes
  "build c", and requires the page *not* to reload under it while the new worker installs
  and waits, and the next load to take it. Against the code this section replaced, four of
  those steps fail and the app never leaves build a, which is the bug as it was reported.
- **`test/e2e/offline-start.js`** (headless Chrome, run last by `npm run test:browser`) —
  **stops the server**, opens the app again, and requires the welcome form to render: so
  `index.html`, the bundle and a language catalogue all came out of the cache. It then
  checks that exactly one build is cached, that it holds the manifest and the maskable
  icon, and that it holds neither `trackers.json` nor `_headers` nor the worker itself.

- **`test/storage-risk.test.js`** (Node) — the rule of §8.3 against real user agents:
  Safari and every iOS browser are on the timer, desktop Chrome, Edge and Firefox are not
  though they all say `Safari/`, an iPad in desktop mode is caught by its touch screen, and
  a reader is told nothing while there is nothing to lose.
- **The Safari note itself**, in `app-scenario.js`, on a page opened with an iPhone's user
  agent defined over `navigator` — headless Chrome is on no timer, so it is the only way to
  see the note at all. It checks the note appears for a browser that has just written a
  profile, that it names the deadline and the Home Screen and says the installed copy starts
  empty, that its button opens the backup dialog, and that dismissing it sticks across a
  reload.

The cache `offline-start.js` reads was filled during the ordinary app scenario that ran
before it, which is also how that test confirms registration happens on a plain visit.

## 8. Safari's 7-day cap, and the install as a storage fix

On iOS, and in Safari on the desktop, installing is not only about offline and the badge.
It is what stops the browser deleting everything the app has.

WebKit's Intelligent Tracking Prevention caps script-writeable storage: it "deletes all
cookies created in JavaScript and all other script-writeable storage after 7 days" of "no
user interaction with the website"
([Tracking Prevention in WebKit](https://webkit.org/tracking-prevention/)). The list it
gives is IndexedDB, LocalStorage, Media keys, SessionStorage, and Service Worker
registrations and cache — which is every place this app keeps anything: the stores of
DESIGN.md §9, the language key of DESIGN.md §10, and the build cache of §3 above.
Interaction means "a user click, tap, or keyboard entry", and "scrolling is not considered
user interaction", so somebody who spends a week reading their feed and tapping nothing is
on the same clock as somebody who never opened it. No other engine does this: Chrome and
Firefox evict under disk pressure, not on a timer.

For an ordinary site that costs a cache, and the server logs them in again. Here there is
no server (§1) and no copy anywhere else, so the sweep takes the root key in `meta`, the
log, the conversation plaintext in `chatMessages` — which
[MESSAGING.md](MESSAGING.md) §9 explains is the *only* copy a ratcheted message has — and
the sessions in `chatSessions`. It does not cost a cache. It costs the account, and nothing
can give it back but a backup file (DESIGN.md §3.1).

**The exemption is the Home Screen.** From the same page: "The first-party domain of home
screen web applications is exempt from ITP's 7-day cap on all script-writeable storage",
and "ITP always skips that domain in its website data removal algorithm." An installed copy
is off the timer. That is what makes §9's entry about iOS never being told the install is
worth doing a storage question rather than only a discoverability one.

### 8.1 Installing is not a migration

The mechanism behind that exemption is the thing to be careful about. WebKit keeps "the
website data of home screen web applications … isolated from Safari" — a separate counter
needs a separate store — and that store starts **empty**. Since iOS 17.2 the cookies Safari
holds are copied across on install; IndexedDB and localStorage are not.

So the icon opens an app whose database has never existed,
[`bootstrap()`](../src/bootstrap.js) calls `loadOrCreateIdentity` against it, and the branch
that runs is *create*: a second identity, a first run, an empty feed. The real one is still
in Safari's jar — unreachable from the icon, and on the 7-day clock there, because the tab
is now the thing nobody will open again. "Install it so your data is safe", followed at the
wrong moment, is how the account is lost rather than kept.

The order that works is **back up in the tab, install, then restore into the installed
copy**. The file carries the keys and the logs together, which is exactly the case
DESIGN.md §3.1 built it for.

**Not device linking** (DESIGN.md §3.2), though it looks like the neater answer. A linked
device writes its own log with its own signing key and does not hold the root key, so
linking the installed copy would leave the root key behind in the jar that expires — and
`createBackup` refuses on a device that is not the main one, so that copy could never
produce a recovery file of its own. The identity would die with the tab, slowly and
invisibly.

### 8.2 What the exemption does not cover

- **Ordinary quota eviction still applies.** The Home Screen buys an exemption from ITP's
  sweep and nothing more; a device short of disk can still evict a persisted origin. That
  is what the ceilings of DESIGN.md §9 are for, and none of this changes them.
- **The desktop is unconfirmed.** WebKit's wording is about *home screen web applications*.
  Safari's "Add to Dock" is not named on that page, and there are reports of
  `navigator.storage.persist()` resolving false for a dock-added site, so a Mac is better
  treated as a browser tab than as an installed app until Apple says otherwise.
- **`persist()` is asked for and its answer thrown away**
  ([`bootstrap.js`](../src/bootstrap.js)). WebKit grants persistence on heuristics that
  include being a Home Screen app, but reports of it resolving false where it plainly ought
  not make `false` worth nothing, so nothing reads `persisted()` and no screen shows it.
  What the app says instead is derived from facts that cannot lie: the engine, whether this
  copy is installed, and whether there is anything to lose (§8.3).

### 8.3 What the app does about it

[`src/ui/lib/storage-risk.js`](../src/ui/lib/storage-risk.js) answers one question —
`storageRisk()` — in one word, and the Backup card of `#/me`
([`Backup.jsx`](../src/ui/components/Backup.jsx)) is the only thing that asks:

| | What it means | What is shown |
|---|---|---|
| `none` | another engine, an installed copy, or a browser holding nothing of its own yet | nothing at all |
| `covered` | on the timer, but the last backup still holds everything written | a quiet note: it could be restored, and installing ends the risk instead of surviving it |
| `exposed` | on the timer, with something to lose and no backup that holds it | a warning, the Home Screen instructions, and a **Download backup** button |

Three things decide it, none of them a guess:

- **The engine.** Safari, plus *every* browser on iOS and iPadOS, because all of them are
  WebKit however they are branded — Chrome there is `CriOS` over the same engine and the
  same storage policy. `Safari/` alone would be useless (Chrome, Edge and Opera all carry
  it), so the desktop test is "says Safari, says nothing else". An iPad asking for a desktop
  site is indistinguishable from a Mac except for a touch screen, which no Mac has, so
  `Macintosh` plus touch points is read as an iPad: being wrong that way shows a note to
  somebody safe, where being wrong the other way tells an iPad nothing.
- **Whether this copy is installed**, from `display-mode: standalone` or
  `navigator.standalone` — the same question [`push.jsx`](../src/ui/state/push.jsx) asks.
  A page a Freenet node is serving counts as installed here, which is literally true of
  what the word means in this module: the sweep cannot reach that copy's data, because the
  browser is not holding any — it is in a delegate inside the node
  ([FREENET.md](FREENET.md) §6). Otherwise the app would warn a reader on an iPhone about
  posts at risk in a store that does not hold them.
- **Whether there is anything to lose**, from the card's own count of what this person
  wrote. A reader who signed up ten minutes ago and posted nothing is never shown any of
  this; warning them would be warning them about an empty database.

Two deliberate choices in how it reads. It sits **in the Backup card**, not over the feed:
the warning and the thing that answers it are one tap apart, and it is not an error anybody
has to read their way out of. And dismissing it is remembered **per level**, so waving away
"your backup is current" does not buy silence later, when a new post has made that backup
stale and the honest word is the louder one. The dismissal lives in `localStorage` — the
very storage this is all about — which is the right way round: a browser that carries out
the deletion forgets the dismissal too, and what comes back is a first run with nothing left
to warn anybody about.

What it still does not cover: a **linked device** (§3.2 of DESIGN.md) on the same timer is
shown nothing, because the card it would appear in is replaced by "backups are made on your
main device" — true, and no help to a device whose own log and conversations expire with it.
Its only protection is being installed, and nothing tells it so.

## 9. Not done

- **No update prompt, and none wanted.** A page somebody is typing into keeps the build it
  started on until its next load (§4). The alternative is a banner that asks them to
  reload, which is a thing to read and a thing to decide about something they did not ask
  to care about; the next load is soon enough and costs them nothing.
- **No install prompt of our own.** Chrome's `beforeinstallprompt` is not intercepted, so
  the browser's own affordance is the only one, and iOS — which has no such event — gets
  no hint that Share → *Add to Home Screen* is worth doing.
- **Push notifications are built**, and this entry stays here because the shape of them
  belongs with the worker. The push service a closed app is woken by is the browser
  vendor's, already on the device, and the Web Push protocol is an HTTPS POST that a
  *peer's browser* makes directly — so there is still no server, and the problem was always
  "who is allowed to wake your phone", which is [NOTIFICATIONS.md](NOTIFICATIONS.md) §5. The
  worker gained three handlers for it (`push`, `notificationclick`,
  `pushsubscriptionchange`), each a shell over a function tested elsewhere, plus a
  read-only look into the app's own IndexedDB for the one name a notification shows.
  Nothing in them touches the network: a worker woken by a push has seconds, and the post
  it is about has very likely not arrived yet. It is **off by default**, and on iOS it is
  offered only once the app is on the Home Screen, which is the one place where installing
  buys a capability rather than a convenience. Still owed: the probe of §5.2, which checks
  by hand that the three real push services answer a cross-origin POST at all.
- **The build cache is in nobody's budget.** `navigator.storage.estimate()` is read now,
  but for the blob ceilings only (DESIGN.md §9): the cache is about a megabyte the app
  spends out of the same per-origin quota without counting it. Small enough to ignore, and
  worth saying that the ignoring is deliberate.
- **The Safari note reaches only the main device** (§8.3). A linked device is on the same
  timer and is shown nothing, because it cannot make a backup and the card that would carry
  the note says so instead. What it needs is the install advice without the backup advice —
  a third wording, and the one piece of §8 still owed.
