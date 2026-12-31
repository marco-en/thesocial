// Telling a running page that a new version of the app has been published —
// the Freenet build's replacement for the service worker's update path
// (docs/FREENET.md §7.3).
//
// A web container is a contract, and the app is its state: a header, the
// archive, and a version the publisher signs. A page served out of that
// contract can therefore watch *itself*. It subscribes to its own contract and
// the node pushes the new state the moment `fdev website update` lands, so
// there is no interval to tune and no check to miss — the page learns sooner
// than the worker on the web does, where a tab finds out when it next looks.
//
// What it does with that is src/new-build.js's rule, the same one the worker
// obeys: reload if nobody has touched this page, and otherwise leave it,
// because the next load gets the new version from the node anyway. There is no
// cache to swap and nothing to activate, so "take the new build" is a reload.
//
// # The notification comes before the files do
//
// It cannot reload *on* the notification, and that is the one thing here that
// had to be measured rather than assumed. The contract's state changes the
// instant `fdev website update` returns — the version in it is new and every
// subscriber is told — but the node went on serving the previous archive for
// about half a minute afterwards (26 s, measured; the state and the files are
// two sides of the node and they are not in step). A page that reloads at once
// is served the build it already had, reads the new version out of the
// contract on the way up, and concludes it is current: the update is not late,
// it is lost, and nothing says so.
//
// So the notification is a signal to start looking, not to reload. The page
// keeps the `index.html` the node served it, asks for it again every few
// seconds once a new version appears, and reloads when the answer changes.
// index.html names every hashed asset of a build, so "the document changed" is
// exactly "a different build is being served" — and a publish that does not
// change it is a publish a reload would not change either.
//
// # Costs, all measured
//
//   - The notification carries the **whole** container state, not a delta:
//     ~680 kB per publish per open page, over loopback. Cheap, and another
//     reason to keep the bundle small.
//   - This is a second socket to the node, beside the store's and the
//     rendezvous's. The node is on the same machine; a shared socket would
//     couple three unrelated features to each other's reconnects.
//   - The contract key is read out of the page's own URL. Nothing else in the
//     page knows which version it is: the archive is served as files, and the
//     version lives only in the state's metadata.

import * as cborg from 'cborg';
import { ContractKey, DisconnectRequest, FreenetWsApi, GetRequest, SubscribeRequest } from '@freenetorg/freenet-stdlib';

import { allowReload, untouched, watchForInteraction } from './new-build.js';

const RECONNECT_BASE_MS = 5_000;
const RECONNECT_MAX_MS = 5 * 60_000;
/** How often the page asks whether the new build is being served yet. */
const SERVED_EVERY_MS = 3_000;
/**
 * And how many times. A publish whose index.html is byte-for-byte the previous
 * one — a rebuild of the same sources — would otherwise leave a page asking
 * for ever about a difference there is nothing to see. Two hundred asks is
 * some ten minutes, against a lag measured in tens of seconds.
 */
const SERVED_TRIES = 200;

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The version a container's state carries, or null if these are not the bytes
 * of one.
 *
 * The layout is `[u64 BE metadata length][CBOR metadata][u64 BE archive
 * length][tar.xz]`, and the metadata is `{ version, signature }` with the
 * version a Unix timestamp that every publish must raise (docs/FREENET.md
 * §7.1). Only the first few hundred bytes are read: the archive behind them is
 * the whole app, and this is called on every notification.
 *
 * Null rather than an exception for anything unexpected, because the one thing
 * this must never do is take the page down over a state it did not understand.
 */
export function versionOf(state) {
  const bytes = state instanceof Uint8Array ? state : Uint8Array.from(state ?? []);
  if (bytes.length < 9) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const length = Number(view.getBigUint64(0, false));
    if (!Number.isSafeInteger(length) || length <= 0 || 8 + length > bytes.length) return null;
    const metadata = cborg.decode(bytes.subarray(8, 8 + length));
    const version = metadata?.version;
    return Number.isFinite(version) ? version : null;
  } catch {
    return null;
  }
}

/**
 * Watch this page's own contract and take a new version of the app when one is
 * published.
 *
 * Nothing here is awaited by the startup path and nothing here throws into it:
 * an app that cannot watch for updates is an app that updates on the next
 * load, which is what every page did before this existed.
 *
 * @param {object}     options
 * @param {Uint8Array} options.contractId  this page's 32-byte contract instance id
 * @param {string}     [options.host]      the node's authority; defaults to the page's
 * @param {Function}   [options.openSocket] ({ url, handler }) => a node client, for tests
 * @param {Function}   [options.reload]    what taking a new version does
 * @param {Function}   [options.mayReload] the src/new-build.js rule, for tests
 * @param {Function}   [options.servedDocument] () => the index.html the node is serving now
 * @param {Function}   [options.wait]      (ms) => Promise, for tests
 * @param {Function}   [options.onVersion] (version, { first }) => void, for tests
 * @returns {{ stop: Function, version: Function }}
 */
export function watchForNewVersion({
  contractId,
  host = globalThis.location?.host,
  // An empty auth token: inside the container the node injects the real one
  // into the socket URL, and the app may not choose its own.
  openSocket = ({ url, handler }) => new FreenetWsApi(url, handler, ''),
  reload = () => globalThis.location.reload(),
  mayReload = () => untouched() && allowReload(),
  // The page's own document, asked for again: its own URL without the hash,
  // which is by construction the one this page was served from. `no-store`
  // because the answer is the question — a cached copy of the old build would
  // say the old build is still being served for ever.
  servedDocument = async () => {
    const here = globalThis.location;
    const response = await fetch(new URL(here.pathname + here.search, here.href), { cache: 'no-store' });
    return response.ok ? response.text() : null;
  },
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onVersion = () => {},
} = {}) {
  if (!(contractId instanceof Uint8Array) || contractId.length !== 32) {
    throw new Error('the update watch needs this page\'s 32-byte contract id');
  }
  // The key of a contract whose code we do not have, and do not need: a get or
  // a subscribe addresses the instance, and the code part is what a *put*
  // would need (freenet-signaling.js builds the whole key because it creates
  // its contracts).
  const key = new ContractKey(contractId);
  const instance = hex(contractId);

  let api = null;
  let running = 0; // version this page is on, 0 until the first read
  let retries = 0;
  let timer = null;
  let stopped = false;
  let connecting = null;
  let served = null; // the document this page is running, as the node serves it
  let waiting = false;

  watchForInteraction();

  /** A version from the node: the first one is ours, a later one is news. */
  const sawVersion = (version) => {
    if (version === null || version <= running) return;
    const first = running === 0;
    running = version;
    onVersion(version, { first });
    // The version this page was *served* is the first one read, whatever it
    // is: nothing in the page says which version it is running, so the answer
    // is "the one the node had when it started".
    if (first) return;
    takeWhenServed();
  };

  /**
   * Wait for the node to catch up with its own contract, then take the new
   * build. See the note at the top: the state is new before the files are, by
   * about half a minute, and reloading in between loses the update rather than
   * delaying it.
   *
   * The rule is applied at the end rather than at the start, so somebody who
   * begins typing during the wait keeps their draft — and the build they held
   * back is on the next load, which by then is being served.
   */
  async function takeWhenServed() {
    if (waiting) return;
    waiting = true;
    try {
      // A page that never learned which document it is running cannot tell a
      // new one from its own. Asking now is the last chance to find out; if
      // that fails too, this version is one the next load will bring.
      served ??= await servedDocument().catch(() => null);
      if (served === null) return;
      for (let i = 0; i < SERVED_TRIES && !stopped; i++) {
        await wait(SERVED_EVERY_MS);
        if (stopped) return;
        const now = await servedDocument().catch(() => null);
        if (now === null || now === served) continue;
        if (mayReload()) reload();
        return;
      }
    } finally {
      waiting = false;
    }
  }

  /** The open connection, or a readable failure: the socket can go between any two awaits. */
  const node = () => {
    if (!api) throw new Error('no connection to the node');
    return api;
  };

  const read = async () => {
    // Subscribe before reading, as the rendezvous does and for the same
    // reason: a publish between the read and the subscription would otherwise
    // be the one this page never hears about, and it would wait for the one
    // after it.
    await node().subscribe(new SubscribeRequest(key, []));
    const got = await node().get(new GetRequest(key, false, false, false));
    sawVersion(versionOf(got?.state ?? []));
  };

  const connect = () =>
    (connecting ??= (async () => {
      try {
        const url = new URL(`ws://${host}/v1/contract/command`);
        await new Promise((resolve, reject) => {
          api = openSocket({
            url,
            handler: {
              onOpen: () => resolve(),
              onClose: () => {
                reject(new Error('the node closed the connection'));
                dropped();
              },
              // Per request, not per socket: see the note in
              // freenet-signaling.js, where treating this as a dead connection
              // cost a day.
              onErr: () => {},
              onContractPut: () => {},
              onContractGet: () => {},
              onContractUpdate: () => {},
              onContractUpdateNotification: (res) => {
                if (hex(res?.key?.bytes?.() ?? new Uint8Array()) !== instance) return;
                const update = res.update?.updateData;
                sawVersion(versionOf(update?.state ?? update?.delta ?? []));
              },
              onContractNotFound: () => {},
              onDelegateResponse: () => {},
            },
          });
        });
        retries = 0;
        await read();
        // After the first read, so that a page which cannot be told its
        // version does not pay for a fetch it will never compare.
        served ??= await servedDocument().catch(() => null);
      } finally {
        connecting = null;
      }
    })());

  /**
   * The socket has gone, so the subscription has too. Try again, slowly: a
   * missed update costs a page one version until its next load, which is
   * exactly what the web build's worker costs when a check fails.
   */
  function dropped() {
    api = null;
    if (stopped) return;
    clearTimeout(timer);
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** retries++) * (0.75 + Math.random() / 2);
    timer = setTimeout(() => !stopped && connect().catch(() => dropped()), delay);
  }

  connect().catch(() => dropped());

  return {
    /** The version this page is running, or 0 before the first read. */
    version: () => running,
    stop() {
      stopped = true;
      clearTimeout(timer);
      // A real request, and its rejection caught: `disconnect` encodes a
      // flatbuffer, so an empty object throws — asynchronously, which no
      // try/catch around the call can see (freenet-signaling.js found this).
      api?.disconnect?.(new DisconnectRequest('leaving'))?.catch?.(() => {});
      api = null;
    },
  };
}
