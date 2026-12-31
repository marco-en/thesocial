// Looking for a Freenet node on this machine (src/net/freenet-node.js).
//
// The probe is what lets the ordinary web build join the Freenet half of the
// network when there is a node to join it through (docs/FREENET.md §12), so
// what matters here is that it answers at all in every case a socket can fail
// — and that a "no" is cheap, silent and repeated, rather than a reconnect loop
// or a question asked once and never again.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_NODE_HOST, PROBE_TIMEOUT_MS, canReachNode, findNode, nodeReachable, nodeUrl } from '../src/net/freenet-node.js';
import { nodeHostFrom } from '../src/bootstrap.js';

/** A socket that does whatever the test says, when the test says it. */
function fakeSocket(behave) {
  const socket = { closed: false, close: () => (socket.closed = true) };
  queueMicrotask(() => behave(socket));
  return socket;
}

test('a node that answers the handshake is reachable', async () => {
  let asked = null;
  const reachable = await nodeReachable({
    open: (url) => {
      asked = url;
      return fakeSocket((socket) => socket.onopen());
    },
  });
  assert.equal(reachable, true);
  assert.equal(asked, `ws://${DEFAULT_NODE_HOST}/v1/contract/command`);
});

test('a refused connection is a no, and the socket is let go', async () => {
  let socket;
  const reachable = await nodeReachable({
    open: () =>
      (socket = fakeSocket((s) => {
        s.onerror(new Error('ECONNREFUSED'));
      })),
  });
  assert.equal(reachable, false);
  assert.equal(socket.closed, true, 'a probe must not leave a socket behind');
});

test('a socket that closes without opening is a no', async () => {
  const reachable = await nodeReachable({ open: () => fakeSocket((s) => s.onclose()) });
  assert.equal(reachable, false);
});

test('a socket that never answers is a no, and does not hang', async () => {
  const started = Date.now();
  const reachable = await nodeReachable({ timeoutMs: 20, open: () => fakeSocket(() => {}) });
  assert.equal(reachable, false);
  assert.ok(Date.now() - started < 2_000, 'the timeout is what ends it, not the default');
  assert.equal(PROBE_TIMEOUT_MS, 2_000, 'and the default is short enough to sit in front of nothing');
});

test('a URL the browser will not even open is a no rather than a throw', async () => {
  const reachable = await nodeReachable({
    open: () => {
      throw new Error('SecurityError');
    },
  });
  assert.equal(reachable, false, 'a probe never throws: there is always an answer, and it is usually no');
});

test('only the first answer counts, however many the socket gives', async () => {
  // A real socket can fire error and then close. Resolving twice is harmless
  // for a promise, but closing twice or clearing a fired timer is the kind of
  // thing that throws in a browser.
  const reachable = await nodeReachable({
    open: () =>
      fakeSocket((s) => {
        s.onerror(new Error('first'));
        s.onclose();
        s.onopen();
      }),
  });
  assert.equal(reachable, false);
});

// --- asking again ----------------------------------------------------------

test('a node started after the app is found without a reload', async () => {
  // The ordinary case, and the reason this is a loop rather than one question:
  // somebody reads a post, remembers their node is not running, and starts it.
  // Nobody should have to know that a reload is what makes the app notice.
  const answers = [false, false, true];
  const asked = [];
  let found = null;
  const stop = findNode({
    everyMs: 1,
    probe: ({ host }) => {
      asked.push(host);
      return Promise.resolve(answers.shift() ?? false);
    },
    onFound: (host) => {
      found = host;
    },
  });
  while (found === null) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.equal(found, DEFAULT_NODE_HOST);
  assert.equal(asked.length, 3, 'asked until it got a yes');
  const after = asked.length;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(asked.length, after, 'and stopped asking once it had one');
  stop();
});

test('stopping ends the search, and a late answer does not restart it', async () => {
  const asked = [];
  let found = 0;
  const stop = findNode({
    everyMs: 1,
    probe: ({ host }) => {
      asked.push(host);
      return Promise.resolve(false);
    },
    onFound: () => (found += 1),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  stop();
  const after = asked.length;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(asked.length, after, 'a page being taken down asks nothing more');
  assert.equal(found, 0);
});

test('a node that answers the very first time is used at once', async () => {
  let found = null;
  const stop = findNode({ host: '10.0.0.1:1234', everyMs: 60_000, probe: () => Promise.resolve(true), onFound: (h) => (found = h) });
  while (found === null) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(found, '10.0.0.1:1234');
  stop();
});

// --- where to look ---------------------------------------------------------

test('the node URL is the client API endpoint on the host given', () => {
  assert.equal(nodeUrl('127.0.0.1:7509'), 'ws://127.0.0.1:7509/v1/contract/command');
  assert.equal(nodeUrl(), `ws://${DEFAULT_NODE_HOST}/v1/contract/command`);
});

test('?node= decides where to look, and ?node=off decides not to', () => {
  const host = (search) => nodeHostFrom(new URLSearchParams(search), '127.0.0.1');
  assert.equal(host(''), DEFAULT_NODE_HOST, 'the default is the port a node listens on');
  assert.equal(host('node=off'), null, 'which is how a test suite stops depending on the machine it runs on');
  assert.equal(host('node=127.0.0.1:7599'), '127.0.0.1:7599');
  assert.equal(host('node=localhost:7509'), 'localhost:7509');
  assert.equal(host('node=nonsense'), DEFAULT_NODE_HOST, 'anything unreadable falls back rather than failing to start');
  assert.equal(host('node=evil.example.com/path:1'), DEFAULT_NODE_HOST);
  assert.equal(host('node='), DEFAULT_NODE_HOST);
});

test('only a page served from this machine asks for a node at all', () => {
  // A node answers its client API to a loopback origin and refuses every other
  // with a 403 (docs/FREENET.md §12.5), so asking from a public page could not
  // work — and a page that opens a socket to a reader's 127.0.0.1 every minute
  // for no possible benefit is doing what port-scanning looks like.
  for (const hostname of ['127.0.0.1', 'localhost', '[::1]']) {
    assert.equal(canReachNode(hostname), true, `${hostname} is this machine`);
  }
  for (const hostname of ['thesocial.website', 'example.com', '192.168.1.10', '', 'notlocalhost']) {
    assert.equal(canReachNode(hostname), false, `${hostname} is not`);
  }
});

test('a ?node= in a link cannot make a public page probe a reader’s loopback', () => {
  // Checked before the override, not after: the parameter exists for test
  // suites, and a stray copy of one in a shared link must not turn it on.
  for (const search of ['', 'node=127.0.0.1:7509', 'node=off', 'node=localhost:1234']) {
    assert.equal(nodeHostFrom(new URLSearchParams(search), 'thesocial.website'), null, `?${search} on the public site`);
  }
});
