// Whether this page is being served by a Freenet node.
//
// Deliberately tiny and dependency-free. Everything else about Freenet — the
// WebSocket SDK, the delegate client, the store's own limits — is loaded only
// when the answer here is yes (bootstrap.js), because the SDK is about 230 KB
// and the ordinary web build must not carry it. Keeping the question in its own
// module is what lets that import stay dynamic.
//
// And nothing else may live here, however small and however related. This
// module is in the *entry* graph — bootstrap.js imports it statically — while
// freenet-kv.js and freenet-backend.js are in a chunk no web install ever
// fetches (vite.config.js `NOT_PRECACHED_PREFIXES`). A constant shared between
// the two sides is enough to make the bundler put this module in that chunk,
// and then the entry statically imports a file the service worker never
// precached: the app starts from the network and hangs for ever offline, with
// nothing in the console. That happened; see docs/FREENET.md §10.

/**
 * Decode base58 (Bitcoin alphabet) to bytes, or null if it is not base58.
 *
 * Here rather than from `bs58` so that asking the question costs no
 * dependency: this module is imported by every build, and the package is
 * needed only by the one that answers yes.
 */
function fromBase58(text) {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const bytes = [0];
  for (const ch of text) {
    const value = ALPHABET.indexOf(ch);
    if (value === -1) return null;
    let carry = value;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // Each leading '1' is a leading zero byte.
  for (const ch of text) {
    if (ch !== '1') break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

/**
 * This app's own contract instance id, read from the path the node serves it
 * at, or null anywhere else. `/v1/contract/web/<key>/…` is the only shape a
 * web container has, and `<key>` is base58 of the 32-byte instance id.
 *
 * The id is not a detail: it is what the store delegate is parameterised by,
 * and therefore what makes the store private to this app rather than shared
 * with every app on the node (freenet/store/src/lib.rs).
 */
export function containerContractId(pathname = globalThis.location?.pathname ?? '') {
  const match = /^\/v1\/contract\/web\/([1-9A-HJ-NP-Za-km-z]{32,64})\//.exec(pathname);
  if (!match) return null;
  const bytes = fromBase58(match[1]);
  return bytes?.length === 32 ? bytes : null;
}

/**
 * True when this page is a Freenet web container.
 *
 * Asked by modules that run under `node --test` as well as in a browser —
 * which is why the path is read through `globalThis` and defaults to nothing
 * rather than reading `location` outright. Outside a browser the answer is no,
 * and it is an answer rather than a `ReferenceError`.
 */
export const inFreenetContainer = (pathname = globalThis.location?.pathname ?? '') =>
  containerContractId(pathname) !== null;
