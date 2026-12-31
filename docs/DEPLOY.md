# Deploying

The live site is **https://thesocial.website/**, served from Cloudflare's edge as
static files. Pushing to `main` publishes it: `.github/workflows/cloudflare.yml`
runs `npm test`, then `npm run build`, then `wrangler deploy`, and the build only
reaches the edge if the tests pass. What gets published is described entirely by
[wrangler.jsonc](../wrangler.jsonc).

Nothing of ours runs on Cloudflare. The Worker has no `main`, so there is no
server code — only `dist/`, answered from cache. DESIGN.md §1 holds: a CDN is not
a backend we operate, because it holds no state of ours and can be replaced by
any other static host in an afternoon.

## Release

One command does the whole thing, both deployments, in the only order they
allow:

```sh
cd /Users/marco/Documents/labo/p2p_social

npm run release -- -m "what changed"    # test, commit, push, publish, record
npm run release -- --check              # what it would do; changes nothing
npm run release -- --web-only           # the push, without the Freenet half
npm run release -- --freenet-only       # the Freenet half of a commit already pushed
```

It is [scripts/release.js](../scripts/release.js), and what it does is:

| | step | why it is there |
| --- | --- | --- |
| 1 | refuse | everything that can refuse, *before* the tests |
| 2 | `npm test` | no retry, ever — see below |
| 3 | `npm run test:browser` | one retry, judged by *which* step failed |
| 4 | `npm run build` | so a broken build is found before the commit |
| 5 | `git add -A && git commit -m …` | nothing is committed until the tests pass |
| 6 | `git push origin main` | **this is the web deploy** |
| 7 | wait for the edge | until `/sw.js` reports this build's id |
| 8 | `npm run release:freenet -- --no-test` | the other front door |
| 9 | commit and push `freenet/releases.json` | the ledger of what is live |

The order is not a preference. The web deploy *is* a push, and the Freenet
release refuses to publish anything but the commit the remote already has, so
step 6 has to come before step 8. Step 1 is where the care is: the node, the
toolchain and the signing key are all checked *before* the tests, because
finding out after the push leaves the web half live and the Freenet half
behind — the one state this repository has a whole section about (FREENET.md
§12, one network not two).

Step 7 is also how a red CI run is noticed without a GitHub token to ask with:
the build writes its own id into `dist/sw.js`, so if the edge never reports
that id, either Actions failed or Cloudflare is still propagating — and the
release stops there rather than putting a version on Freenet that the web does
not have. `--freenet-only` resumes it once the deploy has landed. One honest
exception, which the command says out loud: a change that ships no new bytes —
a test, a document — gets the same build id, so the edge is already serving it
and the wait proves nothing.

**What the browser suite's retry actually tests.** Not "did it fail twice" —
that says nothing, because this suite loses about one step a run to timing that
is not the app. What decides is whether the **same** step failed both times.
Measured on the release this rule came from: attempt one lost "alice's next post
from the new device continues her log at bob, at once", attempt two lost "the
held-back build is taken by the next load" — two unrelated steps, 113 of 114
passing. Nothing there is reproducible, and the first version of this script
stopped the release calling it "not the usual flake". Now a step that fails in
both runs is a defect and is named; two different steps are flakes and the
release goes on with both failures in the log. A run that fails twice *without
naming a step* — a crash, no Chrome, a port already taken — is never excused,
because the suite did not merely lose a step and there is nothing to compare.

**Why `npm test` gets no retry.** The release this script was written for was
stopped by a flaky unit test: two peers whose occupancy counts advance on
independent Ed25519 verifications, asserted on the turn the first one arrived.
Measured, the other side trailed it by up to three turns of the event loop in 2
runs of 120 on an idle machine — and it failed inside the full suite while
passing 15 times out of 15 on its own, which is the thread pool. A retry
would have published and left the race in the suite. Refusing is the feature;
the fix was to wait for both sides (`test/freenet-signaling.test.js`).

What the command decides, and every refusal, is
[scripts/lib/release.js](../scripts/lib/release.js), kept apart from the
program so that the order and the stopping are unit-tested with no node, no
browser, no push and no publish anywhere near them
([test/release.test.js](../test/release.test.js)). A release command that is
only exercised when it is needed is broken when it is needed.

To publish without a push — a rollback, or a recovery when Actions is down:

```sh
npm run build && npx wrangler deploy
```

## When a deploy actually reaches people

There are two waits here, one after the other, and they have nothing to do with
each other. The first is Cloudflare's, and it is the one that looks like the
build is broken.

### The edge

`wrangler deploy` replaces the Worker *version*; it does not tell the edge that
the bytes behind a path it already holds have changed. For `/assets/*` that is
free, because the names are content hashes and a new build is a new URL. But
`/`, `/about`, `/sw.js` and `/trackers.json` keep their names forever and carry
every change — and a colo still holding the previous `index.html` serves the
previous *app*, with nothing to show for it: the assets that document names are
immutable and still there, so nothing 404s and nothing is logged. Requests from
one place are answered by more than one colo, so refreshing can alternate
between the new app and the old one. That is why the delay reads as undefined
rather than as a duration.

Two steps in the workflow deal with it:

- **Purge the edge cache** — one API call after the deploy, `purge_everything`,
  so no colo can answer from an old copy. It needs `CLOUDFLARE_ZONE_ID` and the
  **Cache Purge** permission on `CLOUDFLARE_API_TOKEN`. Both optional: without
  the secret the step skips, and a token that may not purge is a warning, since
  by then the deploy has already succeeded.
- **Wait for the edge to serve this build** — the build writes its own id into
  `dist/sw.js`, so the workflow fetches `/sw.js` until the id coming back is
  this build's, and prints how many seconds that took, with the `cf-ray` and
  `cf-cache-status` of every attempt. It reads the runner's colo only, so a pass
  is evidence rather than proof — but a slow deploy is now a number in the run
  instead of a feeling, and those are the values Cloudflare support asks for.

### The browser

Past the edge, an installed copy is served
by its own service worker ([INSTALL.md](INSTALL.md)), and that worker holds one
whole build at a time. The new one downloads in the background, then **waits** —
swapping the cache under a running page would hand it lazily loaded chunks from
a build it is not running.

Waiting is not where it is left. The browser would release a waiting worker only
once every window of the app has been closed, and a reload is not a close: the
old document is still a controlled client throughout, so left to the browser a
refresh returns the build it was already on, silently, for as long as the tab
stays open. So the page takes the waiting worker itself and reloads into it, at
the one moment that costs nothing — before anybody has touched that page
(INSTALL.md §4).

So a fix is live for new visitors immediately, and for everyone else on their
next reload or launch: **one press of reload**, which spends a second on the old
build while the new worker installs and then comes back on the new one. The
exception is deliberate and small: a page already being typed into is not
reloaded under its draft, and takes the new build on its next load instead.

**When testing a deploy, the worker is still the part to rule out**: a private
window has no worker and no cache, so it shows what the edge is actually
serving. If the private window has the change and a reloaded ordinary window
still does not after a few seconds, the deploy arrived and something in
`src/register-sw.js` is not doing its job — `test/e2e/update.js` is the test
that should have caught it.

Nothing about this changes a rollback: `npm run build && npx wrangler deploy` on
an older commit publishes an older build, which installs the same way.

## The other deployment: Freenet

The same app can also be published to a [Freenet](https://freenet.org/) node as
a web container, at an address derived from a signing key rather than from a
domain name — a second front door, reachable when `thesocial.website` is not.
It is live, at contract
`CkqBAtowq3pd9dFPYCxWtQ7qozKrTNmvFXDAJmP7j5bi` ([FREENET.md](FREENET.md) §7.7).

`npm run release` does this half too, as its last two steps. It cannot be part
of the *workflow* above, though, and that is the distinction: publishing needs a
running node, and it needs the signing key, which is exactly the thing that must
not live in a CI secret. So the release runs from a machine that has both, and
the Freenet half alone is:

```sh
npm run release:freenet                 # publish the commit GitHub has
npm run release:freenet -- --pull       # the same, fetching it first
npm run release:freenet -- --check      # what is live there; writes nothing
```

The command is the pipeline — it fetches the remote and refuses to publish
anything but the pushed commit, runs the tests, builds, refuses anything that
would publish bytes that cannot be withdrawn from an address that cannot be
replaced, publishes, and then waits until the node is actually serving the build
rather than merely holding it. So the release that goes to Freenet is the same
version this workflow put on the edge, and `--check` says how many commits have
been pushed since it. What each refusal is for is FREENET.md §6 Phase
4; where the key lives and how to check a backup of it is §8.1; the rollback is
§7.4.

Nothing about the web deploy changes, and the two are versioned apart:
`freenet/releases.json` records what went to Freenet and when.

### The two deployments are one network, with one condition

They were not, and the fix is [FREENET.md](FREENET.md) §12: a reader on Freenet
and a reader on the web used to be two populations that never met. Now every
copy of the app uses every way of finding peers it can reach, so the two sides
are one network as soon as anybody is in both.

Being in both has a measured condition. A Freenet node refuses its client API to
any origin that is not loopback, so **a page on `https://thesocial.website`
cannot talk to a node** — it is tracker-only, whatever the reader is running
(§12.5). The copies that bridge are the container itself and any copy served from
the machine the node runs on (`npm run preview`, `npm run serve`, a local
checkout). Until Freenet allows another origin, that is the width of the bridge.

The deployed site therefore never looks for a node, and that is deliberate: the
probe is gated on the page's own origin, so the public site opens no socket to
any visitor's `127.0.0.1` (§12.4).

One thing this adds to the web deploy, and it is why `npm run build` now ships a
file it used to leave out: **`public/rendezvous.wasm` is committed**. A room's
address is derived from that contract's exact bytes, so two copies of the app
built from two compilations of it address different rooms and meet nobody. It is
a pinned release artifact — `freenet/rendezvous/pinned.sha256` holds the digest
and `scripts/build-contracts.sh` refuses to overwrite the committed copy with a
rebuild that differs (§12.6). CI needs no Rust toolchain for it: the bytes are in
the repository, and `vite build` copies them.

## One-time setup

Done once, by hand, outside this repository. Until all of it is in place a push
builds and tests fine and then fails at the last step.

**1. Delegate DNS to Cloudflare.** Three things get called "DNS" and only one of
them moves. The **registration** stays at Porkbun — renewal, WHOIS, transfer
lock, all of it, permanently. What changes is the **nameserver delegation**: a
pointer held by the `.website` registry, set through Porkbun, which decides who
answers queries for the domain. Point it at Cloudflare and Cloudflare becomes the
**authoritative DNS**; Porkbun's DNS editor still shows records but nothing asks
it for them.

In Cloudflare: **Domains → Onboard a domain**. Not *Register* (buying a new one)
and not *Transfer* (moving the registration off Porkbun, which costs a year's
renewal and is not needed) — **Onboard** is the one that leaves the registration
where it is and takes over DNS only. Enter the apex, let it quick-scan the
records, pick the **Free** plan, and copy the two nameservers it gives you.

In Porkbun: **turn DNSSEC off first.** Swapping nameservers with DNSSEC active
leaves the domain *unreachable* rather than merely misconfigured, because the
signatures no longer match the answers. Then replace Porkbun's four authoritative
nameservers with Cloudflare's two, copied exactly. Re-enable DNSSEC from
Cloudflare once the zone is **Active** — up to 24 hours, usually much less.

Porkbun's own Cloudflare connection does the same thing in one step and copies
the records across; the manual route is written out here because it is the one
where you see what the zone ends up containing.

This is what makes the `custom_domain` route in `wrangler.jsonc` work at all:
Cloudflare creates the DNS record and issues the certificate itself, but only for
an active zone on the same account, which is to say only once delegation has
happened. Push before this and the deploy fails naming an unknown zone.

**Then clear the parking records.** A Custom Domain cannot be created on a
hostname that already has a CNAME, and Porkbun puts parking records on a fresh
domain — an ALIAS at the apex, a `www` CNAME — which the connect flow copies
across. In Cloudflare's DNS editor, delete anything pointing at Porkbun's parking
host before deploying; keep anything real, MX records above all, or mail for the
domain stops the moment the nameservers change.

**2. Credentials for the workflow.** In Cloudflare, create an API token from the
**Edit Cloudflare Workers** template, scoped to this account and to the
`thesocial.website` zone — it needs the zone because the deploy creates the
custom domain, not only the script. Then in GitHub, Settings → Secrets and
variables → Actions, add:

- `CLOUDFLARE_API_TOKEN` — that token
- `CLOUDFLARE_ACCOUNT_ID` — from the Cloudflare dashboard URL, or `npx wrangler whoami`

**3. First deploy.** Push, or run `npx wrangler deploy` locally after
`wrangler login`. This creates the Worker, the DNS record for
`thesocial.website` and its certificate. Confirm `https://thesocial.website/`
loads and the app starts — not just that the HTML arrives.

**4. `www`, as a redirect and not a second site.** In Cloudflare, Rules →
Redirect Rules: `www.thesocial.website/*` → `https://thesocial.website/$1`, 301.
Do **not** add `www` as a second custom domain on the Worker. An origin is an
identity in this app — IndexedDB and the local keys are per-origin (RENAME.md
§6) — so two names serving the app are two accounts for the same person. The
same reason is why `workers_dev` and `preview_urls` are `false` in
[wrangler.jsonc](../wrangler.jsonc).

**5. Always Use HTTPS.** Cloudflare serves the custom domain over TLS from the
start; this turns the plain-HTTP attempt into a redirect rather than a reply. Not
cosmetic: the app needs a secure context for WebCrypto and WebRTC, so over plain
HTTP it is a blank page, not a degraded one.

**6. Leave the proxy on, and the optional extras off.** The orange cloud is what
makes the CDN a CDN. Decline Auto Minify, Rocket Loader, Email Obfuscation and
anything else that rewrites HTML or injects script: the CSP in
[public/_headers](../public/_headers) is `script-src 'self'` with no inline
scripts, so an injected one does not degrade the page — it stops it.

## What the move off GitHub Pages cost

The app used to be served at `marco-en.github.io/wisp/`, and that deployment is
retired: `pages.yml` and `public/CNAME` are gone. Anyone who built an identity
at that origin cannot reach it from the new one, because the keys and the
database never left the old origin — see RENAME.md §6, which sets out the
alternatives and why this one was chosen. The backup and restore path is the
route across for anyone who still wants their account; say so where users will
see it.
