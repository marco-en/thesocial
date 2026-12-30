// What the probe measures, and why each number matters to the decision in
// docs/FREENET.md §6.1.
//
// The question is whether a web app inside Freenet's sandbox — which has no
// IndexedDB — can keep The Social's local replica in a delegate's secret store
// instead. If it can, nothing has to move into a contract and nothing has to
// become permanent. So the numbers worth having are the ones that would stop
// that: a value ceiling below a photo, a key-count cap below a feed, a round
// trip so slow that a timeline read becomes a wait, or a store that forgets.
//
// Everything is reported rather than asserted. The runner decides what passes;
// the page's job is to come back with measurements even when something fails,
// because "set refused at 1 MiB" is the answer, not an error.

import { KvStore, fnv1a, OP, STATUS } from './kv.js';

const sockets = [];
const RealWebSocket = window.WebSocket;
window.WebSocket = function (url, protocols) {
  sockets.push(String(url));
  return new RealWebSocket(url, protocols);
};
window.WebSocket.prototype = RealWebSocket.prototype;

const report = {
  done: false,
  error: null,
  stage: 'starting',
  phase: null,
  delegateKey: null,
  origin: null,
  sockets,
  latency: null,
  sizes: [],
  keyCount: null,
  persisted: null,
  log: [],
};
window.__probe = report;

setInterval(() => {
  try {
    parent.postMessage({ __probeReport: JSON.parse(JSON.stringify(report, (k, v) => (typeof v === 'bigint' ? String(v) : v))) }, '*');
  } catch {}
}, 250);

const say = (msg) => {
  report.log.push(msg);
  const el = document.getElementById('log');
  if (el) el.textContent = report.log.join('\n');
};

const params = new URLSearchParams(location.search);
/** `write` fills the store, `read` checks it again after a node restart. */
const phase = params.get('phase') ?? 'write';
report.phase = phase;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const percentile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))];

/** Deterministic bytes, so the digest can be recomputed in a later phase. */
function pattern(n, seed = 1) {
  const out = new Uint8Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) {
    x = (x * 1664525 + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

const KEEP_KEY = 'persist/canary';
const KEEP_SIZE = 64 * 1024;

async function main() {
  const wasm = new Uint8Array(await (await fetch('./kvprobe.wasm')).arrayBuffer());

  // Each ceiling here is found by crossing it, and crossing one takes the
  // socket down with it: the node answers an over-large message or an
  // over-long delegate call with a connection-level error, after which every
  // request on that socket fails. So a phase that goes looking for a limit gets
  // a socket of its own, and the next phase opens a fresh one against the same
  // delegate. Registering again is how a reload would start anyway, and it
  // keeps the secrets already stored — which is itself one of the things worth
  // knowing.
  const freshStore = async () => {
    const kv = new KvStore({ wasm, log: say });
    await kv.open();
    await kv.register();
    return kv;
  };

  const kv = await freshStore();
  report.delegateKey = kv.encodedKey;
  say(`delegate ${kv.encodedKey}`);
  report.stage = 'connecting';

  // Does the node tell the delegate who is asking? If it does, a delegate can
  // refuse apps that are not the one it belongs to, which is what makes a
  // shared store safe to put an identity in. If it does not, every app on the
  // node that knows the delegate's bytes shares its secrets.
  report.stage = 'origin';
  report.origin = await kv.whoami();
  say(`origin as the delegate sees it: ${report.origin.kind} ${report.origin.id ?? ''}`);

  if (phase === 'snoop') {
    // The same page, served from a *different* web contract, registering the
    // same delegate bytes and reaching for the first app's canary.
    //
    // This is the question that decides whether an identity may be kept here at
    // all. A delegate's key is `blake3(code_hash || parameters)` — public,
    // derivable by anyone holding the wasm — so if the node scopes secrets by
    // delegate key alone, every app on the node that has the bytes shares the
    // store. If it scopes them per app, or if `origin` can be trusted to refuse
    // on, the store is private to the app that wrote it.
    report.stage = 'snoop';
    const got = await kv.get(KEEP_KEY).catch((e) => {
      report.snoopError = String(e?.message ?? e);
      return null;
    });
    report.snoop = {
      origin: report.origin,
      found: got !== null,
      bytes: got?.length ?? 0,
      intact: got !== null && fnv1a(got) === fnv1a(pattern(KEEP_SIZE, 7)),
      keysVisible: (await kv.list('').catch(() => [])).length,
    };
    say(`as another app: ${JSON.stringify(report.snoop)}`);
    report.stage = 'done';
    report.done = true;
    return;
  }

  if (phase === 'read') {
    // Second run, after the node has been restarted: is the store still there?
    report.stage = 'persistence';
    const got = await kv.get(KEEP_KEY);
    report.persisted = {
      found: got !== null,
      bytes: got?.length ?? 0,
      intact: got !== null && fnv1a(got) === fnv1a(pattern(KEEP_SIZE, 7)),
      keysUnderPrefix: (await kv.list('persist/')).length,
    };
    say(`after restart: ${JSON.stringify(report.persisted)}`);
    report.stage = 'done';
    report.done = true;
    return;
  }

  // 1. Leave the canary for the restart phase, and leave it *first*. Measuring
  //    a ceiling means crossing it, and crossing the transport's ceiling kills
  //    the socket — so anything a later phase depends on is written before any
  //    phase that can fail. (It was written last in the first version of this
  //    file, and a 64 MiB value took the socket down with the canary unwritten,
  //    which reported as "the store did not survive a restart" when nothing had
  //    been stored to survive.)
  report.stage = 'persistence';
  await kv.set(KEEP_KEY, pattern(KEEP_SIZE, 7));
  say('left a canary for the restart check');

  // 2. Round-trip cost. A store read on the critical path is the thing that
  //    decides whether this is a backend or a bottleneck, so measure the
  //    smallest possible call: the floor, with no payload to blame.
  report.stage = 'latency';
  const small = pattern(32);
  await kv.set('latency/probe', small);
  const serial = [];
  for (let i = 0; i < 100; i++) {
    const t = performance.now();
    await kv.get('latency/probe');
    serial.push(performance.now() - t);
  }
  // The same calls again, all in flight at once. If concurrency helps, the cost
  // is the round trip; if it does not, the node is serialising, and a backend
  // has to batch rather than pipeline.
  const t0 = performance.now();
  await Promise.all(Array.from({ length: 100 }, () => kv.get('latency/probe')));
  const parallelTotal = performance.now() - t0;
  report.latency = {
    serialMedianMs: +median(serial).toFixed(3),
    serialP95Ms: +percentile(serial, 95).toFixed(3),
    serialTotalMs: +serial.reduce((a, b) => a + b, 0).toFixed(1),
    parallel100TotalMs: +parallelTotal.toFixed(1),
  };
  say(`latency: median ${report.latency.serialMedianMs}ms, 100 serial ${report.latency.serialTotalMs}ms, 100 parallel ${report.latency.parallel100TotalMs}ms`);

  // 3. The value ceiling.
  //
  //    Three different limits hide here and are reported apart: whether the
  //    node will *store* the bytes (`set`, then `len` and a digest computed
  //    inside the delegate), whether it will *return* them (a full `get`, with
  //    the digest compared in the page), and whether the *socket* will carry a
  //    message that big at all. The third is not the store's: the JS client
  //    chunks anything over 512 KiB into 256 KiB pieces and the node refuses
  //    more than 256 of them, so one request or response cannot exceed 64 MiB
  //    however much the store would have accepted. That ceiling belongs to the
  //    WebSocket API and applies to contract state the same way.
  //
  //    A photo is ~2 MB and a video far more, so the ladder has to reach well
  //    past both before any of this matters.
  report.stage = 'sizes';
  const sizeStore = await freshStore();
  const ladder = [1, 16, 64, 256, 1024, 4096, 16384, 32768, 65536].map((k) => k * 1024);
  for (const size of ladder) {
    const key = `size/${size}`;
    const value = pattern(size, size);
    const expected = fnv1a(value);
    const entry = { bytes: size };
    try {
      const t = performance.now();
      await sizeStore.set(key, value);
      entry.setMs = +(performance.now() - t).toFixed(1);
      entry.stored = true;
      entry.len = await sizeStore.len(key);
      entry.digestInNode = String(await sizeStore.sum(key)) === String(expected);
      const t2 = performance.now();
      const back = await sizeStore.get(key);
      entry.getMs = +(performance.now() - t2).toFixed(1);
      entry.returned = back?.length ?? 0;
      entry.digestInPage = back !== null && fnv1a(back) === expected;
      await sizeStore.del(key);
    } catch (err) {
      entry.stored = false;
      entry.error = String(err?.message ?? err);
    }
    report.sizes.push(entry);
    say(`size ${size}: ${JSON.stringify(entry)}`);
    if (!entry.stored) {
      // Past a ceiling. Which one is the useful part: the SDK's own chunk cap
      // names itself in the message, and it is a different fact from the store
      // refusing the bytes.
      entry.transportCeiling = /total_chunks|chunk/i.test(entry.error ?? '');
      break;
    }
  }

  // 4. How many keys, and how many writes fit in one delegate call.
  //
  //    `list_secrets` is documented as "capped by the host" with no number, and
  //    a backend that enumerates a feed needs that number. The writes are
  //    batched inside the delegate rather than looped from here, so this
  //    measures the store and not 5,000 round trips — but a delegate call is
  //    itself time-boxed, and one batch of 5,000 writes exceeds the budget and
  //    is killed with "execution timeout". That ceiling matters as much as the
  //    key cap does: it is the largest write batch a backend may submit, so it
  //    is measured by climbing rather than assumed.
  report.stage = 'keys';
  report.keyCount = { batches: [], written: 0, listed: null, cap: null };
  const keyStore = await freshStore();
  for (const batch of [100, 500, 1000, 2000]) {
    const t = performance.now();
    try {
      const written = await keyStore.fill(`many/${batch}/`, batch, pattern(64, 3));
      report.keyCount.batches.push({ asked: batch, written, ms: +(performance.now() - t).toFixed(1) });
      report.keyCount.written += written;
      say(`batch of ${batch}: wrote ${written} in ${(performance.now() - t).toFixed(0)}ms`);
      if (written < batch) break;
    } catch (err) {
      report.keyCount.batches.push({ asked: batch, written: null, error: String(err?.message ?? err) });
      say(`batch of ${batch}: ${err?.message ?? err}`);
      break;
    }
  }

  // Count them with a socket that the batch ladder cannot have broken.
  try {
    const listStore = await freshStore();
    const listed = await listStore.list('many/');
    const all = await listStore.list('');
    report.keyCount.listed = listed.length;
    report.keyCount.cap = all.length;
    say(`list: ${listed.length} under many/, ${all.length} in total`);
  } catch (err) {
    report.keyCount.listError = String(err?.message ?? err);
  }

  report.stage = 'done';
  report.done = true;
}

main().catch((err) => {
  report.error = String(err?.stack ?? err?.message ?? err);
  report.done = true;
  say(`ERROR ${report.error}`);
});
