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

```sh
cd /Users/marco/Documents/labo/p2p_social

# 1. "Compile" — there is no build step for src/core; the app bundle is vite
npm run build

# 2. Test
npm test
npm run test:browser

# 3. Commit
git add -A
git status
git commit

# 4. Push — this is the deploy
git push origin main
```

Then watch the run in Actions. To publish without a push — a rollback, or a
recovery when Actions is down:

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
whole build at a time. The new one downloads in the background on the next
visit, then **waits**: it takes over the next time every window of the app has
been closed. A tab left open for a week stays on the build it started with, by
design — swapping the cache under a running page would hand it lazily loaded
chunks from a build it is not running.

So a fix is live for new visitors immediately, for installed users on their next
launch, and for someone with the app permanently open, not until they close it.
A refresh is not a close: during a reload the old document is still a controlled
client, so the waiting worker stays waiting and the refresh returns the build it
was already on. Closing every window of the app is the only thing that releases
it today. There is no "reload to update" prompt yet, and nothing in the app
notices a waiting worker at all; INSTALL.md §7 says what it would take.

**When testing a deploy, this is the part to rule out**: a private window has no
worker and no cache, so it shows what the edge is actually serving. If the
private window has the change and your own window does not, the deploy arrived
and the worker is the wait.

Nothing about this changes a rollback: `npm run build && npx wrangler deploy` on
an older commit publishes an older build, which installs the same way.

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
