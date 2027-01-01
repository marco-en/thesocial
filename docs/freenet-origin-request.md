# Upstream request: let an operator allow one origin

Ready to file at [freenet/freenet-core](https://github.com/freenet/freenet-core/issues).
Audience is Freenet's maintainers, not this project's readers — it assumes
nothing about The Social, and it should stay that way.

Everything below was measured on **Freenet 1.0.3 (`c15b015e`, built
2026-12-31)** on macOS, against throwaway nodes (`freenet local`, own config,
data and log directories), with sites published by `fdev website publish`. The
repro scripts are [freenet/frameprobe/](../freenet/frameprobe/) and
[test/e2e/freenet-node.js](../test/e2e/freenet-node.js).

---

## Title

Allow an operator-configured origin to use the client API (and, optionally, to
embed a container)

## What I am trying to do

Run one application across both the open web and Freenet, with the Freenet copy
and the web copy as peers in a single network rather than two disjoint ones.

The application finds peers two ways: over WebRTC, signalled either through
public WebTorrent trackers or through a Freenet contract used as a rendezvous
letterbox. A copy that can use both is a bridge between the two populations.
Which ways a copy can use is decided entirely by where the browser loaded it
from:

| copy | trackers | contracts |
|---|---|---|
| served from a public origin | yes | **no** |
| served by a node, inside the container sandbox | **no** | yes |
| served from `127.0.0.1` on the node's machine | yes | yes |

Only the third is a bridge. So today, joining the two halves requires every
bridging user to run a local web server beside their node. That works — it is
what we ship — but it means the default experience of a Freenet-hosted
application is a population that cannot reach the web population at all.

## What the node does today

**1. The client API refuses a non-loopback `Origin`.** WebSocket upgrade to
`/v1/contract/command`, requests differing only in that header:

| `Origin` | response |
|---|---|
| *(header absent)* | `101 Switching Protocols` |
| `http://127.0.0.1:7545` | `101` |
| `http://127.0.0.1:8080` | `101` |
| `http://localhost:8080` | `101` |
| `http://example.com` | **`403 Forbidden`** |
| a public `https://` origin | **`403`** |
| `null` (opaque origin) | **`403`** |

`--allowed-host` does not affect this; it governs `Host`.

**2. A container page cannot be embedded by any other origin.** Every response
from `/v1/contract/web/<address>/` carries both:

```
x-frame-options: DENY
content-security-policy: default-src 'none'; script-src 'unsafe-inline';
  frame-src 'self' blob:; style-src 'unsafe-inline'; img-src data:;
  connect-src 'self' ws: wss:; worker-src 'self'; frame-ancestors 'none'
```

so a public page cannot embed a container page and `postMessage` to it either.
Verified in a browser as well as by header inspection: the frame never loads.

Between them these close every channel by which a page on a public origin and a
page inside a container could be introduced to each other — even though WebRTC
itself works fine from inside the sandbox (a data channel opens and STUN
returns a server-reflexive candidate), so the two can hold a connection
perfectly well once something has introduced them.

## Why I think the current behaviour is right by default

I am not asking for the defaults to change, and I do not think the `Origin`
check is a mistake.

A node's client API on loopback is reachable by every page the user visits. A
default-open API would let any website drive a visitor's node — read and write
contract state, enumerate what they host — without their knowledge. That is a
real attack, it is the reason the check exists, and it should keep existing.
The same reasoning covers `frame-ancestors`.

The limitation of the current design is that the check is all-or-nothing and
not under the operator's control. Note also that a request with no `Origin`
header gets `101`: the check protects browser users from pages acting without
consent, which is exactly the right target — and it means an explicit,
operator-set allowance costs nothing against a non-browser client, which can
simply omit the header today.

What is missing is a way for the person running the node to say "I consent to
this one origin", which is the same consent they have already given by
installing the application.

## What I am asking for

In rough order of preference; any one of these is enough.

**A. `--allowed-origin <origin>` (repeatable), default empty.** An exact-match
allowlist consulted when the `Origin` is not loopback. No wildcards, no
subdomain matching, no `*`. Off unless the operator sets it.

```
freenet network --allowed-origin https://example.org
```

**B. The same, but scoped to a contract.** If a blanket API allowance is too
much, allow the origin only for operations on contracts the operator names —
so an allowed origin can use its own rendezvous contracts and nothing else.
This is strictly better for users and I would be glad to have it instead of A.

**C. `--allowed-frame-ancestor <origin>`, default empty.** Drops
`X-Frame-Options` and sets `frame-ancestors` to the named origins for container
responses. With this a public page can embed a container page and talk to it
over `postMessage`, which is enough to bridge without any API access at all.
Lower privilege than A or B: the embedded page still speaks only to its own
node, and the embedder gets no client API.

**D. Anything else that expresses the same consent.** A config-file equivalent,
a token the operator copies out of the node and the page presents, a prompt on
first use — the shape matters much less than the existence.

## What I am not asking for

- No change to any default. All of the above should be off out of the box.
- No wildcard or pattern matching. One exact origin string per entry.
- No relaxation of the sandbox itself: `allow-same-origin`, storage and service
  workers inside the container are a separate question and not this one.

## Happy to help

I can contribute a patch for A or C, with tests, if a maintainer says which
shape is acceptable. The measurements above are reproducible in a few minutes
with a throwaway node; I can also share the probe harness.
