// Browser tests for storage (IndexedDB) and WebCrypto support.

import { test, assert, assertEqual } from './harness.js';
import { isSupported } from '../../src/core/crypto.js';
import { randomId } from '../../src/core/encoding.js';
import { createMessage, verifyMessage } from '../../src/core/feed.js';
import { createIdentity, loadOrCreateIdentity } from '../../src/core/identity.js';
import { IdbBackend } from '../../src/core/idb-backend.js';
import { Store } from '../../src/core/store.js';
import { BlobStore } from '../../src/core/blobs.js';
import { Chats } from '../../src/core/chats.js';
import { Sessions, bundleOf } from '../../src/core/sessions.js';
import { Groups } from '../../src/core/groups.js';
import { makePostImage } from './images.js';

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function withDatabase(fn) {
  const name = `wisp-test-${randomId(8)}`;
  try {
    await fn(name);
  } finally {
    await deleteDatabase(name);
  }
}

test('WebCrypto supports Ed25519 and X25519', async () => {
  assert(await isSupported(), 'Ed25519/X25519 not supported');
});

test('IdbBackend keeps messages and identity keys across reopen', async () => {
  await withDatabase(async (name) => {
    const backend = new IdbBackend(name);
    await backend.open();
    const identity = await loadOrCreateIdentity(backend);
    const store = new Store(backend);
    await store.open();
    await store.publish(identity, 'profile', { name: 'Alice', enc: identity.encryptionPublicKey });
    await store.publish(identity, 'post', { text: 'one' });
    const last = await store.publish(identity, 'post', { text: 'two' });
    backend.close();

    const reopenedBackend = new IdbBackend(name);
    await reopenedBackend.open();
    const reloaded = await loadOrCreateIdentity(reopenedBackend);
    assertEqual(reloaded.id, identity.id, 'identity id after reopen');
    assert(reloaded.signingKey instanceof CryptoKey, 'signing key restored as a CryptoKey');

    const reopened = new Store(reopenedBackend);
    await reopened.open();
    assertEqual(reopened.clock(), { [identity.id]: 3 }, 'clock after reopen');
    assertEqual(reopened.latest(identity.id), { seq: 3, id: last.id }, 'latest after reopen');

    // Keys loaded from IndexedDB still produce valid signatures that continue the log.
    const next = await reopened.publish(reloaded, 'post', { text: 'three' });
    assertEqual(next.msg.prev, last.id, 'prev links to the message before reopen');
    assert((await verifyMessage(next.msg)).ok, 'message signed with restored keys verifies');
    reopenedBackend.close();
  });
});

test('IdbBackend meta values round-trip', async () => {
  await withDatabase(async (name) => {
    const backend = new IdbBackend(name);
    await backend.open();
    assertEqual(await backend.getMeta('missing'), undefined, 'missing key');
    await backend.setMeta('settings', { internet: true, rooms: ['a', 'b'] });
    assertEqual(await backend.getMeta('settings'), { internet: true, rooms: ['a', 'b'] }, 'stored value');
    backend.close();
  });
});

test('IdbBackend keeps strands apart from the logs it replicates', async () => {
  await withDatabase(async (name) => {
    const backend = new IdbBackend(name);
    await backend.open();
    const identity = await loadOrCreateIdentity(backend);
    const store = new Store(backend);
    await store.open();
    await store.publish(identity, 'profile', { name: 'Alice', enc: identity.encryptionPublicKey });

    // A strand is an ordinary log (docs/MESSAGING.md §3.2); only where it is
    // kept makes it one. Nothing writes these yet: the store is here so that
    // stage C needs no schema upgrade.
    const strand = await createIdentity();
    const body = { k: [{ t: 'A'.repeat(11), h: 'H'.repeat(72), w: 'W'.repeat(64) }], c: 'C'.repeat(256) };
    const first = await createMessage(strand, null, 'chat', body);
    const second = await createMessage(strand, { seq: 1, id: first.id }, 'chat', body);
    await backend.putStrandMessage({ ...second, receivedAt: 2 });
    await backend.putStrandMessage({ ...first, receivedAt: 1 });
    backend.close();

    const reopened = new IdbBackend(name);
    await reopened.open();
    const kept = await reopened.loadStrand(strand.id);
    assertEqual(kept.map((entry) => entry.msg.seq), [1, 2], 'strand entries in seq order after reopen');
    assert((await verifyMessage(kept[1].msg)).ok, 'a strand entry is validated like any message');
    assertEqual((await reopened.loadStrands()).length, 2, 'every strand entry');
    assertEqual(await reopened.loadStrand(identity.id), [], 'a log with no strand entries');

    const logs = new Store(reopened);
    await logs.open();
    assertEqual(logs.clock(), { [identity.id]: 1 }, 'strands are not logs this device replicates');

    await reopened.deleteStrand(strand.id);
    assertEqual(await reopened.loadStrands(), [], 'a conversation left takes its strand with it');
    reopened.close();
  });
});

test('a ratcheted conversation survives closing the browser', async () => {
  // The point of keeping ratchet state as plain JSON (src/core/ratchet.js) is
  // that it goes through IndexedDB and comes back: a conversation that did not
  // survive a reload would be a conversation that re-handshakes on every
  // visit. This is the one test that puts real sessions through a real
  // database, and it checks the half the Node tests cannot — that what
  // structuredClone writes is what the next session reads.
  await withDatabase(async (name) => {
    await withDatabase(async (otherName) => {
      const open = async (dbName, identity) => {
        const backend = new IdbBackend(dbName);
        await backend.open();
        const store = new Store(backend);
        await store.open();
        const blobs = await new BlobStore(backend).open();
        const sessions = await new Sessions({ backend, store, identity }).open();
        const chats = await new Chats({ backend, store, blobs, identity, sessions }).open();
        return { backend, store, blobs, sessions, chats, identity };
      };
      const deliver = (from, to) =>
        to.store.ingestMany(from.store.authors().flatMap((a) => from.store.entries(a).map((e) => e.msg)));
      const settle = async (fn, what) => {
        for (let i = 0; i < 400; i++) {
          if (fn()) return;
          await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error(`timed out waiting for ${what}`);
      };

      const aliceKeys = await createIdentity();
      const bobKeys = await createIdentity();
      let alice = await open(name, aliceKeys);
      let bob = await open(otherName, bobKeys);
      await alice.store.publish(aliceKeys, 'profile', { name: 'Alice', enc: aliceKeys.encryptionPublicKey });
      await bob.store.publish(bobKeys, 'profile', { name: 'Bob', enc: bobKeys.encryptionPublicKey });
      // A device that has only looked publishes no bundle; the one it owes goes
      // out with the first message its person writes, which is the profile
      // above (sessions.js). Delivering before it lands would hand over a log
      // with no bundle in it, and the first frame would be a sealed envelope.
      await settle(() => bundleOf(alice.store, aliceKeys.author) && bundleOf(bob.store, bobKeys.author), 'both prekey bundles');
      await deliver(alice, bob);
      await deliver(bob, alice);

      const entry = await alice.chats.send(bobKeys.id, { text: 'through a real database' });
      assertEqual(entry.msg.type, 'chat', 'a ratcheted frame');
      await deliver(alice, bob);
      await settle(() => bob.chats.conversation(aliceKeys.id).messages.length === 1, 'the frame at Bob');

      // Both close the tab. The sessions are in IndexedDB and nowhere else.
      alice.chats.stop();
      bob.chats.stop();
      alice.backend.close();
      bob.backend.close();
      alice = await open(name, aliceKeys);
      bob = await open(otherName, bobKeys);
      assert((await bob.backend.loadChatSessions()).length > 0, 'the session was stored');
      assertEqual(bob.chats.conversation(aliceKeys.id).messages.length, 1, 'and the history with it');

      // And the conversation carries on from where the ratchet left off.
      await bob.chats.send(aliceKeys.id, { text: 'and back again' });
      await deliver(bob, alice);
      await settle(() => alice.chats.conversation(bobKeys.id).messages.length === 2, 'the answer at Alice');
      assertEqual(
        alice.chats.conversation(bobKeys.id).messages.map((m) => m.text),
        ['through a real database', 'and back again'],
        'both messages, in order',
      );
      alice.chats.stop();
      bob.chats.stop();
      alice.backend.close();
      bob.backend.close();
    });
  });
});

test('a group conversation survives closing the browser', async () => {
  // The group half of the test above (§9: two stores, `chats` and
  // `groupChains`). What it checks that the Node tests cannot is that an
  // epoch and a sender chain go through structuredClone and come back usable:
  // a group that did not survive a reload would be a group whose members have
  // to be invited again, and a chain that came back one step behind what it
  // had sent would reuse a message key.
  await withDatabase(async (name) => {
    await withDatabase(async (otherName) => {
      const open = async (dbName, identity) => {
        const backend = new IdbBackend(dbName);
        await backend.open();
        const store = new Store(backend);
        await store.open();
        const blobs = await new BlobStore(backend).open();
        const sessions = await new Sessions({ backend, store, identity }).open();
        const groups = await new Groups({ backend, store, identity, sessions }).open();
        const chats = await new Chats({ backend, store, blobs, identity, sessions, groups }).open();
        return { backend, store, blobs, sessions, groups, chats, identity };
      };
      const deliver = (from, to) =>
        to.store.ingestMany(from.store.authors().flatMap((a) => from.store.entries(a).map((e) => e.msg)));
      const settle = async (fn, what) => {
        for (let i = 0; i < 400; i++) {
          if (fn()) return;
          await new Promise((r) => setTimeout(r, 5));
        }
        throw new Error(`timed out waiting for ${what}`);
      };
      const said = (person, id) =>
        person.chats
          .conversation(id)
          .messages.map((m) => m.text)
          .join(',');

      const aliceKeys = await createIdentity();
      const bobKeys = await createIdentity();
      let alice = await open(name, aliceKeys);
      let bob = await open(otherName, bobKeys);
      await alice.store.publish(aliceKeys, 'profile', { name: 'Alice', enc: aliceKeys.encryptionPublicKey });
      await bob.store.publish(bobKeys, 'profile', { name: 'Bob', enc: bobKeys.encryptionPublicKey });
      // A device that has only looked publishes no bundle; the one it owes goes
      // out with the first message its person writes, which is the profile
      // above (sessions.js). Delivering before it lands would hand over a log
      // with no bundle in it, and the first frame would be a sealed envelope.
      await settle(() => bundleOf(alice.store, aliceKeys.author) && bundleOf(bob.store, bobKeys.author), 'both prekey bundles');
      await deliver(alice, bob);
      await deliver(bob, alice);

      const group = await alice.groups.create({ name: 'Through a database', members: [bobKeys.id] });
      await deliver(alice, bob);
      await settle(() => bob.groups.get(group.id), 'the invitation at Bob');
      assertEqual(bob.groups.get(group.id).name, 'Through a database', 'the epoch arrived');

      await alice.chats.send(group.id, { text: 'one' });
      await deliver(alice, bob);
      await settle(() => said(bob, group.id) === 'one', 'the first frame at Bob');
      assert(bob.groups.chainCount > 0, 'Bob holds a sender chain');

      // Both close the tab. The group and its chains are in IndexedDB only.
      alice.chats.stop();
      bob.chats.stop();
      alice.backend.close();
      bob.backend.close();
      alice = await open(name, aliceKeys);
      bob = await open(otherName, bobKeys);
      assert((await bob.backend.loadGroupChains()).length > 0, 'the chain was stored');
      assertEqual(bob.groups.get(group.id).epoch, 1, 'and the group with it');
      assertEqual(said(bob, group.id), 'one', 'and the history');

      // The chain carries on from where it was, rather than starting again.
      await alice.chats.send(group.id, { text: 'two' });
      await deliver(alice, bob);
      await settle(() => said(bob, group.id) === 'one,two', 'the second frame at Bob');

      // And a membership change still rolls the epoch on both sides.
      await alice.groups.rename(group.id, 'Renamed after a reload');
      await deliver(alice, bob);
      await settle(() => bob.groups.get(group.id).epoch === 2, 'the new epoch at Bob');
      assertEqual(bob.groups.get(group.id).name, 'Renamed after a reload', 'under its new name');
      alice.chats.stop();
      bob.chats.stop();
      alice.backend.close();
      bob.backend.close();
    });
  });
});

test('IdbBackend keeps image blobs and their metadata across reopen; an old database is upgraded', async () => {
  await withDatabase(async (name) => {
    // A version-1 database, as the app created before images existed.
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('messages', { keyPath: 'id' }).createIndex('author', 'msg.author');
        request.result.createObjectStore('meta');
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });

    const backend = new IdbBackend(name);
    await backend.open();
    const blobs = await new BlobStore(backend).open();
    const { image, blobs: [display] } = await makePostImage({ label: 'idb' });
    assertEqual(await blobs.put(image.hash, display.bytes), true, 'stored');
    backend.close();

    const reopened = new IdbBackend(name);
    await reopened.open();
    const again = await new BlobStore(reopened).open();
    assert(again.has(image.hash), 'metadata after reopen');
    assertEqual(Array.from(await again.get(image.hash)), Array.from(display.bytes), 'bytes after reopen');
    assertEqual(await reopened.getBlob('missing'), undefined, 'missing blob');
    await reopened.deleteBlobs([image.hash]);
    assertEqual(await reopened.getBlob(image.hash), undefined, 'deleted');
    assertEqual(await reopened.loadBlobMeta(), [], 'metadata deleted');
    reopened.close();
  });
});
