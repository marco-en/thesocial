// Network: which discovery mechanisms run, and whether what they find ends up
// in one place (src/net/network.js).
//
// This file exists because of a bug it would have caught. `enableInternet()`
// used to choose *one* mechanism — Freenet contracts where the build had them,
// WebTorrent trackers everywhere else — and since only a container build had
// them, the app shipped as two social networks that could not see each other:
// a reader on Freenet and a reader on the web never met, never replicated, and
// could not link a device across, because a pairing room is a direct meeting
// that no amount of gossip stands in for (docs/FREENET.md §12).
//
// Nothing was wrong in either mechanism, which is why every test of each of
// them passed. The error was in the module that chooses between them, and that
// module had no test. So the thing proved here is composition: both doors open
// at once, both find peers, and both hand them to the same swarm.
//
// Node has no RTCPeerConnection, so peers are fakes that "connect" by matching
// an offer to an answer — the same trick tracker-signaling.test.js uses. The
// tracker is the real mock tracker and the node is the shared fake, so each
// mechanism runs its own protocol for real.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Emitter } from '../src/core/emitter.js';
import { randomId } from '../src/core/encoding.js';
import { AUTHOR_TOPIC_PREFIX, GLOBAL_TOPIC, Network, PAIRING_TOPIC_PREFIX, authorTopic } from '../src/net/network.js';
import { startMockTracker } from '../scripts/lib/mock-tracker.js';
import { FakeNode, MIDWAY, WASM } from './freenet-fakes.js';
import { until, sleep } from './helpers.js';

const descriptions = new Map(); // sdp token -> FakePeer

/** Pretends to be a Peer: an offer/answer pair "connects" the two objects. */
class FakePeer extends Emitter {
  constructor({ initiator }) {
    super();
    this.initiator = initiator;
    this.state = 'connecting';
    this.remote = null;
    this.timer = setTimeout(() => this.state === 'connecting' && this.close(), 3000);
  }

  #describe(type) {
    const sdp = randomId(12);
    descriptions.set(sdp, this);
    return { type, sdp };
  }

  async createOffer() {
    return this.#describe('offer');
  }

  async acceptOffer(offer) {
    this.remote = descriptions.get(offer.sdp);
    if (!this.remote) throw new Error('unknown offer');
    return this.#describe('answer');
  }

  async acceptAnswer(answer) {
    const other = descriptions.get(answer.sdp);
    if (!other || other.remote !== this) throw new Error('unknown answer');
    this.remote = other;
    setTimeout(() => {
      if (this.state !== 'connecting' || other.state !== 'connecting') return this.close();
      for (const peer of [this, other]) {
        peer.state = 'open';
        peer.emit('open');
      }
    }, 5);
    return true;
  }

  send() {}

  close() {
    if (this.state === 'closed') return;
    this.state = 'closed';
    clearTimeout(this.timer);
    this.emit('close');
    this.remote?.close();
  }
}

/** Enough of a Swarm for Network: it records what it is given. */
function fakeSwarm() {
  return {
    added: [],
    evicted: 0,
    get size() {
      return this.added.filter((peer) => peer.state === 'open').length;
    },
    add(peer) {
      this.added.push(peer);
    },
    holders: () => 0,
    evictOne() {
      this.evicted += 1;
    },
    close() {},
    sources() {
      return this.added.map((peer) => peer.source).sort();
    },
  };
}

/**
 * A Network wired to fakes. `node` is a FakeNode to reach Freenet rooms
 * through and `trackers` the mock tracker's URL; leaving either out is how a
 * test says that mechanism is not available to this peer.
 *
 * `contract: false` wires the node up but withholds the contract, which is the
 * open web before the probe has answered: a node is there to be found, and this
 * copy of the app does not know it yet.
 */
function network({ node = null, contract = true, trackers = [], useTrackers = true, namespace, ...options } = {}, t) {
  const swarm = fakeSwarm();
  const net = new Network({
    swarm,
    trackers,
    useTrackers,
    namespace,
    joinGlobal: false,
    rendezvousWasm: node && contract ? WASM : null,
    makePeer: ({ initiator }) => new FakePeer({ initiator }),
    trackerOptions: { minAnnounceInterval: 100 },
    freenetOptions: node
      ? {
          host: 'node.invalid',
          now: () => MIDWAY,
          openSocket: ({ handler }) => {
            handler.onOpen();
            return node.client(handler);
          },
        }
      : {},
    ...options,
  });
  t.after(() => net.stop());
  return { net, swarm };
}

const tracker = await startMockTracker({ interval: 1 });
test.after(() => tracker.close());

const ns = () => `test-${randomId(8)}`;
const peerAuthor = 'author-under-test';

// --- which doors are opened -----------------------------------------------

test('on the web with a node, both doors are opened — not one instead of the other', async (t) => {
  const { net } = network({ node: new FakeNode(), trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  assert.equal(net.trackersEnabled, true, 'the trackers must not be dropped because a node turned up');
  assert.equal(net.freenetEnabled, true, 'the node must be used when there is one');
  assert.equal(net.internetEnabled, true);
});

test('on the web with no node, the trackers alone answer the question', async (t) => {
  const { net } = network({ trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  assert.equal(net.trackersEnabled, true);
  assert.equal(net.freenetEnabled, false, 'nothing to connect to, so nothing is connected to');
  assert.equal(net.freenetAvailable, false);
});

test('in a container the trackers are not merely off but never started', async (t) => {
  const { net } = network({ node: new FakeNode(), trackers: [tracker.url], useTrackers: false, namespace: ns() }, t);
  await net.enableInternet();
  assert.equal(net.trackersEnabled, false, 'a socket to a tracker is refused there; starting one would be a lie');
  assert.equal(net.freenetEnabled, true);
  assert.deepEqual(
    net.trackerStatus().map((row) => row.url),
    ['ws://node.invalid/v1/contract/command'],
    'and no tracker is reported as something this copy is connected to',
  );
});

test('switching network discovery off stops both, and on starts both again', async (t) => {
  const { net } = network({ node: new FakeNode(), trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  net.disableInternet();
  assert.equal(net.trackersEnabled, false);
  assert.equal(net.freenetEnabled, false, 'a switch that leaves one mechanism running is a switch that lies');
  assert.equal(net.internetEnabled, false);
  await net.enableInternet();
  assert.equal(net.trackersEnabled && net.freenetEnabled, true);
});

test('the status list names everything peers are being looked for through', async (t) => {
  const { net } = network({ node: new FakeNode(), trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  const urls = net.trackerStatus().map((row) => row.url);
  assert.equal(urls.length, 2, 'one row per mechanism');
  assert.equal(urls[0], tracker.url);
  assert.equal(urls[1], 'ws://node.invalid/v1/contract/command');
});

// --- a node that turns up later --------------------------------------------

test('a node found after start joins the rooms already joined, and takes nothing from the trackers', async (t) => {
  // The open web's ordinary case: the app starts, the trackers carry it, and a
  // probe finds a node a moment later (src/net/freenet-node.js). The rooms
  // joined in between must not have to be rejoined by hand, or a reader who
  // started their node after the app sits in half the rooms they think they
  // are in.
  const node = new FakeNode();
  const { net } = network({ node, contract: false, trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  net.joinRoom(peerAuthor);
  net.joinPairing(`${PAIRING_TOPIC_PREFIX}${randomId(8)}`);
  assert.equal(net.freenetAvailable, false, 'no contract in hand yet');
  assert.equal(net.freenetEnabled, false);

  // Exactly what bootstrap.js does when the probe answers.
  assert.equal(await net.useRendezvous(WASM, { enable: true }), true);

  assert.equal(net.trackersEnabled, true, 'the trackers keep the rooms they already had');
  assert.equal(net.freenetEnabled, true);
  // One contract instance per topic, created on first join: the author room and
  // the pairing room. A room joined before the node turned up is a room the node
  // must now be asked about too, or the two halves stay apart.
  await until(() => node.puts.length >= 2, { message: 'both rooms opened on the node', timeout: 5000 });
});

test('a contract offered when one is already in hand changes nothing', async (t) => {
  const { net } = network({ node: new FakeNode(), trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  assert.equal(await net.useRendezvous(new Uint8Array([1, 2, 3]), { enable: true }), true);
  assert.deepEqual(
    net.trackerStatus().map((row) => row.url),
    [tracker.url, 'ws://node.invalid/v1/contract/command'],
    'a second contract would address different rooms: the first one stands',
  );
});

// --- the point of all of it -------------------------------------------------

test('a peer met through a tracker and a peer met through a contract land in the same swarm', async (t) => {
  // The bridge, which is the whole argument: one reader running a node is what
  // makes the tracker population and the Freenet population one network. If
  // this passes, a post that reaches either side reaches the other, because
  // everything below this module replicates to every peer in the swarm and
  // cannot tell them apart.
  const namespace = ns();
  const node = new FakeNode();

  const bridge = network({ node, trackers: [tracker.url], namespace, joinGlobal: true }, t);
  const onlyTrackers = network({ trackers: [tracker.url], namespace, joinGlobal: true }, t);
  const onlyFreenet = network({ node, useTrackers: false, namespace, joinGlobal: true }, t);

  await Promise.all([bridge.net.enableInternet(), onlyTrackers.net.enableInternet(), onlyFreenet.net.enableInternet()]);

  await until(() => bridge.swarm.sources().length >= 2, {
    message: 'the bridge is connected to both sides',
    timeout: 8000,
  });
  assert.deepEqual(bridge.swarm.sources(), ['freenet', 'internet'], 'one peer from each mechanism, in one swarm');
  assert.deepEqual(onlyTrackers.swarm.sources(), ['internet']);
  assert.deepEqual(onlyFreenet.swarm.sources(), ['freenet']);
});

test('a pairing room is looked in through every mechanism at once', async (t) => {
  // Linking a device is the case that broke in the wild: the new device showed
  // a code inside a container, the main device typed it on the open web, and
  // the two waited ten minutes in rooms of the same name on different
  // mechanisms. A pairing room cannot be bridged by gossip — the two devices
  // have to meet each other — so both have to be looked in.
  const namespace = ns();
  const node = new FakeNode();
  const topic = `${PAIRING_TOPIC_PREFIX}${randomId(8)}`;

  const web = network({ node, trackers: [tracker.url], namespace }, t);
  const container = network({ node, useTrackers: false, namespace }, t);
  await Promise.all([web.net.enableInternet(), container.net.enableInternet()]);

  const met = [];
  web.net.on('pairing', (peer, t2) => met.push({ side: 'web', topic: t2, peer }));
  container.net.on('pairing', (peer, t2) => met.push({ side: 'container', topic: t2, peer }));

  assert.equal(web.net.joinPairing(topic), true);
  assert.equal(container.net.joinPairing(topic), true);

  await until(() => met.length >= 2, { message: 'the two devices found each other', timeout: 8000 });
  assert.equal(web.net.trackersEnabled, true, 'and the web device kept its trackers while doing it');
  assert.deepEqual(
    met.map((m) => m.topic),
    [topic, topic],
    'the connection is reported in the pairing room, not handed to the swarm',
  );
  assert.equal(web.swarm.added.length, 0, 'a pairing connection never joins the swarm');
  assert.equal(container.swarm.added.length, 0);
});

test('an author room is joined on both mechanisms, so either can serve it', async (t) => {
  const node = new FakeNode();
  const { net } = network({ node, trackers: [tracker.url], namespace: ns() }, t);
  await net.enableInternet();
  net.joinRoom(peerAuthor);
  assert.equal(net.inRoom(peerAuthor), true);
  await until(() => node.puts.length >= 1, { message: 'the room exists on the node', timeout: 5000 });
  net.leaveRoom(peerAuthor);
  assert.equal(net.inRoom(peerAuthor), false);
  await sleep(50);
  assert.equal(net.rooms().length, 0, 'and leaving leaves it on both');
  assert.ok(authorTopic(peerAuthor).startsWith(AUTHOR_TOPIC_PREFIX));
  assert.equal(GLOBAL_TOPIC, 'global');
});
