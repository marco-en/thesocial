# frameprobe — can a page talk to a node's page?

One question, and nothing is built until it is answered:

> Can a page on one origin exchange messages with a page a Freenet node serves,
> across the wrapper frame the node puts around it?

If yes, `https://thesocial.website` can use a node it is forbidden to connect to
— by embedding a page the node *is* willing to serve and passing messages to it,
which is not a network connection and so is not subject to the node's `Origin`
check (docs/FREENET.md §12.5). That is the whole basis of the messenger design.

If no, there is no channel, and the only bridge remains a copy of the app served
from the machine the node runs on (§12.3).

## What is here

| | |
|---|---|
| `inner/` | a tiny site published **to the node**. It tries to talk outward and echoes anything sent in. It stands in for the messenger; the real app sends no such message, so probing against the published app would fail for the wrong reason. |
| `outer.html` | the page you **open**. It embeds the node's page, waits to be spoken to, and answers back. Renders a table and a verdict, and leaves the same in `window.__probeResult`. |

Neither touches an identity, a database or the network.

## Answered

**NO-GO, on Freenet 1.0.3 (`c15b015e`, 2026-12-31).** The node serves every
container URL with `X-Frame-Options: DENY` *and* `frame-ancestors 'none'`, so
Q1 fails and Q2 to Q4 cannot be asked — the frame never loads. The messenger
design is dead; the bridge (docs/FREENET.md §13) and the upstream request
(docs/freenet-origin-request.md) are what is left. Written up as
docs/FREENET.md §12.10.

Kept here, and kept runnable, because it is the evidence behind that — and
because the answer is a decision of the node's, which a later release could
change.

## Run it, in one command

```sh
node freenet/frameprobe/run.mjs            # or --port N
```

A throwaway node, its own config, data and log directories, the inner page
published to it, the headers read, the browser run, a verdict, and everything
removed afterwards. Nothing installed is touched; exit status is 0 for GO and
1 for NO-GO. The steps below are the same thing by hand, and the only way to
do step 4.

## Run it by hand

### 1. Publish the inner page to a node

Against a node you already run, on its port (7509 by default):

```sh
fdev website init frameprobe
fdev website list                 # note the address printed for `frameprobe`
fdev -p 7509 website publish freenet/frameprobe/inner --key frameprobe
```

Check it is being served before going on — this URL should show the probe page:

```
http://127.0.0.1:7509/v1/contract/web/<address>/
```

### 2. Answer Q1 without a browser

Whether the node allows its page to be embedded at all is a header, so read the
header. A browser cannot tell you this: a frame blocked by `X-Frame-Options`
still fires `load`, with an error document inside it.

```sh
curl -sI "http://127.0.0.1:7509/v1/contract/web/<address>/" \
  | grep -i 'x-frame-options\|content-security-policy'
```

- nothing printed, or a CSP with no `frame-ancestors` → **framing is allowed**
- `X-Frame-Options: DENY`/`SAMEORIGIN`, or `frame-ancestors 'none'`/`'self'` →
  **framing is blocked, and the design is dead.** Stop here.

### 3. Run the probe from a local origin

```sh
python3 -m http.server 8000 --directory freenet/frameprobe
```

Then open `http://127.0.0.1:8000/outer.html?address=<address>`.

This answers Q2 and Q3. It does **not** answer Q4, because both pages are on
loopback and no mixed content is involved.

### 4. Run it from the real origin

This is the run that counts, because the real case is an `https` page on a
public domain embedding an `http://127.0.0.1` page, and that is a question about
the browser, not about us.

Copy `outer.html` into `public/` so it deploys with the site, deploy, then open:

```
https://thesocial.website/outer.html?address=<address>
```

with the node running on the same machine. **Delete it from `public/` afterwards**
— it is a probe, not a feature.

Run it in every browser you care about. Chrome and Firefox treat `127.0.0.1` as
potentially trustworthy, so the frame should not be blocked as mixed content;
Safari is stricter and may well refuse. A browser that refuses simply does not
get the bridge.

## Reading the result

| row | what it decides |
|---|---|
| **Framing allowed (Q1)** | whether anything at all is possible |
| **Outward message (Q2)** | the node's page reaching the embedder. Without this there is no channel — nothing else can substitute, because the embedder cannot read into the frame. |
| **Inward message (Q3)** | the embedder answering, using the handle that arrived with the message (`event.source`) |
| **Inward by indexing** | the embedder speaking *first*, via `frames[0].frames[0]`. A convenience: if Q3 passes and this fails, the protocol just has to be inner-speaks-first. |
| **Mixed content (Q4)** | whether an `https` page may embed the loopback page at all |
| **Origin the node's page sees** | should be the embedder's real origin. The security model depends on it: the messenger decides who to trust by this, and it must not be `null`. |
| **Origin this page sees** | expected `"null"` — the container is sandboxed without `allow-same-origin`, so the embedder cannot authenticate the messenger by origin and must rely on it being the window it created. |

**GO** needs Q1, Q2 and one of the two inward rows, in the browsers you care
about, from the real origin.

## If it says no

Do not iterate on the probe. The fallback is already known and needs no new
code: a copy of the app served from the node's machine has both doors and
bridges the two populations by itself (docs/FREENET.md §12.3). The other way out
is not ours to write — an origin allowance in Freenet, which would make this
whole design unnecessary.
