// Whether this runtime will let the app keep anything.
//
// The Social is local-first: the identity, the logs and the blobs live in
// IndexedDB on the device, and there is no copy anywhere else. A browser that
// refuses storage cannot run the app at all — not in a degraded way, not
// read-only — so this is asked at startup, before a profile is taken from
// another tab.
//
// **Presence is not the question.** `indexedDB` is defined in every browser the
// app supports, including the ones that will not let it be used. A page inside
// a sandboxed iframe without `allow-same-origin` has an opaque origin, and the
// browser denies an opaque origin all persistent storage: `indexedDB` is there,
// and `indexedDB.open()` throws `SecurityError`. Freenet's web container serves
// pages exactly that way (docs/FREENET.md §2), and private browsing modes have
// their own versions of the same refusal. So the only honest test is to open a
// database and see.
//
// Both failure shapes are real and neither can be assumed: the refusal is
// *thrown* by `open()` in a sandboxed frame, and *reported* on the request in
// browsers that fail asynchronously. A probe that only handles one reports the
// other as a pass.

/** The probe's own database, kept out of the way of a profile's. */
const PROBE_DB = 'p2p-social/support-probe';

/**
 * How long a probe is given. A browser that neither succeeds nor fails is
 * treated as a failure: an app that hangs on startup is worse than one that
 * says it cannot run, and there is nothing to wait for.
 */
const PROBE_TIMEOUT_MS = 5000;

/**
 * Try to open, and then throw away, a database of our own.
 *
 * @returns {Promise<null | string>} null if storage works, else the browser's
 *   own reason, which is worth showing: it is the only part of this that says
 *   *why*, and it cannot be translated because the browser wrote it.
 */
async function probeIndexedDb(scope, timeoutMs) {
  const idb = scope.indexedDB;
  if (!idb) return 'This browser has no IndexedDB.';

  let request;
  try {
    // Denied synchronously in an opaque origin, which is the Freenet case.
    request = idb.open(PROBE_DB, 1);
  } catch (err) {
    return reasonOf(err);
  }

  const failure = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve('Opening a database timed out.'), timeoutMs);
    const settle = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    request.onsuccess = () => settle(null);
    request.onerror = () => settle(reasonOf(request.error));
    // A fresh database is never blocked, but a leaked probe from an earlier
    // run could be: that is a refusal to open as much as any other.
    request.onblocked = () => settle('Opening a database was blocked.');
  });
  if (failure) return failure;

  // Clean up after ourselves. A probe database that outlives the probe is
  // harmless — the name is fixed, so a leaked one is reused rather than
  // multiplied — which is why neither of these is worth failing over.
  try {
    request.result.close();
    idb.deleteDatabase(PROBE_DB);
  } catch {
    /* nothing to do, and nothing that matters */
  }
  return null;
}

/** A DOMException's own words, or a last resort. */
function reasonOf(err) {
  const message = err?.message || err?.name;
  return message ? String(message) : 'Storage is not available.';
}

/**
 * What stops this runtime from keeping data, if anything.
 *
 * `scope` is injectable so the refusals can be tested without a browser that
 * performs them — the whole point of this module is the case the test
 * environment does not reproduce.
 *
 * The message keys are spelled out rather than derived from one another, so
 * that searching for `boot.noStorageText` finds the place it is used — which
 * matters in a project whose catalogues are checked for keys nothing reads
 * (test/i18n.test.js).
 *
 * @returns {Promise<null | { titleKey: string, textKey: string, detail: string }>}
 *   null if the app can store what it needs.
 */
export async function storageProblem(scope = globalThis, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const detail = await probeIndexedDb(scope, timeoutMs);
  if (detail === null) return null;
  return { titleKey: 'boot.noStorage', textKey: 'boot.noStorageText', detail };
}
