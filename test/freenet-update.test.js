// Noticing that a new version of the app has been published, inside a Freenet
// container, where there is no service worker to notice it (src/freenet-update.js).
//
// The node's side of this is measured rather than guessed: a page subscribed
// to its own contract is sent the whole new state the moment `fdev website
// update` lands, and the version is a Unix timestamp in the state's metadata
// (docs/FREENET.md §7.3). test/e2e/freenet-update.js does that for real, with
// a node and a browser. What is left for here is the part that decides: which
// version this page is on, which notification is about it, and when a running
// page may be reloaded under its reader.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cborg from 'cborg';

import { versionOf, watchForNewVersion } from '../src/freenet-update.js';
import { allowReload, resetInteraction, untouched, watchForInteraction } from '../src/new-build.js';

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (text) => Uint8Array.from(text.match(/../g).map((pair) => parseInt(pair, 16)));

const ID = new Uint8Array(32).fill(7);
const OTHER = new Uint8Array(32).fill(9);

/**
 * A web container's state, as `fdev website publish` writes it:
 * `[u64 BE metadata length][CBOR metadata][u64 BE archive length][tar.xz]`.
 * The archive here is four bytes of nothing — this module never looks past the
 * metadata, and the test would otherwise be carrying a megabyte around.
 */
function container(version, { archive = new Uint8Array([1, 2, 3, 4]) } = {}) {
  const metadata = cborg.encode({ version, signature: new Uint8Array(64) });
  const bytes = new Uint8Array(8 + metadata.length + 8 + archive.length);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, BigInt(metadata.length), false);
  bytes.set(metadata, 8);
  view.setBigUint64(8 + metadata.length, BigInt(archive.length), false);
  bytes.set(archive, 16 + metadata.length);
  return bytes;
}

/** A node that holds one version of one site and can publish another. */
class FakeNode {
  constructor(version = 1_000) {
    this.state = container(version);
    this.clients = [];
    this.subscriptions = [];
    this.gets = 0;
  }

  client(handler) {
    const node = this;
    const client = {
      handler,
      async subscribe(request) {
        node.subscriptions.push(hex(Uint8Array.from(request.key.instance.data)));
      },
      async get(request) {
        node.gets += 1;
        assert.equal(hex(Uint8Array.from(request.key.instance.data)), hex(ID), 'a page reads its own contract');
        return { state: Array.from(node.state) };
      },
      disconnect(request) {
        // As in test/freenet-signaling.test.js: the SDK packs a flatbuffer
        // here, so anything without `pack` throws asynchronously and ends the
        // run. Asking for the real request is how that stays fixed.
        assert.equal(typeof request?.pack, 'function', 'disconnect needs a real DisconnectRequest');
        node.clients = node.clients.filter((other) => other !== client);
      },
    };
    this.clients.push(client);
    return client;
  }

  /** What a publish looks like from a subscriber: the whole state, again. */
  publish(version, { instance = ID } = {}) {
    this.state = container(version);
    const state = Array.from(this.state);
    for (const client of this.clients) {
      client.handler.onContractUpdateNotification({
        key: { bytes: () => instance },
        update: { updateData: { state } },
      });
    }
  }

  drop() {
    for (const client of [...this.clients]) client.handler.onClose(1006, 'gone');
    this.clients = [];
  }
}

/**
 * The watcher, wired to a fake node, with every decision it makes recorded.
 *
 * `site` is what the node's *web* side is serving — deliberately separate from
 * the contract state, because the two are not in step: the state is new about
 * half a minute before the files are (docs/FREENET.md §7.2), and a page that
 * reloads in between gets the build it already had.
 */
function watching(node, options = {}) {
  resetInteraction();
  const reloads = [];
  const versions = [];
  const site = { document: 'the index.html of build a', asked: 0 };
  const watch = watchForNewVersion({
    contractId: ID,
    host: 'node.invalid',
    openSocket: ({ handler }) => {
      handler.onOpen();
      return node.client(handler);
    },
    reload: () => reloads.push(Date.now()),
    mayReload: () => true,
    servedDocument: async () => {
      site.asked += 1;
      return site.document;
    },
    // No waiting: the step between asks is a real node's lag, and a test that
    // sat through it would sit through ten minutes of it.
    wait: async () => {},
    onVersion: (version, { first }) => versions.push({ version, first }),
    ...options,
  });
  return { watch, reloads, versions, site };
}

/**
 * Let the connect-subscribe-get chain settle.
 *
 * Microtasks rather than a timeout: one of these tests runs the clock itself,
 * and a `setTimeout` that waits for a clock nobody is winding never returns.
 * Nothing here is waiting on time — the fake node answers at once.
 */
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

// --- reading a version out of a container ---------------------------------

test('the version is read from the container header, and nothing else is', () => {
  assert.equal(versionOf(container(1_798_693_632)), 1_798_693_632);
  assert.equal(versionOf(container(1_798_693_633, { archive: new Uint8Array(100_000) })), 1_798_693_633);
});

test('bytes that are not a container give no version rather than an exception', () => {
  for (const [what, bytes] of [
    ['nothing', new Uint8Array()],
    ['a header and no metadata', new Uint8Array(8)],
    ['a length longer than the state', fromHex('00000000ffffffff' + '00'.repeat(8))],
    ['metadata that is not CBOR', fromHex('0000000000000004' + 'ffffffff')],
    ['a rendezvous room, which is a contract too', cborg.encode([{ from: new Uint8Array(32) }])],
  ]) {
    assert.equal(versionOf(bytes), null, what);
  }
});

// --- what a page does with it ---------------------------------------------

test('a page subscribes to its own contract and reads the version it is serving', async (t) => {
  const node = new FakeNode(1_000);
  const { watch, reloads, versions } = watching(node);
  t.after(() => watch.stop());
  await settle();

  assert.deepEqual(node.subscriptions, [hex(ID)]);
  assert.equal(node.gets, 1);
  assert.equal(watch.version(), 1_000);
  assert.deepEqual(versions, [{ version: 1_000, first: true }]);
  // Nothing was published: the version it found is the one it is running.
  assert.deepEqual(reloads, [], 'the first read must never reload the page');
});

test('a published version takes the page to it, once the node serves it', async (t) => {
  const node = new FakeNode(1_000);
  const { watch, reloads, site } = watching(node);
  t.after(() => watch.stop());
  await settle();

  node.publish(1_001);
  await settle();
  assert.deepEqual(reloads, [], 'the state is new; the files are not, and a reload now loses the update');
  assert.ok(site.asked > 1, 'the page should be asking whether the new build is being served');

  site.document = 'the index.html of build b';
  await settle();
  assert.equal(reloads.length, 1, 'the new build is being served: take it');
  assert.equal(watch.version(), 1_001);
});

test('a version whose build is never served does not reload the page', async (t) => {
  // A rebuild of the same sources: the version is higher and index.html is
  // identical, so there is nothing a reload would change. The page must stop
  // asking rather than wait for ever.
  const node = new FakeNode(1_000);
  const { watch, reloads, site } = watching(node);
  t.after(() => watch.stop());
  await settle();

  node.publish(1_001);
  for (let i = 0; i < 400; i++) await settle();
  assert.deepEqual(reloads, []);
  assert.ok(site.asked >= 200, `the page gave up after ${site.asked} asks`);
  assert.ok(site.asked <= 220, `the page asked ${site.asked} times, which is not giving up`);
});

test('a page nobody has touched is reloaded; one somebody is using is left alone', async (t) => {
  for (const [touched, expected] of [
    [false, 1],
    [true, 0],
  ]) {
    const node = new FakeNode(1_000);
    const { watch, reloads, site } = watching(node, { mayReload: () => !touched });
    t.after(() => watch.stop());
    await settle();
    node.publish(1_001);
    site.document = 'the index.html of build b';
    await settle();
    assert.equal(reloads.length, expected, touched ? 'a draft must not be thrown away' : 'nothing to lose');
    // Either way the page knows: the next load gets the new version from the
    // node, because a container has no cache to be stale (docs/FREENET.md §7.2).
    assert.equal(watch.version(), 1_001);
  }
});

test('the same version again, or an older one, is not news', async (t) => {
  const node = new FakeNode(1_000);
  const { watch, reloads } = watching(node);
  t.after(() => watch.stop());
  await settle();

  node.publish(1_000);
  node.publish(999);
  await settle();
  assert.deepEqual(reloads, [], 'only a higher version is a new build');
});

test('a notification about another contract is not about this page', async (t) => {
  const node = new FakeNode(1_000);
  const { watch, reloads } = watching(node);
  t.after(() => watch.stop());
  await settle();

  // The same socket carries the store's and the rendezvous's notifications in
  // a real build; a room's update must not look like a deploy.
  node.publish(2_000, { instance: OTHER });
  await settle();
  assert.deepEqual(reloads, []);
  assert.equal(watch.version(), 1_000);
});

test('a page whose socket died notices what was published while it was away', async (t) => {
  const node = new FakeNode(1_000);
  const { watch, reloads, site } = watching(node);
  t.after(() => watch.stop());
  await settle();

  // The clock only from here: the reconnect is the one thing in this module
  // that waits, and waiting five seconds for it is not a test anybody runs.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  node.drop();
  node.state = container(1_002); // published while nobody was listening
  site.document = 'the index.html of build b'; // and by now it is being served
  t.mock.timers.tick(10_000);
  await settle();

  assert.equal(node.subscriptions.length, 2, 'a dropped subscription is taken again');
  assert.equal(reloads.length, 1, 'the version missed while the socket was down is still a new version');
});

// --- the rule both mechanisms obey ----------------------------------------

test('a page may take a new build twice in a minute, and not a third time', () => {
  // The guard against a reload loop, which would be invisible and total: the
  // app would never finish starting. Shared with the service worker's path
  // (src/new-build.js), and the only part of it that keeps state.
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
  assert.equal(allowReload(storage), true);
  assert.equal(allowReload(storage), true);
  assert.equal(allowReload(storage), false, 'a third swap in the same minute is a loop');
});

test('a page with no storage to remember in still updates', () => {
  // Every Freenet container is a sandboxed frame with an opaque origin, where
  // sessionStorage throws on sight (docs/FREENET.md §2). The guard is a safety
  // net, not the mechanism.
  const hostile = {
    getItem() {
      throw new Error('blocked origin');
    },
    setItem() {
      throw new Error('blocked origin');
    },
  };
  assert.equal(allowReload(hostile), true);
});

test('a page whose sessionStorage throws on sight is still allowed to update', () => {
  // Not the same test as the one above: there the *call* throws, here reading
  // the property does, which is what a sandboxed frame with an opaque origin
  // does — every Freenet container. Written because the guard once took the
  // store as a default argument, where a `try` cannot reach it: the exception
  // came out of the update watch's notification handler and the page stayed
  // on the old build with nothing in the console.
  const had = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      throw new Error('Failed to read the \'sessionStorage\' property: access denied for this document origin.');
    },
  });
  try {
    assert.equal(allowReload(), true);
  } finally {
    if (had) Object.defineProperty(globalThis, 'sessionStorage', had);
    else delete globalThis.sessionStorage;
  }
});

test('a page is untouched until somebody touches it', () => {
  resetInteraction();
  const handlers = [];
  watchForInteraction({ addEventListener: (type, fn) => handlers.push([type, fn]) });
  assert.deepEqual(
    handlers.map(([type]) => type),
    ['pointerdown', 'keydown', 'touchstart'],
  );
  assert.equal(untouched(), true);
  handlers[1][1](); // a keystroke: there is a draft now
  assert.equal(untouched(), false);
  resetInteraction();
});
