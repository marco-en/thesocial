// Blocking and muting (DESIGN.md §7.3): the message, what it does to the
// store, how it follows a person's devices, and the counts the interface
// weighs over the people you follow.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity } from '../src/core/identity.js';
import { Blocks } from '../src/core/blocks.js';
import { blocksOf, buildViews } from '../src/core/views.js';
import { Rooms } from '../src/net/rooms.js';
import { PushOutbox } from '../src/core/push-outbox.js';
import { generateVapidKeys } from '../src/core/push.js';
import { wakePayloadOf } from '../src/core/wake.js';
import { createDevice, createMediaNode, fakeImage, until } from './helpers.js';

async function setup() {
  const [alice, bob, carol, dave] = await Promise.all([createIdentity(), createIdentity(), createIdentity(), createIdentity()]);
  const backend = new MemoryBackend();
  const store = new Store(backend);
  await store.open();
  const pub = (who, type, body, options) => store.publish(who, type, body, options);
  const blocks = await new Blocks({ backend, store, identity: alice }).open();
  // What the interface passes publishing through (src/ui/state/actions.js).
  const publish = async (type, body) => Boolean(await pub(alice, type, body));
  return { alice, bob, carol, dave, backend, store, pub, blocks, publish };
}

const views = (store, me, blocks) => buildViews(store, me, { hidden: (person) => blocks.isHidden(person) });

test('blocksOf: latest wins, across a person’s device logs, self-blocks ignored', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  // Real timestamps throughout: a log's time never goes backwards (§3.2), so a
  // message dated 1970 behind one dated today still counts as today.
  const t = Date.now();
  const phone = await createDevice(alice);
  await pub(alice, 'device', phone.link, { ts: t });

  await pub(alice, 'block', { target: bob.id, value: true }, { ts: t + 1 });
  await pub(alice, 'block', { target: carol.id, value: true }, { ts: t + 1 });
  await pub(alice, 'block', { target: alice.id, value: true }, { ts: t + 1 });
  // The phone takes one back later: a person's logs are merged by time (§3.2).
  await pub(phone.identity, 'block', { target: carol.id, value: false }, { ts: t + 2 });

  assert.deepEqual([...blocksOf(store, alice.id).keys()], [bob.id], 'carol unblocked from the other device');
  // Blocking a device key blocks its person.
  await pub(alice, 'block', { target: phone.identity.author, value: true }, { ts: t + 3 });
  assert.deepEqual([...blocksOf(store, alice.id).keys()], [bob.id], 'blocking our own device is still a self-block');
});

test('a blocked log is purged, refused on arrival, and wanted again after unblocking', async () => {
  const { alice, bob, store, pub, blocks, publish } = await setup();
  await pub(bob, 'profile', { name: 'Bob', enc: bob.encryptionPublicKey });
  const { msg: post } = await pub(bob, 'post', { text: 'before' });
  assert.equal(store.entries(bob.id).length, 2);
  const seen = store.version;

  assert.ok(await blocks.block(bob.id, publish));
  assert.ok(blocks.isBlocked(bob.id));
  assert.equal(store.entries(bob.id).length, 0, 'their log is purged');
  assert.equal(store.get(post.id), undefined);
  assert.ok(store.version > seen, 'a purge changes the store’s version, which a shrunk size would not');
  assert.ok(!(bob.id in store.clock()), 'and leaves the clock: `have` is what we will serve');

  // What arrives next is refused: not stored, and not reported as a gap, so
  // nothing asks a peer for it again.
  const result = await store.ingest(post);
  assert.equal(result.status, 'refused');
  assert.equal(store.entries(bob.id).length, 0);

  assert.ok(await blocks.unblock(bob.id, publish));
  assert.ok(!blocks.isBlocked(bob.id));
  const again = await store.ingest(post);
  assert.equal(again.status, 'gap', 'the log is wanted again, and arrives from seq 1');
  assert.equal(again.have, 0);
});

test('a block from another device of ours purges here too, and survives a restart', async () => {
  const { alice, bob, backend, store, pub, blocks } = await setup();
  const phone = await createDevice(alice);
  await pub(alice, 'device', phone.link);
  await pub(bob, 'post', { text: 'hi' });

  // Published in the phone's log, as replication would deliver it.
  await pub(phone.identity, 'block', { target: bob.id, value: true });
  await until(() => blocks.isBlocked(bob.id), { message: 'the block to take effect here' });
  assert.equal(store.entries(bob.id).length, 0);

  // A fresh page load with the same database: the logs it knew of stay refused
  // even though the root log that linked them has gone with the purge.
  const reopened = new Store(backend);
  await reopened.open();
  const after = await new Blocks({ backend, store: reopened, identity: alice }).open();
  assert.ok(after.isBlocked(bob.id));
  assert.ok(after.refuses(bob.id));
  assert.equal((await reopened.ingest((await pub(bob, 'post', { text: 'again' })).msg)).status, 'refused');
});

test('a blocked person’s device logs are refused with them', async () => {
  const { alice, bob, store, pub, blocks, publish } = await setup();
  const bobsPhone = await createDevice(bob);
  await pub(bob, 'device', bobsPhone.link);
  const { msg } = await pub(bobsPhone.identity, 'post', { text: 'from the phone' });
  assert.equal(store.entries(bobsPhone.identity.author).length, 1);

  await blocks.block(bob.id, publish);
  assert.equal(store.entries(bobsPhone.identity.author).length, 0, 'every log of theirs is purged');
  assert.ok(blocks.refuses(bobsPhone.identity.author), 'and stays refused once the links are gone');
  assert.equal((await store.ingest(msg)).status, 'refused');
});

test('muting hides without telling anyone, and keeps replicating', async () => {
  const { alice, bob, store, pub, blocks } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  await pub(bob, 'post', { text: 'still here' });

  await blocks.mute(bob.id);
  assert.ok(blocks.isMuted(bob.id));
  assert.ok(blocks.isHidden(bob.id));
  assert.ok(!blocks.isBlocked(bob.id));
  assert.ok(!blocks.refuses(bob.id), 'a mute carries no refusal');
  assert.equal(store.entries(bob.id).length, 1, 'and purges nothing');
  assert.equal(blocksOf(store, alice.id).size, 0, 'nothing is published');

  const v = views(store, alice.id, blocks);
  assert.equal(v.homeFeed().length, 0, 'their posts leave the feed');
  assert.ok(!v.knownAuthors().has(bob.id));
  assert.equal(v.nameOf(bob.id), null); // no profile published; names still resolve when there is one

  await blocks.unmute(bob.id);
  assert.equal(views(store, alice.id, blocks).homeFeed().length, 1);
});

test('neither blocking nor muting can hide ourselves', async () => {
  const { alice, store, pub, blocks, publish } = await setup();
  await pub(alice, 'post', { text: 'mine' });
  await blocks.mute(alice.id);
  assert.equal(await blocks.block(alice.id, publish), false);
  assert.ok(!blocks.isHidden(alice.id));
  assert.equal(views(store, alice.id, blocks).homeFeed().length, 1);
});

test('a hidden person leaves feeds, replies and rewisps, and takes their rewispers with them', async () => {
  const { alice, bob, carol, store, pub, blocks } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  await pub(alice, 'follow', { target: carol.id, following: true });
  const { id: badPost, msg: badMsg } = await pub(carol, 'post', { text: 'from carol' });
  const { id: good } = await pub(bob, 'post', { text: 'from bob' });
  const ref = { id: badPost, author: badMsg.author };

  // Bob passes Carol's post on, and Carol answers Bob.
  await pub(bob, 'rewisp', { target: ref, value: true });
  await pub(carol, 'post', { text: 'a reply', reply: { parent: { id: good, author: bob.id }, root: { id: good, author: bob.id } } });

  // Carol's post (with Bob's rewisp folded into it), Bob's post, Carol's reply
  // to Bob — a reply to someone you follow is in the home feed (§4.3).
  const before = views(store, alice.id, blocks);
  assert.equal(before.homeFeed().length, 3);
  assert.equal(before.replyCountOf(good), 1);

  await blocks.mute(carol.id);
  const after = views(store, alice.id, blocks);
  assert.deepEqual(
    after.homeFeed().map((item) => item.id),
    [good],
    'their post is gone, and so is the rewisp that pointed at it',
  );
  assert.equal(after.replyCountOf(good), 0, 'their replies are gone');
  assert.equal(after.repliesTo(good).length, 0);
  // Their own page still shows their posts: going there is a deliberate act.
  assert.equal(after.personFeed(carol.id).length, 1);
});

test('block counts are weighed over the people you follow, never globally', async () => {
  const { alice, bob, carol, dave, store, pub, blocks } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  await pub(alice, 'follow', { target: carol.id, following: true });
  await pub(bob, 'block', { target: dave.id, value: true });
  await pub(carol, 'block', { target: dave.id, value: true });
  // A stranger's block, and one from someone Alice follows, taken back again.
  const stranger = await createIdentity();
  await pub(stranger, 'block', { target: dave.id, value: true });

  const v = views(store, alice.id, blocks);
  assert.equal(v.blockedBy(dave.id).size, 3, 'every block we hold');
  assert.deepEqual([...v.blockersAmongFollows(dave.id)].sort(), [bob.id, carol.id].sort());

  await pub(carol, 'block', { target: dave.id, value: false });
  assert.equal(views(store, alice.id, blocks).blockersAmongFollows(dave.id).size, 1, 'latest wins');

  // Nobody you follow is ever demoted for you, however many blocks they draw.
  await pub(bob, 'block', { target: carol.id, value: true });
  assert.equal(views(store, alice.id, blocks).blockersAmongFollows(carol.id).size, 0);
  assert.equal(views(store, alice.id, blocks).blockersAmongFollows(alice.id).size, 0);
});

test('a blocked person loses their room and is never wanted', async () => {
  const { alice, bob, carol, store, pub, blocks, publish } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  await pub(alice, 'follow', { target: carol.id, following: true });

  const joined = new Set();
  const network = { joinRoom: (a) => joined.add(a), leaveRoom: (a) => joined.delete(a) };
  let wanted = new Set();
  const swarm = { setWanted: (set) => (wanted = set) };
  const rooms = new Rooms({ network, swarm, store, me: alice.id, grace: 0, isBlocked: (p) => blocks.isBlocked(p) }).start();
  assert.ok(joined.has(bob.id) && wanted.has(bob.id));

  await blocks.block(bob.id, publish);
  rooms.update();
  assert.ok(!wanted.has(bob.id), 'not asked for from any peer');
  assert.equal(rooms.reason(bob.id), 'leaving');
  assert.ok(joined.has(carol.id), 'the others are untouched');
  rooms.stop();
});

test('blocking somebody drops the key that rings their phone', async () => {
  const { alice, bob, carol, backend, store, blocks, publish } = await setup();
  const outbox = await new PushOutbox({ backend, store, identity: alice, fetch: async () => ({ ok: true, status: 201 }), auto: false }).open();
  // What bootstrap.js wires: a block is not a state in which to be holding a
  // key that wakes somebody (docs/NOTIFICATIONS.md §5.3, §7).
  blocks.on('change', () => {
    for (const person of outbox.people()) if (blocks.isBlocked(person)) outbox.forget(person);
  });

  const exp = Date.now() + 7 * 24 * 3600 * 1000;
  const sub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: 'B'.repeat(87), auth: 'C'.repeat(22) });
  await outbox.keyFrom(bob.id, wakePayloadOf({ sub: sub(1), vapid: await generateVapidKeys(), exp }));
  await outbox.keyFrom(carol.id, wakePayloadOf({ sub: sub(2), vapid: await generateVapidKeys(), exp }));
  assert.deepEqual(outbox.people().sort(), [bob.id, carol.id].sort());

  await blocks.block(bob.id, publish);
  assert.deepEqual(outbox.people(), [carol.id], 'bob’s key is gone, and nobody else’s');
  assert.equal(outbox.keysFor(bob.id).length, 0);

  // Unblocking does not give it back: there is no copy of it here to give,
  // and the only way to hold one again is for Bob to hand over a new one.
  await blocks.unblock(bob.id, publish);
  assert.equal(outbox.keysFor(bob.id).length, 0);
  outbox.stop();
});

test('a purge drops the images of the log it dropped', async () => {
  const { exchange, media, store, blobs } = await createMediaNode();
  const other = await createIdentity();
  const { bytes, hash, image } = await fakeImage(1000);
  await store.publish(other, 'post', { text: 'look', images: [image] });
  await blobs.put(hash, bytes);
  assert.ok(blobs.has(hash));
  assert.ok(media.index.has(hash));

  await store.purge(other.id);
  assert.ok(!media.index.has(hash), 'nothing declares a size for it, so nothing asks for it');
  await until(() => !blobs.has(hash), { message: 'the bytes to go' });
  assert.equal(media.status(hash), 'idle');
  media.stop();
  exchange.stop();
});
