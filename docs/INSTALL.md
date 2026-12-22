# Installing: the home screen and offline

Status: draft · Last updated: 2026-12-21

The app can be installed. On Android the browser offers it; on an iPhone it is Share →
*Add to Home Screen*. What you get is an icon that opens The Social with no browser
chrome around it, and that starts **with no network at all**.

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
  has differed between browsers and a worker that fails to register fails silently.
- **`media-src blob:`** — a played video is an object URL for a file joined out of blobs
  this device holds ([DESIGN.md](DESIGN.md) §4.5). Images have `img-src` and go on working,
  so the page looks entirely healthy while every `<video>` fails with *"Media load rejected
  by URL safety check"* — which is a message about CSP and reads like one about the file.
  Only the end-to-end scenario, which plays a real recorded clip, catches it.

`test/pwa.test.js` holds the two copies to each other, directive for directive, since
`public/_headers` warns that tightening one alone breaks the live site while every local
check still passes.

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

The cache `offline-start.js` reads was filled during the ordinary app scenario that ran
before it, which is also how that test confirms registration happens on a plain visit.

## 8. Not done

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
- **No `navigator.storage.estimate()`**, as DESIGN.md §9 already notes: the cache adds
  roughly a megabyte to a quota the app does not measure.
