// Messaging stage B (docs/MESSAGING.md §18).
//
// **Release 1** is the first half of this file: every client accepts, stores,
// replicates and ignores `prekeys` and `chat`, the `strands` store exists, and
// the scoped `chave` / `cwant` frames have their wire format — all of it
// before anything writes any of them. What is tested there is mostly absence:
// that two new types in a log change nothing a client derives, and that a log
// carrying them stays readable. The cost of getting that wrong is in §18 — one
// unknown type makes every later message of that log look like a gap.
//
// **Release 2** is the second half: devices publish their bundles, sessions are
// established, and `chat` is written. The ratchet itself is in
// `test/ratchet.test.js`; what is tested here is the service around it — which
// envelope a message goes in, who a frame is addressed to, what a frame that
// has been read can never be read again, and what a backup has to carry now
// that a message key is spent on first use.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { BlobStore } from '../src/core/blobs.js';
import { createIdentity } from '../src/core/identity.js';
import { createMessage, isValidBody, signPrekeyClaim } from '../src/core/feed.js';
import { buildViews } from '../src/core/views.js';
import { Chats } from '../src/core/chats.js';
import { Sessions, PREKEY_ROTATE_MS, bundleOf } from '../src/core/sessions.js';
import { encryptImage } from '../src/core/chat.js';
import { createBackup, openBackup, restoreBackup } from '../src/core/backup.js';
import { haveFrames, msgsFrames, parseStrandFrame, wantFrames } from '../src/net/strand-frames.js';
import { MAX_CLOCK_CHARS } from '../src/net/clock.js';
import { createDevice, createNode, link, sameClock, until } from './helpers.js';

const alice = await createIdentity();
const bob = await createIdentity();
// Stands in for a rotating prekey, which is an X25519 key of its own.
const prekey = (await createIdentity()).encryptionPublicKey;

/** A `chat` body: one key entry and a padded payload, as stage B will write it. */
const chatBody = (tag = 'A', bytes = 1024) => ({
  k: [{ t: tag.repeat(11), h: 'H'.repeat(72), w: 'W'.repeat(64) }],
  c: 'C'.repeat(bytes),
});

/** A `prekeys` body for `device`, signed by it. */
async function prekeysBody(device, exp = Date.now() + 30 * 86_400_000) {
  const bundle = { ik: device.encryptionPublicKey, spk: prekey, exp };
  return { ...bundle, spkSig: await signPrekeyClaim(device.signingKey, bundle) };
}

// ------------------------------------------------------- accept and replicate

test('a log carrying chat and prekeys messages replicates whole', async () => {
  const [a, b] = await Promise.all([createNode(), createNode()]);
  await a.store.publish(a.identity, 'profile', { name: 'Alice', enc: a.identity.encryptionPublicKey });
  await a.store.publish(a.identity, 'prekeys', await prekeysBody(a.identity));
  await a.store.publish(a.identity, 'chat', chatBody());
  // The message after them is the one that would be lost if either were
  // rejected: a gap swallows everything that follows it.
  const last = await a.store.publish(a.identity, 'post', { text: 'after the new types' });

  link(a, b);
  await until(() => sameClock(a, b), { message: 'sync' });
  assert.equal(b.store.latest(a.identity.id).seq, 4);
  assert.ok(b.store.get(last.id), 'the post after the new types arrived');
  assert.deepEqual(
    b.store.entries(a.identity.id).map((entry) => entry.msg.type),
    ['profile', 'prekeys', 'chat', 'post'],
  );
});

test('a prekeys message signed by another key is refused, and the log stops there', async () => {
  const store = new Store(new MemoryBackend());
  await store.open();
  const bundle = { ik: alice.encryptionPublicKey, spk: prekey, exp: 1 };
  const forged = { ...bundle, spkSig: await signPrekeyClaim(bob.signingKey, bundle) };
  const { msg } = await createMessage(alice, null, 'prekeys', forged);
  const [result] = await store.ingestMany([JSON.parse(JSON.stringify(msg))]);
  assert.equal(result.status, 'invalid');
  assert.equal(result.reason, 'bad prekey signature');
  assert.equal(store.size, 0);
});

// ------------------------------------------------------------------- ignore

test('views derive nothing from chat and prekeys messages', async () => {
  const store = new Store(new MemoryBackend());
  await store.open();
  await store.publish(alice, 'profile', { name: 'Alice', enc: alice.encryptionPublicKey });
  await store.publish(alice, 'post', { text: 'the only post' });
  await store.publish(alice, 'prekeys', await prekeysBody(alice));
  const frame = await store.publish(alice, 'chat', chatBody());

  const v = buildViews(store, alice.id);
  assert.equal(v.nameOf(alice.id), 'Alice');
  assert.equal(v.postCountOf(alice.id), 1);
  assert.equal(v.replyCountBy(alice.id), 0);
  assert.equal(v.posts.length, 1);
  assert.equal(v.homeFeed().length, 1, 'no feed item for a frame or a bundle');
  assert.equal(v.personFeed(alice.id).length, 1);
  assert.equal(v.repliesTo(frame.id).length, 0);
  assert.deepEqual([...v.likesOf(frame.id)], []);
  assert.equal(v.threadCountOf(frame.id), 0);
});

test('the stage A conversation service ignores stage B frames', async () => {
  const backend = new MemoryBackend();
  const store = new Store(backend);
  await store.open();
  const blobs = await new BlobStore(backend).open();
  await store.publish(bob, 'profile', { name: 'Bob', enc: bob.encryptionPublicKey });
  await store.publish(bob, 'prekeys', await prekeysBody(bob));
  await store.publish(bob, 'chat', chatBody());

  const chats = await new Chats({ backend, store, blobs, identity: alice }).open();
  const view = chats.snapshot();
  assert.equal(view.conversations.length, 0, 'a chat frame is not a conversation');
  assert.equal(view.requests.length, 0, 'nor a message request');
  assert.equal(view.unreadTotal, 0);
  assert.deepEqual(await backend.loadChatMessages(), [], 'nothing opened');
  chats.stop();
});

// ------------------------------------------------------------------ strands

test('the strands store keeps logs apart from the ones this device replicates', async () => {
  const backend = new MemoryBackend();
  const store = new Store(backend);
  await store.open();
  await store.publish(alice, 'profile', { name: 'Alice', enc: alice.encryptionPublicKey });

  // A strand is an ordinary log; what makes it a strand is where it is kept.
  // (Its key exists only inside one conversation: here, Bob's stands in.)
  const first = await createMessage(bob, null, 'chat', chatBody('A'));
  const second = await createMessage(bob, { seq: 1, id: first.id }, 'chat', chatBody('B'));
  await backend.putStrandMessage({ ...second, receivedAt: 2 });
  await backend.putStrandMessage({ ...first, receivedAt: 1 });

  assert.deepEqual((await backend.loadStrand(bob.id)).map((e) => e.msg.seq), [1, 2], 'read back in seq order');
  assert.equal((await backend.loadStrands()).length, 2);
  assert.deepEqual(await backend.loadStrand(alice.id), [], 'a log with no strand entries');

  // Invisible to everything that reads the replicated logs.
  assert.deepEqual(store.authors(), [alice.id]);
  assert.deepEqual(store.clock(), { [alice.id]: 1 });
  assert.equal(store.get(first.id), undefined);
  const reopened = new Store(backend);
  await reopened.open();
  assert.deepEqual(reopened.authors(), [alice.id], 'strands are not loaded as logs');
  const v = buildViews(reopened, alice.id);
  assert.deepEqual([...v.knownAuthors()], [alice.id]);
  assert.equal(v.nameOf(bob.id), null, 'a strand is not a person');
  assert.equal(v.entryOf(first.id), null);

  await backend.deleteStrand(bob.id);
  assert.deepEqual(await backend.loadStrands(), [], 'a conversation left takes its strand with it');
});

// ----------------------------------------------------- the scoped frames

test('chave chunks a clock and the last chunk says so', () => {
  const strands = Array.from({ length: 2000 }, (_, i) => [`${i}`.padStart(43, 'S'), i + 1]);
  const frames = haveFrames(strands);
  assert.ok(frames.length > 1, 'a clock of 2000 strands needs more than one frame');
  for (const [i, frame] of frames.entries()) {
    assert.equal(frame.t, 'chave');
    assert.equal(frame.more, i < frames.length - 1 ? true : undefined);
    assert.ok(JSON.stringify(frame.have).length <= MAX_CLOCK_CHARS + 64, 'a chunk fits a frame');
  }
  assert.equal(
    frames.reduce((n, frame) => n + Object.keys(frame.have).length, 0),
    strands.length,
    'every strand is announced exactly once',
  );
});

test('cwant frames are each a complete request', () => {
  const frames = wantFrames([[alice.id, 3], [bob.id, 0]]);
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0], { t: 'cwant', have: { [alice.id]: 3, [bob.id]: 0 } });
  const parsed = parseStrandFrame(JSON.stringify(frames[0]));
  assert.equal(parsed.t, 'cwant');
  assert.equal(parsed.more, false, 'a want never promises more');
  assert.deepEqual([...parsed.have], [[alice.id, 3], [bob.id, 0]]);
});

test('cmsgs batches strand messages under the frame size', async () => {
  const big = await createMessage(bob, null, 'chat', chatBody('A', 9000));
  const msgs = Array.from({ length: 20 }, () => big.msg);
  const frames = msgsFrames(msgs);
  assert.ok(frames.length > 1, '20 full frames do not fit in one');
  assert.equal(frames.reduce((n, frame) => n + frame.msgs.length, 0), msgs.length);
  for (const frame of frames) assert.ok(JSON.stringify(frame).length <= 80 * 1024, 'a frame stays sendable');
  assert.deepEqual(msgsFrames([]), [], 'nothing to send, no frame');
});

test('a strand frame is parsed strictly, and anything else is dropped', () => {
  const have = { [alice.id]: 2 };
  assert.deepEqual([...parseStrandFrame(JSON.stringify({ t: 'chave', have, more: true })).have], [[alice.id, 2]]);
  assert.equal(parseStrandFrame(JSON.stringify({ t: 'chave', have, more: true })).more, true);
  assert.equal(parseStrandFrame(JSON.stringify({ t: 'chave', have })).more, false);

  // Bad entries inside a clock cost the entry, not the frame.
  const mixed = parseStrandFrame(JSON.stringify({ t: 'chave', have: { [alice.id]: 2, nope: 1, [bob.id]: -1 } }));
  assert.deepEqual([...mixed.have], [[alice.id, 2]]);

  for (const data of [
    'not json',
    JSON.stringify(null),
    JSON.stringify([1, 2]),
    JSON.stringify({ t: 'hello', have }), // a gossip frame has no business here
    JSON.stringify({ t: 'chave' }),
    JSON.stringify({ t: 'chave', have: [1] }),
    JSON.stringify({ t: 'cmsgs', msgs: [] }),
    JSON.stringify({ t: 'cmsgs', msgs: 'one' }),
    JSON.stringify({ t: 'cmsgs' }),
    `{"t":"chave","have":{},"pad":"${'x'.repeat(600 * 1024)}"}`,
    42,
    null,
    undefined,
  ]) {
    assert.equal(parseStrandFrame(data), null, `dropped: ${String(data).slice(0, 40)}`);
  }

  // Unknown fields are ignored, as everywhere else on the wire, so stage C
  // can add one without a protocol bump.
  assert.ok(parseStrandFrame(JSON.stringify({ t: 'cwant', have, epoch: 7 })));
});

// =================================================================== release 2
//
// Devices publish `prekeys`, sessions are established, and `chat` is written.

/**
 * A person with everything a conversation needs: a store, blobs, this device's
 * messaging keys, and the conversation service over both envelopes. `legacy`
 * leaves the ratchet out, which is exactly what a client running release 1 is.
 */
async function createPerson(name = 'Someone', { legacy = false, now = Date.now() } = {}) {
  const identity = await createIdentity();
  return openPerson(identity, name, { legacy, now });
}

async function openPerson(identity, name, { legacy = false, now = Date.now(), backend = new MemoryBackend(), seed = [] } = {}) {
  const store = new Store(backend);
  await store.open();
  const blobs = await new BlobStore(backend).open();
  // Logs this browser starts out holding: what a restore puts there before any
  // service runs, which is what decides the seq its next message takes.
  if (seed.length) await store.ingestMany(seed);
  if (name) await store.publish(identity, 'profile', { name, enc: identity.encryptionPublicKey });
  const sessions = legacy ? null : await new Sessions({ backend, store, identity }).open({ now });
  const chats = await new Chats({ backend, store, blobs, identity, sessions }).open();
  return { identity, backend, store, blobs, sessions, chats };
}

/** Copy every message of `from`'s logs into `to`'s store, as gossip would. */
const deliver = (from, to) =>
  to.store.ingestMany(from.store.authors().flatMap((author) => from.store.entries(author).map((entry) => entry.msg)));

/** Wait until `predicate()` holds, letting the conversation service's queue drain. */
async function settle(predicate, label = 'condition') {
  for (let i = 0; i < 400; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Two people who hold each other's logs, so each can address the other. */
async function twoPeople(options = {}) {
  const a = await createPerson('Alice', options.alice);
  const b = await createPerson('Bob', options.bob);
  await deliver(b, a);
  await deliver(a, b);
  return [a, b];
}

const close = (...people) => people.forEach((person) => person.chats.stop());

// ------------------------------------------------------------------ prekeys

test('a browser that has only looked publishes nothing; the bundle it owes goes out with the first message', async () => {
  const identity = await createIdentity();
  const backend = new MemoryBackend();
  const store = new Store(backend);
  await store.open();
  const sessions = await new Sessions({ backend, store, identity }).open();
  assert.equal(store.latest(identity.author), null, 'opening the site is not a log');
  assert.equal(bundleOf(store, identity.author), null);
  assert.ok(sessions.bundle.ik, 'the keys are held all the same, unpublished');

  // The person writes their profile. The bundle follows it, in the same log.
  await store.publish(identity, 'profile', { name: 'At last', enc: identity.encryptionPublicKey });
  await until(() => bundleOf(store, identity.author), { message: 'the owed bundle' });
  assert.equal(store.latest(identity.id).seq, 2, 'the profile, then the bundle');
  assert.equal(bundleOf(store, identity.author).spk, sessions.bundle.spk);
  sessions.stop();

  // And a later start, on a log that now holds something, publishes none.
  const again = await new Sessions({ backend, store, identity }).open();
  assert.equal(store.latest(identity.id).seq, 2);
  again.stop();
});

test('a device publishes a bundle of its own, once, and rotates it on schedule', async () => {
  const me = await createPerson('Alice');
  const published = bundleOf(me.store, me.identity.author);
  assert.ok(published, 'opening the service published one');
  assert.deepEqual(Object.keys(published).sort(), ['exp', 'ik', 'spk', 'spkSig']);
  assert.notEqual(published.spk, published.ik, 'the prekey is a key of its own');
  assert.equal(me.store.latest(me.identity.id).seq, 2, 'the profile, then the bundle');

  // Opening again publishes nothing: the bundle in the log is the one we hold.
  const again = await new Sessions({ backend: me.backend, store: me.store, identity: me.identity }).open();
  assert.equal(me.store.latest(me.identity.id).seq, 2);
  assert.deepEqual(again.bundle, { ik: published.ik, spk: published.spk, exp: published.exp });

  // A month later the prekey rotates; the long-term key does not (§4.2).
  const later = await new Sessions({ backend: me.backend, store: me.store, identity: me.identity }).open({
    now: Date.now() + PREKEY_ROTATE_MS + 1,
  });
  const rotated = bundleOf(me.store, me.identity.author);
  assert.equal(me.store.latest(me.identity.id).seq, 3);
  assert.equal(rotated.ik, published.ik, 'the long-term messaging key stays');
  assert.notEqual(rotated.spk, published.spk, 'the prekey does not');
  assert.ok(rotated.exp > published.exp);
  assert.equal(later.bundle.spk, rotated.spk);
  close(me);
});

test('a sender using a prekey that has since rotated is still understood', async () => {
  const [a, b] = await twoPeople();
  const old = bundleOf(a.store, b.identity.author);
  // Bob rotates while Alice still holds the bundle she replicated.
  const rotated = await new Sessions({ backend: b.backend, store: b.store, identity: b.identity }).open({
    now: Date.now() + PREKEY_ROTATE_MS + 1,
  });
  assert.notEqual(rotated.bundle.spk, old.spk);
  const bob = await openPerson(b.identity, null, { backend: b.backend });

  await a.chats.send(b.identity.id, { text: 'with the bundle I had' });
  await deliver(a, bob);
  await settle(() => bob.chats.conversation(a.identity.id).messages.length === 1, 'the message');
  assert.equal(bob.chats.conversation(a.identity.id).messages[0].text, 'with the bundle I had');
  close(a, b, bob);
});

// ------------------------------------------------------------------- writing

test('a message to someone with a bundle is a ratcheted frame, and it reads as one', async () => {
  const [a, b] = await twoPeople();
  assert.equal(a.chats.conversation(b.identity.id).encryption, 'ratchet');

  const entry = await a.chats.send(b.identity.id, { text: 'through the ratchet' });
  assert.equal(entry.msg.type, 'chat');
  assert.ok(isValidBody('chat', entry.msg.body), 'a body release 1 already accepts');
  assert.equal(entry.msg.body.k.length, 1, 'one key entry: Bob has one device, Alice none other');
  assert.equal(entry.msg.body.k[0].t.length, 11, 'an 8-byte lookup tag');
  assert.equal(entry.msg.body.k[0].h.length, 115, 'a header carrying the ephemeral');
  assert.equal(entry.msg.body.k[0].w.length, 64, 'a wrapped content key');
  assert.ok(!JSON.stringify(entry.msg).includes('through the ratchet'));
  assert.ok(!JSON.stringify(entry.msg).includes(b.identity.id), 'and it names no recipient');

  // The sender keeps the only copy it will ever have: it is not among the
  // devices its own frame is addressed to.
  const mine = a.chats.conversation(b.identity.id).messages;
  assert.equal(mine.length, 1);
  assert.deepEqual([mine[0].kind, mine[0].outgoing, mine[0].text], ['ratchet', true, 'through the ratchet']);

  await deliver(a, b);
  await settle(() => b.chats.conversation(a.identity.id).messages.length === 1, 'Bob reads it');
  const theirs = b.chats.conversation(a.identity.id).messages[0];
  assert.deepEqual([theirs.kind, theirs.outgoing, theirs.text], ['ratchet', false, 'through the ratchet']);
  assert.equal(theirs.partner, a.identity.id);
  assert.equal(b.chats.conversation(a.identity.id).legacy, false, 'nothing sealed in this conversation');
  close(a, b);
});

test('a conversation runs both ways, and a client with no ratchet is written to in sealed boxes', async () => {
  const [a, b] = await twoPeople();
  for (let i = 0; i < 3; i++) {
    await a.chats.send(b.identity.id, { text: `a${i}` });
    await deliver(a, b);
    await b.chats.send(a.identity.id, { text: `b${i}` });
    await deliver(b, a);
  }
  await settle(() => a.chats.conversation(b.identity.id).messages.length === 6, 'all six at Alice');
  await settle(() => b.chats.conversation(a.identity.id).messages.length === 6, 'all six at Bob');
  const said = (person, partner) => person.chats.conversation(partner).messages.map((m) => m.text).join(',');
  assert.equal(said(a, b.identity.id), 'a0,b0,a1,b1,a2,b2');
  assert.equal(said(b, a.identity.id), 'a0,b0,a1,b1,a2,b2');

  // Someone running release 1 publishes no bundle, so there is nothing to
  // ratchet to and the message goes in the envelope they can read (§4.2).
  const old = await createPerson('Oldbuild', { legacy: true });
  await deliver(old, a);
  await deliver(a, old);
  assert.equal(a.chats.conversation(old.identity.id).encryption, 'sealed');
  const sealed = await a.chats.send(old.identity.id, { text: 'in a sealed box' });
  assert.equal(sealed.msg.type, 'dm');
  await deliver(a, old);
  await settle(() => old.chats.conversation(a.identity.id).messages.length === 1, 'the old client reads it');
  assert.equal(old.chats.conversation(a.identity.id).messages[0].kind, 'sealed');
  close(a, b, old);
});

test('a conversation that began sealed continues ratcheted, and says both things', async () => {
  // Bob is on release 1 when the conversation starts, and updates after.
  const a = await createPerson('Alice');
  const b = await createPerson('Bob', { legacy: true });
  await deliver(b, a);
  await deliver(a, b);
  await a.chats.send(b.identity.id, { text: 'while you were on the old build' });
  await deliver(a, b);
  await settle(() => b.chats.conversation(a.identity.id).messages.length === 1, 'the sealed message');
  b.chats.stop();

  const bob = await openPerson(b.identity, null, { backend: b.backend });
  await deliver(bob, a);
  await a.chats.send(b.identity.id, { text: 'and now with keys that change' });
  await deliver(a, bob);
  await settle(() => bob.chats.conversation(a.identity.id).messages.length === 2, 'both messages');

  const conversation = bob.chats.conversation(a.identity.id);
  assert.deepEqual(conversation.messages.map((m) => m.kind), ['sealed', 'ratchet']);
  assert.equal(conversation.encryption, 'ratchet', 'the next one is a frame');
  assert.equal(conversation.legacy, true, 'and the history still holds a sealed message');
  close(a, bob);
});

test('writing is refused with a reason when neither envelope is possible', async () => {
  const a = await createPerson('Alice');
  const stranger = await createIdentity();
  const before = a.store.latest(a.identity.author).seq;
  await assert.rejects(() => a.chats.send(stranger.id, { text: 'hello?' }), { code: 'chat.noKey' });
  await assert.rejects(() => a.chats.send('not-an-id', { text: 'hello?' }), { code: 'chat.badPartner' });
  assert.equal(a.store.latest(a.identity.author).seq, before, 'nothing was published');
  assert.equal(a.chats.canWriteTo(stranger.id), false);
  close(a);
});

// ------------------------------------------------------------- what others see

test('a stranger replicating the conversation can read nothing of it', async () => {
  const [a, b] = await twoPeople();
  const relay = await createPerson('Relay');
  await a.chats.send(b.identity.id, { text: 'private' });
  await deliver(a, relay);
  await settle(() => !relay.chats.scanning, 'the relay to finish scanning');

  assert.equal(relay.chats.snapshot().conversations.length, 0, 'nothing to show');
  assert.equal(relay.chats.snapshot().requests.length, 0, 'and nothing to accept');
  const frame = relay.store.entries(a.identity.author).find((e) => e.msg.type === 'chat');
  assert.ok(frame, 'it does hold the frame');
  assert.deepEqual(await relay.backend.loadChatSessions(), [], 'a frame from strangers starts no session');
  close(a, b, relay);
});

test('a frame whose payload claims another sender is refused after it is opened', async () => {
  const [a, b] = await twoPeople();
  const mallory = await createPerson('Mallory');
  await deliver(mallory, a);
  await deliver(a, mallory);
  await deliver(b, mallory);

  // Mallory has a session with Bob and writes him a frame claiming to be from
  // Alice. It opens for Bob — it was written for him — and is then thrown away,
  // because `from` is not the person whose log it sits in (§5).
  const forged = await mallory.sessions.seal(b.identity.id, framePlaintext(a.identity.id, b.identity.id, 'trust me'));
  await mallory.store.publish(mallory.identity, 'chat', forged);
  await deliver(mallory, b);
  await settle(() => !b.chats.scanning, 'the scan');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(b.chats.conversation(a.identity.id).messages.length, 0, 'not shown as Alice');
  assert.equal(b.chats.conversation(mallory.identity.id).messages.length, 0, 'nor as Mallory');
  close(a, b, mallory);
});

// -------------------------------------------------------------- forward secrecy

test('a frame that has been read cannot be read again, by this device or anyone', async () => {
  const [a, b] = await twoPeople();
  await a.chats.send(b.identity.id, { text: 'read once' });
  await deliver(a, b);
  await settle(() => b.chats.conversation(a.identity.id).messages.length === 1, 'the message');
  b.chats.stop();

  // Throw away the plaintext and the record of what has been scanned, so the
  // frame is offered to the service again from a store that still holds it.
  // The key that opened it was spent, and nothing can derive it a second time.
  await b.backend.deleteChatMessages([b.chats.conversation(a.identity.id).messages[0].id]);
  await b.backend.setMeta('chatScan', {});
  const again = await openPerson(b.identity, null, { backend: b.backend });
  await settle(() => !again.chats.scanning, 'the second scan');
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(again.store.entries(a.identity.author).some((e) => e.msg.type === 'chat'), 'the frame is still in the log');
  assert.equal(again.chats.conversation(a.identity.id).messages.length, 0, 'and it is noise now');
  close(a, b, again);
});

// ---------------------------------------------------------------- multi-device

test('a frame is addressed to the sender’s other devices too, so both of them see it', async () => {
  const a = await createPerson('Alice');
  const { identity: phoneIdentity, link: deviceLink } = await createDevice(a.identity, 'Phone');
  await a.store.publish(a.identity, 'device', deviceLink);
  const phone = await openPerson(phoneIdentity, null);
  await deliver(a, phone); // the root log, with the link and Alice's bundle

  const b = await createPerson('Bob');
  await deliver(phone, a);
  await deliver(a, b);
  await deliver(b, a);
  await deliver(b, phone);

  // Bob writes to Alice: one entry for her main device, one for her phone.
  const entry = await b.chats.send(a.identity.id, { text: 'to both of your devices' });
  assert.equal(entry.msg.body.k.length, 2);
  await deliver(b, a);
  await deliver(b, phone);
  await settle(() => a.chats.conversation(b.identity.id).messages.length === 1, 'the main device');
  await settle(() => phone.chats.conversation(b.identity.id).messages.length === 1, 'the phone');
  assert.equal(phone.chats.conversation(b.identity.id).messages[0].text, 'to both of your devices');

  // And what Alice writes on her main device reaches her phone, which is the
  // reason a frame carries an entry per device of the sender's own (§12).
  const own = await a.chats.send(b.identity.id, { text: 'written on the laptop' });
  assert.equal(own.msg.body.k.length, 2, 'Bob, and my own phone');
  await deliver(a, phone);
  await settle(() => phone.chats.conversation(b.identity.id).messages.length === 2, 'the phone sees what I wrote');
  const seen = phone.chats.conversation(b.identity.id).messages[1];
  assert.deepEqual([seen.outgoing, seen.text], [true, 'written on the laptop']);
  close(a, b, phone);
});

// -------------------------------------------------------------------- requests

test('a first frame from someone you do not follow waits as a request', async () => {
  const [a, b] = await twoPeople();
  await b.chats.send(a.identity.id, { text: 'may I?' });
  await deliver(b, a);
  await settle(() => a.chats.snapshot().requests.length === 1, 'the request');
  assert.equal(a.chats.snapshot().unreadTotal, 0, 'no badge for a request');
  a.chats.accept(b.identity.id);
  assert.equal(a.chats.snapshot().requests.length, 0);
  assert.equal(a.chats.snapshot().unreadTotal, 1);
  close(a, b);
});

// --------------------------------------------------------------------- holding

test('a frame that arrives before the link saying whose device wrote it is read when it does', async () => {
  // Alice writes from her phone. The frame is in the phone's log; what says
  // the phone is Alice's is a `device` message in her root log. Until that
  // arrives, Bob cannot even build the frame's additional data, because the
  // additional data names the person the log belongs to (§4.3).
  const a = await createPerson('Alice');
  const { identity: phoneIdentity, link: deviceLink } = await createDevice(a.identity, 'Phone');
  await a.store.publish(a.identity, 'device', deviceLink);
  const phone = await openPerson(phoneIdentity, null);
  await deliver(a, phone);

  const b = await createPerson('Bob');
  await deliver(b, phone); // the phone can address Bob; Bob knows nothing of Alice
  const frame = await phone.chats.send(b.identity.id, { text: 'from my phone' });

  // Bob is given the phone's log, and nothing that says whose phone it is.
  await b.store.ingestMany(phone.store.entries(phoneIdentity.author).map((entry) => entry.msg));
  assert.ok(b.store.get(frame.id), 'the frame is there');
  assert.ok(bundleOf(b.store, phoneIdentity.author), 'and so is the bundle that would answer it');
  await settle(() => !b.chats.scanning, 'the first scan');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(b.chats.snapshot().conversations.length, 0, 'but nobody it could be from');

  // Alice's root log arrives, the link with it, and the frame is tried again.
  await b.store.ingestMany(a.store.entries(a.identity.id).map((entry) => entry.msg));
  await settle(() => b.chats.conversation(a.identity.id).messages.length === 1, 'the held frame');
  const message = b.chats.conversation(a.identity.id).messages[0];
  assert.equal(message.text, 'from my phone');
  assert.equal(message.author, phoneIdentity.author, 'written by the phone');
  assert.equal(message.partner, a.identity.id, 'and attributed to Alice');
  close(a, b, phone);
});

// --------------------------------------------------------------- session reset

test('a restore on the other side resets the session, and the conversation says so', async () => {
  const [a, b] = await twoPeople();
  await a.chats.send(b.identity.id, { text: 'before' });
  await deliver(a, b);
  await settle(() => b.chats.conversation(a.identity.id).messages.length === 1, 'the first message');
  await b.chats.send(a.identity.id, { text: 'answered' });
  await deliver(b, a);
  await settle(() => a.chats.conversation(b.identity.id).messages.length === 2, 'the answer');
  assert.equal(a.chats.conversation(b.identity.id).resetAt, null, 'nothing has reset yet');

  // Bob restores his identity into another browser: his log comes back and
  // continues, so the next thing in it is a new bundle — and no ratchet state
  // came with it, because a backup must not carry one (§9).
  const logs = [a, b].flatMap((person) => person.store.entries(person.identity.id).map((entry) => entry.msg));
  const restored = await openPerson(b.identity, null, { seed: logs });
  assert.notEqual(bundleOf(restored.store, b.identity.author).ik, bundleOf(a.store, b.identity.author).ik);
  assert.deepEqual(await restored.backend.loadChatSessions(), [], 'and it starts with no sessions');

  await deliver(restored, a);
  await a.chats.send(b.identity.id, { text: 'after your restore' });
  await settle(() => a.chats.conversation(b.identity.id).resetAt !== null, 'the reset to be noticed');
  assert.ok(a.chats.conversation(b.identity.id).resetAt > 0, 'with a date to show');

  // And the new session works: the restored browser reads what Alice wrote.
  await deliver(a, restored);
  await settle(() => restored.chats.conversation(a.identity.id).messages.length === 1, 'the message after the reset');
  assert.equal(restored.chats.conversation(a.identity.id).messages[0].text, 'after your restore');
  close(a, b, restored);
});

// ------------------------------------------------------------------ the backup

test('a backup carries the conversations and their attachments, and no ratchet state', async () => {
  const [a, b] = await twoPeople();
  const bytes = new Uint8Array(2000).map((_, i) => (i * 7) & 0xff);
  const image = await encryptImage({ display: { bytes, type: 'image/webp', width: 400, height: 300 }, thumb: 'A'.repeat(40) }, 'a cat');
  await a.chats.send(b.identity.id, { text: 'with a picture', images: [image] });
  await a.chats.send(b.identity.id, { text: 'and a word' });
  await settle(() => a.chats.conversation(b.identity.id).messages.length === 2, 'both written');
  assert.ok((await a.backend.loadChatSessions()).length > 0, 'the sender holds ratchet state');

  const backup = await createBackup({ identity: a.identity, store: a.store, blobs: a.blobs, chats: a.chats, password: 'a-good-password', iterations: 1 });
  assert.equal(backup.messages, 2, 'both conversation messages are in the file');
  const opened = await openBackup(backup.bytes, 'a-good-password');
  assert.equal(opened.chats.messages.length, 2);
  assert.ok(opened.blobs.some((blob) => blob.hash === image.entry.hash), 'the attachment travels as ciphertext');
  assert.ok(!JSON.stringify(opened.chats).includes('"rk"'), 'and no ratchet state does');

  // Restored into another browser: the history is there, the sessions are not.
  const fresh = new MemoryBackend();
  const store = new Store(fresh);
  await store.open();
  const blobs = await new BlobStore(fresh).open();
  const chats = await new Chats({ backend: fresh, store, blobs, identity: a.identity }).open();
  const result = await restoreBackup(opened, { backend: fresh, store, blobs, chats });
  assert.equal(result.messages, 2);
  assert.equal(chats.conversation(b.identity.id).messages.length, 2);
  assert.deepEqual(await fresh.loadChatSessions(), [], 'a restore brings back no spent keys');
  assert.ok(await blobs.get(image.entry.hash), 'and the picture is readable again');
  // Restoring the same file twice adds nothing twice.
  assert.equal((await restoreBackup(opened, { backend: fresh, store, blobs, chats })).messages, 0);
  chats.stop();
  close(a, b);
});

/** The padded plaintext of a stage B payload, as chats.js builds one. */
function framePlaintext(from, to, text) {
  const { framePayloadOf, plaintextOf } = framePieces;
  return plaintextOf(framePayloadOf({ from, to, text, ts: Date.now() }));
}
const framePieces = await import('../src/core/chat.js');
