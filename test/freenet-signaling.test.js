// Finding peers through Freenet contracts instead of trackers
// (src/net/freenet-signaling.js, src/net/freenet-room.js).
//
// What a real node does with these requests is proven elsewhere, against a real
// node: freenet/rendezvous/ runs two browsers through one, and the contract's
// merge is checked by `fdev verify-merge`. What is left to check here is the
// part that lives in the app — which rooms it decides to be in, what it puts in
// them, and whether two peers who read each other's envelopes end up with a
// connection — so the node is a fake and the peers are fakes, and nothing in
// this file needs Rust, Chrome or a socket.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EPOCH_MS, OVERLAP_MS, epochAt, epochsAt, nextEpochChange, roomId, roomKey } from '../src/net/freenet-room.js';
import { FreenetSignaling, sessionIdentity } from '../src/net/freenet-signaling.js';
import { FakeNode, MIDWAY, WASM, fakePeer, fromHex, hex, hexOf, settle, until } from './freenet-fakes.js';
import { containerContractId } from '../src/core/freenet-container.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(path.join(here, '..', 'freenet', 'rendezvous', 'test', 'fixtures', name));

// --- rooms ----------------------------------------------------------------

test('a topic and an epoch name one room, and a different epoch names another', () => {
  const a = roomId('author:x', 1000);
  const b = roomId('author:x', 1000);
  const next = roomId('author:x', 1001);
  const other = roomId('author:y', 1000);
  assert.deepEqual(a, b, 'the same topic in the same epoch must be the same room');
  assert.equal(a.length, 32);
  assert.notDeepEqual(a, next, 'a room must not survive its epoch');
  assert.notDeepEqual(a, other, 'two topics must not share a room');
});

test('the contract key derived here is the key fdev names', () => {
  // The same check `freenet/rendezvous/test/key.test.js` makes, against the
  // same fixtures, but of the app's own derivation: if Freenet ever changes
  // how a key is derived, this says so rather than the app quietly addressing
  // rooms nobody else is in.
  const wasm = new Uint8Array(fixture('contract.wasm'));
  const params = new Uint8Array(fixture('params.bin'));
  const expected = fixture('contract-id.txt').toString('utf8').trim();
  const { instance } = roomKey(wasm, params);
  // containerContractId is the app's base58 decoder, reading a contract id out
  // of a container path — which is the shape a node serves the app under.
  assert.deepEqual(instance, containerContractId(`/v1/contract/web/${expected}/index.html`));
});

test('the epochs to be in are the current one, plus the one just left during the overlap', () => {
  const base = 1_000 * EPOCH_MS;
  assert.deepEqual(epochsAt(base + OVERLAP_MS + 1), [1000], 'past the overlap, one room');
  assert.deepEqual(epochsAt(base + 1), [1000, 999], 'just after a boundary, both');
  assert.deepEqual(epochsAt(base + EPOCH_MS - 1), [1000], 'just before the next one, one');
  assert.equal(epochAt(base + 5), 1000);
});

test('the next change of that set is the end of the overlap, then the next boundary', () => {
  const base = 1_000 * EPOCH_MS;
  assert.equal(nextEpochChange(base + 1), base + OVERLAP_MS, 'inside the overlap: when it ends');
  assert.equal(nextEpochChange(base + OVERLAP_MS), base + EPOCH_MS, 'outside it: the next boundary');
});

// --- a node that is not a node --------------------------------------------

/**
 * Enough of a Freenet node to answer the four calls this module makes, holding
 * every envelope it is given and telling every subscriber about them.
 *
 * It is not the contract: the real merge keeps one envelope per (sender,
 * recipient) pair and drops what does not fit in a room, and is checked where
 * it lives. Here a room is a list, which is strictly more than the real one
 * would deliver — a reader that copes with this copes with that.
 */


async function signaling(node, { makePeer = fakePeer, ...options } = {}, t = null) {
  const peers = [];
  const side = new FreenetSignaling({
    wasm: WASM,
    identity: await sessionIdentity(),
    openSocket: ({ handler }) => {
      handler.onOpen();
      return node.client(handler);
    },
    host: 'node.invalid',
    now: () => MIDWAY,
    ...options,
    // After the options on purpose: every peer this side makes is recorded,
    // whatever kind of peer a test asks for.
    createPeer: ({ initiator }) => {
      const peer = makePeer({ initiator });
      peers.push(peer);
      return peer;
    },
  });
  side.peers = peers;
  // A room keeps a timer running until the epoch turns, so a side left behind
  // by a failed assertion keeps the test runner alive for half an hour. This is
  // how that stopped being a mystery.
  t?.after(() => side.stop());
  return side;
}

/**
 * Let everything that can happen happen, and then look. A number of turns
 * rather than a wait, because it stands before assertions that something did
 * *not* happen, and a sleep in front of every one of those would be minutes
 * across this file.
 */
// --- joining --------------------------------------------------------------

test('joining a topic creates the room contract and says hello in it', async (t) => {
  const node = new FakeNode();
  const side = await signaling(node, {}, t);
  side.join('author:x');
  await until(() => node.updates.length > 0, 'the hello to be published');

  assert.equal(node.puts.length, 1, 'the room should have been created once');
  const [id] = node.puts;
  const envelopes = node.states.get(id);
  assert.equal(envelopes.length, 1);
  assert.equal(envelopes[0].to, null, 'a hello goes to the whole room');
  assert.equal(JSON.parse(new TextDecoder().decode(envelopes[0].payload)).t, 'hello');
  side.stop();
});

test('a peer that joins during the overlap is in the room it just left as well', async (t) => {
  const node = new FakeNode();
  const inside = await signaling(node, { now: () => 1_000 * EPOCH_MS + 1 }, t);
  inside.join('author:x');
  await until(() => node.puts.length >= 2, 'both epochs to be entered');
  inside.stop();

  const later = new FakeNode();
  const after = await signaling(later, { now: () => 1_000 * EPOCH_MS + OVERLAP_MS + 1 }, t);
  after.join('author:x');
  await until(() => later.updates.length > 0, 'the hello to be published');
  await settle();
  assert.equal(later.puts.length, 1, 'past the overlap, only the current epoch');
  after.stop();
});

test('a room the app does not know about is ignored rather than answered', async (t) => {
  const node = new FakeNode();
  const side = await signaling(node, {}, t);
  side.join('author:x');
  await until(() => node.updates.length > 0, 'the room to be entered');
  node.states.set('ff'.repeat(32), []);
  node.notify('ff'.repeat(32)); // another app's contract on the same node
  await settle();
  assert.equal(node.updates.length, 1, 'nothing should have been published in reply');
  side.stop();
});

// --- meeting --------------------------------------------------------------

test('two peers in a room exchange an offer and an answer and keep one connection', async (t) => {
  const node = new FakeNode();
  const a = await signaling(node, {}, t);
  const b = await signaling(node, {}, t);
  a.join('author:x');
  await until(() => node.updates.length > 0, 'the first hello');
  b.join('author:x');

  // Whoever arrives second reads the other's hello out of the room's state and
  // dials straight away, so an ordinary meeting has one dialler and no glare.
  await until(
    () => a.peers.some((p) => p.answered) || b.peers.some((p) => p.answered),
    'an answer to be applied',
  );
  await settle();

  const live = [...a.peers, ...b.peers].filter((p) => !p.closed);
  assert.equal(live.length, 2, 'one connection, which is two peers');
  const initiators = live.filter((p) => p.initiator);
  assert.equal(initiators.length, 1, 'exactly one side initiated');
  assert.ok(initiators[0].answered, 'the initiator applied the answer');
  const responder = live.find((p) => !p.initiator);
  assert.deepEqual(responder.accepted, initiators[0].offered, 'the responder answered that offer');
});

test('when both sides dial at once, one connection survives and both agree which', async (t) => {
  // Glare: both saw the other's hello before either offer arrived. It needs
  // provoking, because the ordinary order of events does not produce it — the
  // second arrival dials before it announces itself. Here the node withholds
  // notifications until both sides have spoken, and hands each the hello
  // first, which is an order the real contract can also produce (its state is
  // ordered by sender key, which says nothing about hellos and offers).
  const node = new FakeNode();
  node.order = (envelopes) => [...envelopes].sort((x, y) => (x.to ? 1 : 0) - (y.to ? 1 : 0));
  const a = await signaling(node, {}, t);
  const b = await signaling(node, {}, t);

  a.join('author:x');
  await until(() => node.updates.length > 0, 'the first hello');
  node.hold();
  b.join('author:x');
  await until(() => node.updates.length >= 3, "b's offer and hello");
  node.release();

  await until(() => [...a.peers, ...b.peers].some((p) => p.answered), 'an answer to be applied');
  await settle();

  const live = [...a.peers, ...b.peers].filter((p) => !p.closed);
  assert.equal(live.length, 2, 'one connection, which is two peers');
  const [initiator] = live.filter((p) => p.initiator);
  assert.ok(initiator, 'exactly one side should still be initiating');
  assert.equal(live.filter((p) => p.initiator).length, 1);
  assert.ok(initiator.answered, 'the surviving initiator applied the answer');
  const lower = a.id < b.id ? a : b;
  assert.ok(lower.peers.includes(initiator), 'the smaller public key keeps the connection it initiated');
});

test('a peer counts the others in a room, and does not count itself', async (t) => {
  const node = new FakeNode();
  const a = await signaling(node, {}, t);
  const b = await signaling(node, {}, t);
  assert.equal(a.occupancy('author:x'), null, 'before joining, nothing is known');
  a.join('author:x');
  await until(() => a.occupancy('author:x') === 0, 'the empty room to be read');
  b.join('author:x');
  await until(() => a.occupancy('author:x') === 1, 'the other peer to be seen');
  // Waited for, not asserted: the two sides count on independent chains. A
  // sender is recorded only once its envelope has been verified (`opened` in
  // freenet-envelope.js), and Node runs Ed25519 on a thread pool, so whichever
  // side's verification lands first reaches 1 first. Measured on an idle
  // machine, a was first in 2 runs of 120 and b trailed it by up to three turns
  // of the event loop; under a full suite the pool is busy and that is how this
  // read 0 during a release. It is 1 either way, which is what the test is
  // about: b counts a, and does not count itself.
  await until(() => b.occupancy('author:x') === 1, 'the other peer to see us back');
  a.stop();
  b.stop();
});

test('nobody is dialled while the swarm has no room for a connection', async (t) => {
  const node = new FakeNode();
  const a = await signaling(node, { canConnect: () => false, makeRoom: () => {} }, t);
  const b = await signaling(node, {}, t);
  a.join('author:x');
  await until(() => node.updates.length > 0, 'the first hello');
  b.join('author:x');
  await until(() => b.peers.length > 0, 'the other side to dial');
  await settle();
  assert.equal(a.peers.length, 0, 'a full swarm should not have dialled');
  a.stop();
  b.stop();
});

test('a room nobody wants peers in is still joined, and nobody is dialled from it', async (t) => {
  const node = new FakeNode();
  const a = await signaling(node, { demand: () => 0 }, t);
  const b = await signaling(node, { demand: () => 0 }, t);
  a.join('author:x');
  b.join('author:x');
  await until(() => node.updates.length >= 2, 'both hellos');
  await settle();
  assert.equal(a.peers.length + b.peers.length, 0, 'neither should have dialled');
  assert.equal(a.occupancy('author:x'), 1, 'but each knows the other is there');
  a.stop();
  b.stop();
});

// --- limits ---------------------------------------------------------------

test('a room stops publishing once its budget is spent', async (t) => {
  const node = new FakeNode();
  const side = await signaling(node, {}, t);
  side.join('author:x');
  await until(() => node.updates.length > 0, 'the hello');

  // Fourteen strangers arrive and this side wants to dial every one of them:
  // a hello and fourteen offers, against a bucket of twelve. The rest are
  // dropped rather than queued — a peer not dialled this minute is dialled the
  // next, and what matters is that a crowd cannot turn into unbounded writes.
  // They are given `demand: 0` so that only the side under test publishes.
  const others = [];
  for (let i = 0; i < 14; i += 1) others.push(await signaling(node, { demand: () => 0 }, t));
  for (const other of others) other.join('author:x');
  await settle(300);

  const mine = node.updates.filter((u) => u.from === side.id);
  assert.ok(mine.length > 1, 'it should have dialled somebody');
  assert.ok(mine.length <= 12, `it published ${mine.length} times, past the budget of 12`);
  side.stop();
  for (const other of others) other.stop();
});

test('an envelope whose payload is too large for the contract is not published', async (t) => {
  const node = new FakeNode();
  const oversized = (type) => async () => ({ type, sdp: 'x'.repeat(20 * 1024) });
  const side = await signaling(
    node,
    {
      makePeer: ({ initiator }) => {
        // A session description the contract would refuse in silence, whichever
        // part this side ends up playing.
        const peer = fakePeer({ initiator });
        peer.createOffer = oversized('offer');
        peer.acceptOffer = oversized('answer');
        return peer;
      },
    },
    t,
  );
  const other = await signaling(node, {}, t);
  side.join('author:x');
  await until(() => node.updates.length > 0, 'the hello');
  other.join('author:x');
  await until(() => side.peers.length > 0, 'the oversized description to be attempted');
  await settle(60);

  assert.ok(side.peers[0].closed, 'a connection whose description cannot be sent should be given up');
  for (const envelopes of node.states.values()) {
    for (const envelope of envelopes) {
      assert.ok(envelope.payload.length <= 16 * 1024, 'an oversized payload reached the room');
    }
  }
});

test('a room that has to be created is joined rather than given up on', async (t) => {
  // The first peer in a room asks for a contract that does not exist yet. The
  // node answers with an error, and the answer must not be read as a failure:
  // it is the one case the join path is built around.
  const node = new FakeNode();
  const side = await signaling(node, {}, t);
  side.join('author:x');
  await until(() => node.updates.length > 0, 'the hello in a room it had to create');
  assert.deepEqual(side.status()[0].state, 'open', 'the connection should still be up');
  assert.equal(node.puts.length, 1);
});

test('a forged envelope is dropped even though the fake node carried it', async (t) => {
  const node = new FakeNode();
  const side = await signaling(node, {}, t);
  side.join('author:x');
  await until(() => node.updates.length > 0, 'the room to be entered');
  const [id] = [...node.states.keys()];

  const forged = {
    from: new Uint8Array(32).fill(9),
    to: null,
    seq: 1,
    payload: new TextEncoder().encode(JSON.stringify({ t: 'hello' })),
    sig: new Uint8Array(64).fill(1),
  };
  node.states.set(id, [...node.states.get(id), forged]);
  node.notify(id);
  await settle();

  assert.equal(side.occupancy('author:x'), 0, 'an unsigned hello must not count as a peer');
  assert.equal(side.peers.length, 0, 'and must not be dialled');
});
