// Is there a Freenet node on this machine to talk to?
//
// Tiny on purpose, and separate from freenet-signaling.js, which imports
// Freenet's WebSocket SDK — a dependency the ordinary web build must not carry
// just to ask a question whose answer is usually no (bootstrap.js imports that
// module dynamically, and only once the answer is yes).
//
// # Why the open web asks at all
//
// Inside a container the node is a certainty: it is what served the page. On
// the open web it is a possibility, and one worth checking, because a reader
// running a node is a bridge between the tracker population and the Freenet
// population — and without bridges those are two social networks rather than
// one (docs/FREENET.md §12, network.js).
//
// # Why a probe rather than just trying
//
// FreenetSignaling reconnects for ever with a backoff, which is the right
// behaviour for a node that was there and went away. For a node that was never
// there it would be a reconnect loop shipped to everybody, so the question is
// asked once, cheaply, before that machinery is started at all.
//
// Nothing leaves the machine: `127.0.0.1` is answered by the loopback
// interface or by nothing. A browser permits the socket from an HTTPS page
// because localhost is a potentially-trustworthy origin, and `connect-src` in
// public/_headers already allows it.

/** Where a Freenet node listens unless it was told otherwise. */
export const DEFAULT_NODE_HOST = '127.0.0.1:7509';

/** Hostnames a browser and a Freenet node both treat as this machine. */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Whether a page on this origin could use a node even if one is running.
 *
 * Measured, and the reason this check exists at all: a node answers the client
 * API only to a loopback `Origin`. `http://127.0.0.1:4173` and
 * `http://localhost:4173` complete the handshake; `https://thesocial.website`,
 * `http://example.com` and an opaque `null` are refused with 403, and
 * `--allowed-host` does not change it, because that flag is about the `Host`
 * header (docs/FREENET.md §12.5).
 *
 * So asking from a public page is not merely futile, it is the wrong thing to
 * do: a page that opens a socket to `127.0.0.1` every minute is doing what
 * localhost port-scanning looks like, and in an app whose whole argument is
 * that it carries nobody's traffic, behaving like that for no possible benefit
 * is not a trade worth making. A page served from this machine asks; a page
 * served from the internet does not.
 *
 * @param {string} [hostname] defaults to the page's
 */
export const canReachNode = (hostname = globalThis.location?.hostname ?? '') => LOOPBACK.has(hostname);

/** The node's client API endpoint on `host`. */
export const nodeUrl = (host = DEFAULT_NODE_HOST) => `ws://${host}/v1/contract/command`;

/** How long to wait for the handshake before deciding there is nothing there. */
export const PROBE_TIMEOUT_MS = 2_000;

/**
 * Whether a node answers on `host`: true when the WebSocket handshake
 * completes, false on refusal, error or timeout. Never throws, and always
 * closes the socket it opened.
 *
 * A node that answers the handshake is not yet a node that works — the auth
 * token could be refused, the version could be wrong — so this is a cheap
 * first filter and not a guarantee. What follows it reports its own failures
 * (`freenetStatus()`), which is where a node that answers and then refuses
 * everything becomes visible.
 *
 * @param {object}   [options]
 * @param {string}   [options.host]       authority to try
 * @param {number}   [options.timeoutMs]
 * @param {Function} [options.open]       (url) => a WebSocket, for tests
 * @returns {Promise<boolean>}
 */
export function nodeReachable({ host = DEFAULT_NODE_HOST, timeoutMs = PROBE_TIMEOUT_MS, open } = {}) {
  const openSocket = open ?? ((url) => new globalThis.WebSocket(url));
  return new Promise((resolve) => {
    let socket;
    let settled = false;
    const done = (answer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // close() on a socket still opening is legal and aborts the attempt.
      try {
        socket?.close();
      } catch {
        // A socket that cannot be closed is one that is already gone.
      }
      resolve(answer);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    try {
      socket = openSocket(nodeUrl(host));
    } catch {
      return done(false); // a URL the browser will not even try
    }
    socket.onopen = () => done(true);
    socket.onerror = () => done(false);
    socket.onclose = () => done(false);
  });
}

/**
 * Ask until a node answers, then stop asking: `onFound(host)` runs once.
 *
 * Starting the node after the app is the ordinary case — the person reads a
 * post, then remembers their node is not running — and a reader should not
 * have to know that a reload is what makes the app notice. So the question is
 * asked again on a slow interval, which costs one refused loopback connection
 * a minute and no traffic at all.
 *
 * @returns {Function} stop(): ask no more (wire this into shutdown)
 */
export function findNode({ host = DEFAULT_NODE_HOST, onFound, everyMs = 60_000, probe = nodeReachable } = {}) {
  let stopped = false;
  let timer = null;
  const attempt = async () => {
    if (stopped) return;
    if (await probe({ host })) {
      if (stopped) return;
      stopped = true;
      await onFound(host);
      return;
    }
    if (!stopped) timer = setTimeout(attempt, everyMs);
  };
  attempt();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
