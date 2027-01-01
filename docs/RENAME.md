# Renaming Wisp to "The Social"

**Status: carried out.** The rename has been applied as described below, and the
old-origin question in §6 has been answered: the app is served from Cloudflare at
`thesocial.website`, and GitHub Pages is retired rather than kept as a mirror. The
repository has since been renamed to `marco-en/thesocial` and the source links follow it.
What is left is not this repository's to take — the Cloudflare account setup
([DEPLOY.md](DEPLOY.md)) and telling existing users to back up. §4 and §5 are now a record
of what was deliberately *not* renamed and why — keep them.

The project has a domain of its own: **thesocial.website**. The name becomes **The
Social**. This document is the impact analysis: what the old name actually touches, which
occurrences are safe to change and which would silently break the network, and the order
to do it in.

The headline result is good. The name appears about **880 times across 67 files**, but the
project was built with a brand-neutral namespace (`p2p-social/v1`), so **the rename cannot
split the network and cannot orphan anybody's data**. What it can break is narrower and
entirely enumerable: five wire-format strings, a handful of local storage keys, and the
environment contract of a deployed seed. Everything else — the great majority — is prose.

| Category | Occurrences | Risk |
|---|---|---|
| `Wisp` — the brand | 177 | none; this is the rename |
| `wisp` — the common noun for a post | 169 | none technically; a product-vocabulary decision (§2) |
| `rewisp*` — verb, message type, CSS classes, i18n keys | 400 | **wire format; freeze the type** (§4.1) |
| `WISP_*` — the seed's environment variables | 129 | operator contract (§7) |
| `wisp/…` — strings inside hashes and signatures | 39 | **freeze** (§4) |

## 1. What is safe, and why

Before anything else: the parts that would be catastrophic to change do not contain the
brand at all. Someone chose well, early.

| What | Where | Value |
|---|---|---|
| Network namespace (tracker topics, BroadcastChannel) | [bootstrap.js:30](../src/bootstrap.js#L30), [network.js:76](../src/net/network.js#L76), [tracker-signaling.js:92](../src/net/tracker-signaling.js#L92), [local-signaling.js:30](../src/net/local-signaling.js#L30) | `p2p-social/v1` |
| IndexedDB database name | [bootstrap.js:106](../src/bootstrap.js#L106) | `p2p-social/<profile>` |
| Room topic prefixes | [network.js:30-33](../src/net/network.js#L30-L33) | `author:`, `pair:` |
| Manual signaling prefix | [manual-signaling.js:9](../src/net/manual-signaling.js#L9) | `p2ps1.` |
| Link code prefixes | [pairing.js](../src/net/pairing.js) | `p2pl1.`, `p2pl1a.` |
| Link format | [seed.js:3](../src/core/seed.js#L3) | `#/p/<author>/<id>?s=<…>` |

Because the tracker info hash is derived from `p2p-social/v1` and not from the brand, a
renamed client and an old one **meet in the same rooms and gossip normally**. Because the
database is `p2p-social/<profile>`, a user who loads the renamed page **finds their posts,
keys and follows exactly where they left them**. No migration, no flag day, no split
network. Leave all six of these alone — permanently, and as a matter of policy rather
than oversight (§4.6).

The build helps too: `vite.config.js` sets `base: './'`, so `dist/` works unchanged at a
domain root. The rename needs no build change.

## 2. The real design problem: there is no noun

The technical work is easy. The hard part is that "Wisp" was not only a brand — it was
**vocabulary**. A post is "a wisp" (169 occurrences). Passing one on is "to rewisp" (400).
The words carry a third of the product's voice: *"This wisp came with the link, and its
signature checks out."*

"The Social" yields no such noun. "A social" means a party. Nothing derives from it.
Three ways out:

**A. Drop the coinage. A post is a post; passing it on is a repost.**
The precedent is direct and recent: X renamed the product and *did not* find a
replacement for "tweet" — it settled on "post". Mastodon and Bluesky never coined a noun
at all ("post", "boost"/"repost"). Plain words also suit this project specifically: the
about page's stated register is plain language, and `share.title: 'A wisp'` becoming
`'A post'` costs nothing a newcomer can perceive. **This is what was done.**

**B. Coin something new from "The Social".** There is no candidate. Skip.

**C. Keep "wisp" as the word for a post under the new product name.** Defensible — the
word is pretty and already written — but it asks every newcomer to learn a term the
product name no longer explains, and X's retreat from "tweet" suggests that bargain is
not one users accept.

Taking (A), the user-visible change is:

| Now | After |
|---|---|
| a wisp / wisps | a post / posts |
| Rewisp (button), Rewisp with a comment | Repost, Repost with a comment |
| "{name} rewisped" | "{name} reposted" |
| "Share this wisp" / "Copy link with the wisp in it" | "Share this post" / "Copy link with the post in it" |
| About Wisp, Welcome to Wisp | About The Social, Welcome to The Social |

Note what this is **not**: the wire type stays `rewisp` (§4.1). User-facing vocabulary and
protocol identifiers are independent, and keeping them independent is what makes this
rename cheap.

## 3. "Social" collides with the project's own prose

This is specific to this name and a blind find-and-replace will produce bad writing.

The README and about page use "social network" as a common noun throughout. After the
rename, sentences inherit a stutter — *"The Social is a social network with no servers"* —
and some become genuinely ambiguous. [about.html:670](../public/about.html#L670) currently
reads *"Wisp looks like the social networks you already know"*; with the substitution made
mechanically, "the social networks you already know" sits one word away from the product's
own name.

Every sentence containing both the name and the phrase "social network" needs a human
pass. In practice: name the product once per section and then say "it", and prefer "the
networks you already know" or "the usual social networks" where the generic sense is
meant. Budget this as writing work, not editing work — it is the one part of the rename
that cannot be automated.

## 4. The wire format: five strings that must not change

Everything a **hash, a signature, or a stored file** sees stays `wisp` forever. It is
invisible to users, and changing it breaks the network in ways that are silent and, in one
case, permanent.

### 4.1 The `rewisp` message type — freeze

[feed.js:197](../src/core/feed.js#L197), and the "Message types (v1)" table in
[DESIGN.md §4](DESIGN.md#4-data-model-one-signed-append-only-log-per-user).

DESIGN.md's validation rule is explicit: an unknown type is rejected, and *"every later
message of that log then looks like a gap"* to the client that rejected it, because
validation checks `seq` = last + 1 and `prev` = last id. So renaming the type to `repost`
does not degrade gracefully. The first `repost` a user writes is rejected by every client
that has not updated, and from that moment **their entire log stops replicating to those
peers** — not just the repost. The author sees nothing wrong. The fork is silent and does
not heal when the peer updates, because the gap is already in the chain.

The two-release rule exists for exactly this and could carry a rename (release 1 accepts
both `rewisp` and `repost`, release 2 writes `repost`), but there is no deadline by which
every copy of a serverless, forkable, self-hosted page has updated. The window never
closes.

**Verdict: `rewisp` is the wire type, permanently.** This costs nothing a user can see.

### 4.2 Signed claims — freeze

```js
deviceClaim: canonicalize({ t: 'wisp/device', root })        // feed.js:231
prekeyClaim: canonicalize({ t: 'wisp/prekey', ik, spk, exp }) // feed.js:245
```

These strings are inside the bytes that get signed. Change `wisp/device` and **every
device claim that exists stops verifying**: multi-device identities break across the
board, since the proof no longer matches what was signed. Change `wisp/prekey` and private
messaging setup breaks the same way. Neither has a migration — the signatures are over the
old bytes and cannot be re-made without every original key re-signing.

A third one, `wisp/strand`
([MESSAGING.md §5](MESSAGING.md)), is *designed but written nowhere yet*, so it is not
frozen by the same argument and could be renamed freely. It kept the old prefix anyway: it
belongs to the same namespace as the two above, and a bundle that mixed `wisp/device` with
`thesocial/strand` would read as an inconsistency somebody will eventually "fix" in the
direction that breaks signatures. One namespace, one name.

### 4.3 Pairing — freeze

```js
const topic = PAIRING_TOPIC_PREFIX + (await hashB64url(utf8(`wisp/pair/room/${code}`))).slice(0, 22);
const key = await secretKey(utf8(code), utf8('wisp/pair/v1'), utf8('frames'));
```
[pairing.js:84-85](../src/net/pairing.js#L84-L85)

The first is hashed into the tracker topic, the second is HKDF info. Change either and a
renamed device and an old one compute a different room, or a different key, and
**pairing fails by never connecting** — the worst failure shape there is, since the UI can
only say "keep both devices on this page" while nothing is wrong with either.

### 4.4 Backup files — keep reading `WISPBAK1`

[backup.js:52](../src/core/backup.js#L52), [:59](../src/core/backup.js#L59)

`MAGIC = 'WISPBAK1'` is the first 8 bytes of every backup file users already hold, and
`BACKUP_EXTENSION = '.wisp'` names them. Changing the magic makes existing backups
unreadable, and the code's own error — *"This is not a Wisp backup file"* — would be the
message a user gets for their own valid backup.

A new magic may be introduced if ever worth it, but `WISPBAK1` must stay **accepted**
forever. The extension can change for *newly written* files
([Backup.jsx:50](../src/ui/components/Backup.jsx#L50) builds the filename) provided the
file picker keeps accepting `.wisp`; the simplest correct choice is to leave both as they
are and change only the user-facing words around them.

### 4.5 CSS classes and i18n keys — cheap, but they have a test bill

`.rewisp`, `.rewisp-line`, `.rewisp-count`, `.rewisp-menu .do-rewisp` and the i18n keys
`composer.rewisp`, `posts.rewispAction`, `thread.rewispedBy` and friends are internal.
Renaming them is harmless to the network — but
[test/e2e/app-scenario.js](../test/e2e/app-scenario.js) asserts on those class names in
about fifteen places *and* on the exact English strings (`'Carol rewisped'`, `'Rewisp'`,
`'Undo rewisp'`) in four, and on `history.state?.wispViewer` in two more. Renaming the
vocabulary (§2) therefore
requires updating the e2e scenario in the same commit or `npm run test:browser` goes red —
which is a deploy blocker, because `npm run release` runs both suites and refuses to push
when either fails (the workflow itself runs no tests; see [DEPLOY.md](DEPLOY.md)).

Recommendation: **change the i18n values, leave the keys and CSS classes**. It keeps the
diff to the seven message files plus the e2e text assertions, and avoids churning
`views.js` (33 occurrences of `rewisp` as a variable name), `refs.js`, `posts.jsx` and
`thread.jsx` for no user-visible gain. The codebase will carry `rewisp` as its internal
word for repost, which is exactly what the wire type already forces (§4.1).

### 4.6 Write the freeze down

The single most valuable artifact of this rename is a note in DESIGN.md §4.4 saying **why
these strings keep an old product's name**. Without it, a future contributor doing a
well-meant cleanup find-and-replaces `wisp/device` and silently forks the network. Add it
to the type table and to the three source files as a one-line comment each.

## 5. Local storage keys: migrate or accept the reset

Per-device, per-origin, and — because the domain is changing (§6) — **about to be empty
anyway**.

| Key | Where | Lost means |
|---|---|---|
| `wisp/lang` | [resolve.js:24](../src/ui/i18n/resolve.js#L24) | language falls back to the browser's |
| `wisp/linked/<profile>` | [Devices.jsx:35](../src/ui/components/Devices.jsx#L35) | the device-linking hint reappears |
| `wisp/restored/<profile>` | [Backup.jsx:33](../src/ui/components/Backup.jsx#L33) | the restore notice reappears |
| `wispViewer` | [ImageViewer.jsx:22](../src/ui/components/ImageViewer.jsx#L22) | nothing (history entry, per navigation) |
| Emotion cache `wisp` / `wisp-rtl` | [styles.js:30-31](../src/ui/styles.js#L30-L31) | nothing (generated class prefix) |

All five are cosmetic, and none is worth a migration shim. **Leave them as they are** —
they are invisible, and renaming them would lose the preference for existing users on the
existing origin while gaining nothing. If they are renamed anyway, do it in the same
release as the domain move, when every key is cold regardless.

## 6. The domain, and what it does to identity

This is the first time the project has an address of its own. Today it lives at
`marco-en.github.io/wisp/`, which the README itself calls *"a convenience, not an
authority"*.

**How it was done.** Settled: the domain is registered at Porkbun, DNS is answered by
Cloudflare, and the app is served from Cloudflare's edge by
[cloudflare.yml](../.github/workflows/cloudflare.yml). GitHub Pages is retired — `pages.yml`
and `public/CNAME` are gone, and the CNAME-and-four-A-records route this section first
described was never taken. The procedure now lives in [DEPLOY.md](DEPLOY.md); what belongs
here is why, and what it cost.

Two details of the move are consequences of this document rather than of hosting:

- **Apex only, with `www` as a redirect**, and `workers_dev`/`preview_urls` off. Every
  extra name that *serves* the app is an extra origin, and by the paragraph below an extra
  origin is an extra empty account.
- **No build change.** `base: './'` already produces relative asset URLs, which is why
  `dist/` moved hosts without being rebuilt differently.

**What the move costs.** Every existing user's data is keyed to the *origin* —
IndexedDB, and the local keys in §5, are per-origin. A user who followed people at
`marco-en.github.io/wisp/` and then opens `thesocial.website` arrives as **a new identity
with an empty database**, because their keys never left the old origin. This has nothing
to do with the rename; it is what changing domains means for a local-first app. It is also
the one genuinely user-affecting consequence in this document.

Mitigations were weighed in this order of preference:

1. **Keep the old origin serving the app**, as a plain mirror with no redirect, for as long
   as it takes existing users to move. **Not taken.** `marco-en.github.io/wisp/` is
   retired with the Pages workflow; the old origin's databases are still on their owners'
   disks but nothing serves the app that would read them.
2. **Tell people to back up before moving**, and restore on the new domain. **This is the
   route across.** The backup and restore path already exists and already works; this is
   exactly the case it was built for. It only works if people are told — the about page
   and a post from the seed, not a line in this file.
3. Accept the reset. In practice this is what happens to anyone who is not told in time,
   which is defensible only while the number of current users is small enough to ask
   directly.

The decision was taken explicitly, which is the point: silently moving the canonical URL
is how a local-first app loses its early users' accounts. Note it is 1 that was given up,
and 1 was the cheap one — a second deployment of `dist/` without a CNAME. If anyone turns
up stranded, reviving the mirror is still possible and still cheap.

**Other addresses to update:**

- `WISP_URL` default, `https://marco-en.github.io/wisp/` → `https://thesocial.website/`
  ([seed/config.js:102](../seed/config.js#L102))
- README's "Open Wisp" / "Try it" links, and `og:site_name` / `og:title` in
  [index.html](../index.html) and [public/about.html](../public/about.html)
- The source links in the about page footer (`github.com/marco-en/wisp` →
  `github.com/marco-en/thesocial`), which are the AGPL source offer and so should not be
  left pointing somewhere stale
- `wrangler.jsonc` `name: "wisp"` → `the-social`. Cloudflare has no rename: deploying a
  changed `name` publishes a *new* Worker and leaves the old one serving. Harmless here
  only because no Worker called `wisp` was ever deployed — the first Cloudflare deploy was
  already `the-social`. Check the dashboard before assuming that; a stray old Worker is a
  stray origin, and §6 explains why that matters
- `package.json` `"name": "wisp"` — cosmetic, `private: true`, no registry collision

If the repository itself is renamed, GitHub redirects old URLs indefinitely, so that is
low-risk — but update the links anyway rather than relying on the redirect.

## 7. The seed: an operator contract, not branding

[seed/](../seed/) is the one piece with users who are *operators*, and its names are
interface:

- **`WISP_*` environment variables** (129 occurrences). A running seed is configured by
  these. Renaming them to `SOCIAL_*` stops every deployed seed at its next restart, with a
  usage error. If they are renamed, accept both for at least one release and prefer
  whichever is set.
- **`WISP_DATA_DIR` default `~/.wisp-seed`** ([config.js:127](../seed/config.js#L127)).
  This is the sharpest edge in the whole rename. Change the default and a restarted seed
  finds an empty directory, **generates a new identity**, and everyone who followed the
  old one is following a key that no longer posts. Keep `~/.wisp-seed`, or fall back to it
  when it exists.
- **systemd unit `wisp-seed`** ([deploy/](../seed/deploy/)). Renaming the file means
  operators must `disable` the old unit and `enable` the new one; harmless if documented,
  confusing if not.

Recommendation: rename only the prose in `seed/README.md` and `docs/SEED.md`, and leave
`WISP_*`, the data directory and the unit name alone. The seed's default display name
`'Wisp Seed'` ([config.js:125](../seed/config.js#L125)) *should* change — it is shown to
users as a profile.

## 8. Seven languages, and a name that invites translation

"Wisp" was safe in every locale because it is obviously a proper noun — Japanese carries
it verbatim (`Wisp について`). **"The Social" is not safe in that way.** It is an English
article plus an English adjective, and it reads like a phrase waiting to be translated:
`La Social`, `El Social`, `Le Social`, `الاجتماعي`. Each of those is a different brand, and
a user who is told to visit "thesocial.website" by someone using a different locale will
not connect the two.

So the rename adds a rule the project did not need before: **the wordmark is "The Social"
in all seven locales, untranslated and capitalised the same way.** It is written at the top
of every message file, and — because a comment does not stop anybody — enforced by two
tests in [test/i18n.test.js](../test/i18n.test.js): one that every catalogue still names
the product wherever English does, and one that no catalogue contains `La Social`,
`El Social`, `Le Social`, `ザ・ソーシャル` or `الاجتماعي`.

The first of those tests already existed for "Wisp" and **had quietly stopped guarding
anything**: it looped over English strings containing "Wisp", and after the rename there
were none, so it passed vacuously. It now asserts that it checked at least one string.
That failure mode is worth remembering — a guard keyed to a name dies with the name.

Affected: `en`, `fr`, `it`, `es`, `zh`, `ja`, `ar` — 22–25 brand strings each, roughly 164
in total, plus the §2 vocabulary change in the same files.

## 9. What the name costs, stated plainly

The decision is made and the domain is bought; these are consequences to go in with eyes
open, not arguments to reopen it.

**Search is not available to you.** "The Social" is two of the most common words on the
web, and `.website` carries no recognition. There is no realistic path to ranking for the
name, and the about page is deliberately invisible to search engines anyway
([about.html:1115](../public/about.html#L1115) — *"Search engines cannot find wisps"*). The
practical consequence: **the domain is the brand**. People must learn
`thesocial.website` as a thing to type, not a thing to search. Write it that way
everywhere — in the README, in the about page, in the seed's bio — and never refer to the
product by name without the address nearby.

**The name is not defensible, and that is consistent.** A generic phrase cannot be
registered as a trademark, and "The Social" collides with a film, bars, agencies and
apps. For most projects that is a liability. For this one it is nearly on-message: a
network that nobody owns, under a name nobody can own. Worth saying out loud in the README
rather than leaving as an awkward gap.

**"The only real social" belongs in the README's voice, not the about page's.** The README
argues; it can carry a rallying line. The about page is careful, concrete, and scrupulous
about what the app *cannot* do — it has a whole section titled "What Wisp cannot do". An
unqualified superlative there would undercut the thing that makes that page trustworthy.
Keep the claim where the reader expects advocacy.

## 10. Order of work

1. **Freeze the wire format first** (§4.6). Add the comments and the DESIGN.md note
   *before* any renaming, so no later pass can get it wrong. One commit, no behaviour
   change.
2. **Decide the vocabulary** (§2) — post/repost recommended. This is the only decision
   that blocks the rest.
3. **Prose: README, about.html, index.html, docs/**. The bulk of the work and all of the
   writing (§3). Nothing here can break anything.
4. **UI strings: seven message files**, values only, keys untouched (§4.5, §8). Add the
   do-not-translate rule.
5. **e2e scenario** in the same commit as (4), or `npm run test:browser` blocks the deploy
   (§4.5). In the event this was four real assertions on text a user reads — two on
   "Carol reposted", one on the repost menu's "Repost", one on "Undo repost" — plus
   "Copy link with the post in it" in the share menu, plus step titles. Two unit tests
   also asserted on the old copy: `backup.test.js` on `/not a Wisp backup/`, and the
   i18n name guard described in §8.
6. **Domain**: the host, DNS, HTTPS, `WISP_URL` default, links (§6). Decide the old-origin
   question *before* this step, not after. In the event the host changed too — Cloudflare,
   not GitHub Pages — which is why `public/CNAME` and `pages.yml` are gone rather than
   added.
7. **Seed prose and display name**; leave `WISP_*`, `~/.wisp-seed` and the unit name (§7).
8. Optional and last: `package.json` name, `wrangler.jsonc` name, repository name.

Steps 1–5 are reversible. Step 6 is not, for the users it affects.

### What is left to do by hand

Steps 1–5, 7 and the code half of 8 are done. These are not this repository's to make:

- **Cloudflare setup** — the zone, the API token secrets, the `www` redirect rule, Always
  Use HTTPS. The deploy workflow and `wrangler.jsonc` are in place and the custom domain is
  declared there, but a push cannot create a Cloudflare account. Steps in
  [DEPLOY.md](DEPLOY.md).
- **Telling existing users to back up** before the old origin goes quiet (§6, mitigation 2).
  This is the only mitigation taken and the only one that is not automatic: it is a line in
  the about page and a post from the seed, and it is worth nothing unwritten.
- ~~**Renaming the repository.**~~ Done: it is `marco-en/thesocial`, and the four links
  that named the old one — the AGPL source offer and the DESIGN.md link in the about page
  footer, `SOURCE_URL` in `AppShell.jsx`, the clone command in `seed/README.md` and
  `Documentation=` in `seed/deploy/wisp-seed.service` — were updated in the same commit.
  GitHub redirects the old URLs indefinitely, so nothing was broken in between. The seed's
  clone target stays `~/wisp` because the systemd unit's `WorkingDirectory` does.
- The `wisp-seed` **systemd unit** is unchanged by design (§7). An operator who wants the
  new name must `disable` the old unit and `enable` the new one, and must not change
  `WISP_DATA_DIR`.

## 11. Checklist of what must not be touched

```
p2p-social/v1                  network namespace        bootstrap.js, network.js, *-signaling.js
p2p-social/<profile>           IndexedDB name           bootstrap.js
'rewisp'                       message type (signed)    feed.js, views.js, refs.js, DESIGN.md
'wisp/device'                  signed claim             feed.js
'wisp/prekey'                  signed claim             feed.js
'wisp/strand'                  signed claim (designed)  MESSAGING.md §5
'wisp/pair/room/<code>'        hashed into topic        pairing.js
'wisp/pair/v1'                 HKDF info                pairing.js
'WISPBAK1'                     backup magic (accept)    backup.js
'.wisp'                        backup extension         backup.js
WISP_*                         seed env contract        seed/config.js
~/.wisp-seed                   seed identity on disk    seed/config.js
```

Each of these now carries a comment at its definition saying why it keeps an old product's
name, so the reason travels with the code and not only with this file. The i18n keys
(`composer.rewisp`, `thread.rewispedBy`…) and the `.rewisp*` CSS classes keep the old
vocabulary too, by the argument in §4.5 — the code matches the protocol, and only the
values a user reads follow the product.
