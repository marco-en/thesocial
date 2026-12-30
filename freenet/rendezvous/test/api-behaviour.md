# What the node's client API actually does

Status: measured · Freenet 1.0.2, `@freenetorg/freenet-stdlib` 0.4.0 · 2026-12-30

Four things about the WebSocket client API cost time to find, because in each
case the API accepts the request and then simply does not do what its shape
suggests. They are recorded here because the code in `../web/src/rendezvous.js`
looks arbitrary without them, and because anyone writing a second Freenet app
against this SDK will hit all four.

Each was isolated against a local-only node with two clients, not inferred from
a failure in the browser.

## 1. `put` of a contract the node already holds never answers

A `put` whose contract is already in the store is answered with an **update**
response, not a put response. The SDK's `put()` is waiting on its put queue, so
nothing settles it and it rejects after its 30-second timeout:

```
A: first put (contract does not exist yet)   put: OK in 21ms
B: put the SAME contract again               [B] onContractUpdate
                                             put: Request timeout after 30001ms
```

The response *arrives* — `onContractUpdate` fires — it is just not the one the
promise is waiting for. So a second peer must not create a room that exists.
Hence join-before-create: `get` first, and create only on `missing contract`.

This looks like an SDK bug rather than intended behaviour, and is worth
reporting upstream.

## 2. A missing contract fails fast and says so

Usefully, the other half is cheap:

```
GET a contract that does not exist:  client error: missing contract: D48Wny… after 1ms
then PUT it:                         OK in 28ms
```

One millisecond, and an error whose text can be matched. That is what makes
join-before-create practical rather than a 30-second stall for whoever arrives
first.

## 3. The `subscribe` flag on `get` and `put` does not deliver notifications

This is the expensive one. `GetRequest(key, fetchContract, subscribe, …)` has a
`subscribe` flag, it is accepted, the get succeeds — and no update notification
ever arrives. Only an explicit `subscribe()` registers for them:

| how the peer subscribed | notifications on a later update |
|---|---|
| `get(key, false, **true**, false)` | **0** |
| `subscribe(key)` | 1 |
| `get(key, false, false, false)` then `subscribe(key)` | 1 |

Worse, asking both ways leaves the peer with **no** notifications at all: the
node treats it as already subscribed and the explicit `subscribe()` registers
nothing. A room joined that way looks joined and is deaf, which is why the first
version of the proof had one tab hear the other and not the reverse.

So: pass `subscribe: false` everywhere, and subscribe exactly once, explicitly.

## 4. A notification carries the whole state, not the delta

With two clients subscribed and each publishing in turn:

```
+  537ms A: update (A speaks)
+  552ms [A] NOTIFICATION (1 envelope)
+  552ms [B] NOTIFICATION (1 envelope)
+ 3054ms B: update (B speaks)
+ 3064ms [A] NOTIFICATION (2 envelopes)
+ 3064ms [B] NOTIFICATION (2 envelopes)
```

The second notification carries two envelopes — the merged state — not the one
envelope that changed. Both subscribers are notified, including the one that
made the change. A reader therefore has to be idempotent about what it is
handed: `Rendezvous#deliver` de-duplicates on the signature, which it would need
to do anyway, since the same envelope also arrives in the state read at join.

## Reproducing

The probes were throwaway scripts against `freenet local --ws-api-port <port>`
with its own `--config-dir`, `--data-dir` and `--log-dir`. `test/proof.mjs`
starts a node the same way; the quickest way to re-measure any of the above is
to copy that setup and drive two `FreenetWsApi` clients against it from Node,
with `ws` supplying the `WebSocket` global.
