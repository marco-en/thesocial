import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { BlobStore } from '../src/core/blobs.js';
import { createIdentity, loadOrCreateIdentity } from '../src/core/identity.js';
import { BackupError, MIN_PASSWORD_LENGTH, createBackup, createBackupService, openBackup, restoreBackup } from '../src/core/backup.js';
import { buildViews } from '../src/core/views.js';
import { buildNotices } from '../src/core/notices.js';
import { createDevice, fakeImage } from './helpers.js';

const FAST = 1000; // PBKDF2 iterations for tests only
const PASSWORD = 'correct horse battery';

/** A browser profile: backend, store, blobs, and the identity it loads. */
async function device() {
  const backend = new MemoryBackend();
  const identity = await loadOrCreateIdentity(backend);
  const store = new Store(backend);
  await store.open();
  const blobs = await new BlobStore(backend).open();
  return { backend, identity, store, blobs };
}

/** Alice with a profile, a text post, a post with an image (and its zoom version), a follow; plus a post by Bob. */
async function aliceDevice() {
  const alice = await device();
  const bob = await createIdentity();
  const { identity, store, blobs } = alice;
  await store.publish(identity, 'profile', { name: 'Alice', enc: identity.encryptionPublicKey });
  await store.publish(identity, 'post', { text: 'hello' });
  const zoom = await fakeImage(3000);
  const shown = await fakeImage(1000, { zoom: zoom.image });
  delete shown.image.zoom.thumb; // the zoom entry has no placeholder of its own
  await blobs.put(shown.hash, shown.bytes);
  await blobs.put(zoom.hash, zoom.bytes);
  await store.publish(identity, 'post', { text: 'a picture', images: [shown.image] });
  await store.publish(identity, 'follow', { target: bob.id, following: true });
  await store.publish(bob, 'post', { text: "bob's post" });
  return { ...alice, bob, images: [shown, zoom] };
}

const backupOf = (alice, options = {}) =>
  createBackup({ identity: alice.identity, store: alice.store, blobs: alice.blobs, password: PASSWORD, iterations: FAST, ...options });

test('a backup restores the identity, its log and its images on another device', async () => {
  const alice = await aliceDevice();
  const backup = await backupOf(alice);
  assert.equal(backup.seq, 4);
  assert.equal(backup.images, 2);
  assert.equal(backup.missingImages, 0);

  const opened = await openBackup(backup.bytes, PASSWORD);
  assert.equal(opened.id, alice.identity.id);
  assert.equal(opened.name, 'Alice');
  assert.equal(opened.createdAt, backup.createdAt);
  assert.equal(opened.messages.length, 4, "only alice's own log");
  assert.deepEqual(opened.blobs.map((b) => b.hash), alice.images.map((i) => i.hash));

  const phone = await device();
  assert.notEqual(phone.identity.id, alice.identity.id);
  const result = await restoreBackup(opened, phone);
  assert.deepEqual(result, { added: 4, images: 2, messages: 0 });

  // After the reload: the restored identity, with the log and images.
  const restored = await loadOrCreateIdentity(phone.backend);
  assert.equal(restored.id, alice.identity.id);
  assert.equal(restored.encryptionPublicKey, alice.identity.encryptionPublicKey);
  assert.deepEqual(phone.store.latest(alice.identity.id), alice.store.latest(alice.identity.id));
  for (const { hash, bytes } of alice.images) assert.deepEqual(await phone.blobs.get(hash), bytes);
});

test('the restored identity continues its log: peers accept its next message', async () => {
  const alice = await aliceDevice();
  const phone = await device();
  await restoreBackup(await openBackup((await backupOf(alice)).bytes, PASSWORD), phone);
  const restored = await loadOrCreateIdentity(phone.backend);

  const next = await phone.store.publish(restored, 'post', { text: 'from my phone' });
  assert.equal(next.msg.seq, 5);
  const atPeer = await alice.store.ingest(JSON.parse(JSON.stringify(next.msg)));
  assert.equal(atPeer.status, 'added');
});

test('restored keys can be backed up again', async () => {
  const alice = await aliceDevice();
  const phone = await device();
  await restoreBackup(await openBackup((await backupOf(alice)).bytes, PASSWORD), phone);
  const restored = await loadOrCreateIdentity(phone.backend);
  const again = await createBackup({ identity: restored, store: phone.store, blobs: phone.blobs, password: 'another password', iterations: FAST });
  assert.equal((await openBackup(again.bytes, 'another password')).id, alice.identity.id);
});

test('images this browser no longer holds are left out and counted', async () => {
  const alice = await aliceDevice();
  await alice.backend.deleteBlobs([alice.images[1].hash]);
  const fresh = await new BlobStore(alice.backend).open();
  const backup = await backupOf(alice, { blobs: fresh });
  assert.equal(backup.images, 1);
  assert.equal(backup.missingImages, 1);
  assert.equal((await openBackup(backup.bytes, PASSWORD)).blobs.length, 1);
});

test('a wrong password, another file, or damage is refused with a readable reason', async () => {
  const alice = await aliceDevice();
  const { bytes } = await backupOf(alice);

  await assert.rejects(openBackup(bytes, 'wrong password'), (err) => err instanceof BackupError && /Wrong password/.test(err.message));
  await assert.rejects(openBackup(new TextEncoder().encode('{"hello":"world"}'), PASSWORD), /not a backup file from The Social/);
  await assert.rejects(openBackup(bytes.slice(0, 12), PASSWORD), /damaged/);
  await assert.rejects(openBackup(bytes.slice(0, bytes.length - 1), PASSWORD), /Wrong password, or the file is damaged/);
  const flipped = bytes.slice();
  flipped[flipped.length - 100] ^= 1;
  await assert.rejects(openBackup(flipped, PASSWORD), /Wrong password, or the file is damaged/);
});

test('a short password is refused', async () => {
  const alice = await aliceDevice();
  await assert.rejects(backupOf(alice, { password: 'x'.repeat(MIN_PASSWORD_LENGTH - 1) }), (err) => err instanceof BackupError);
});

test('a backup that would fork a log this browser holds is refused, and the identity is kept', async () => {
  const alice = await aliceDevice();
  const opened = await openBackup((await backupOf(alice)).bytes, PASSWORD);

  // This browser received a different seq 1 for alice: her log was forked before.
  const other = await device();
  const before = other.identity.id;
  const forkStore = new Store(new MemoryBackend());
  await forkStore.open();
  const aliceAgain = await loadOrCreateIdentity(alice.backend);
  const forked = await forkStore.publish(aliceAgain, 'post', { text: 'written elsewhere' });
  await other.store.ingest(JSON.parse(JSON.stringify(forked.msg)));

  await assert.rejects(restoreBackup(opened, other), /forking/);
  assert.equal((await loadOrCreateIdentity(other.backend)).id, before);
});

test('restoring over the same identity only adds what is missing', async () => {
  const alice = await aliceDevice();
  const opened = await openBackup((await backupOf(alice)).bytes, PASSWORD);
  await alice.store.publish(alice.identity, 'post', { text: 'after the backup' });
  assert.deepEqual(await restoreBackup(opened, alice), { added: 0, images: 2, messages: 0 });
  assert.equal(alice.store.latest(alice.identity.id).seq, 5);
});

test('a restore leaves nothing unseen in the notifications screen', async () => {
  // Every restored message gets a fresh `receivedAt`, which is what a notice
  // is measured as new against (docs/NOTIFICATIONS.md §4.4), so the last step
  // of a restore is to say that none of it is news.
  const alice = await aliceDevice();
  const bob = await createIdentity();
  const mine = alice.store.entries(alice.identity.id).find((e) => e.msg.type === 'post');
  const opened = await openBackup((await backupOf(alice)).bytes, PASSWORD);

  // The browser restored into has been running for a while and replicated
  // bob's log — a year of likes of posts that only now become alice's.
  const phone = await device();
  const firstLaunch = Date.now() - 1;
  await phone.store.publish(bob, 'like', { target: mine.id, value: true });
  await phone.store.publish(bob, 'follow', { target: alice.identity.id, following: true });

  await restoreBackup(opened, phone);
  const seenAt = (await phone.backend.getMeta('settings'))?.noticesSeenAt;
  assert.ok(seenAt >= firstLaunch, 'the seen mark is set to now');

  const views = buildViews(phone.store, alice.identity.id);
  assert.equal(buildNotices(views, { seenAt }).notices.length, 2, 'the rows are there to read');
  assert.equal(buildNotices(views, { seenAt }).notices.filter((n) => n.unseen).length, 0, 'and none of it is news');
  // Without the mark, every one of them would have arrived as a notification.
  assert.equal(buildNotices(views, { seenAt: firstLaunch }).notices.filter((n) => n.unseen).length, 2);

  // A failed restore leaves the mark alone: nothing of it was accepted.
  const fresh = await device();
  await fresh.backend.setMeta('settings', { noticesSeenAt: 5 });
  await assert.rejects(restoreBackup({ ...opened, messages: [{ nonsense: true }] }, fresh));
  assert.equal((await fresh.backend.getMeta('settings')).noticesSeenAt, 5);
});

test('the service remembers the last backup', async () => {
  const alice = await aliceDevice();
  const service = await createBackupService({ ...alice, iterations: FAST });
  assert.equal(service.last, null);
  const made = await service.create(PASSWORD);
  assert.deepEqual(service.last, { at: made.createdAt, seq: 4, authored: 4 });
  const reopened = await createBackupService({ ...alice, iterations: FAST });
  assert.deepEqual(reopened.last, { at: made.createdAt, seq: 4, authored: 4 });

  // Restored elsewhere, the backup counts as that browser's last one.
  const phone = await device();
  const phoneService = await createBackupService({ ...phone, iterations: FAST });
  await phoneService.restore(await phoneService.open(made.bytes, PASSWORD));
  assert.deepEqual(phoneService.last, { at: made.createdAt, seq: 4, authored: 4 });
});

test('a backup holds the logs of linked devices; a linked device makes none', async () => {
  const alice = await aliceDevice();
  const { identity: phone, link } = await createDevice(alice.identity);
  await alice.store.publish(alice.identity, 'device', link);
  await alice.store.publish(phone, 'post', { text: 'from the phone' });

  await assert.rejects(backupOf(alice, { identity: phone }), (err) => err instanceof BackupError && /main device/.test(err.message));

  const backup = await backupOf(alice);
  assert.equal(backup.seq, 6);
  const opened = await openBackup(backup.bytes, PASSWORD);
  assert.deepEqual(new Set(opened.messages.map((m) => m.author)), new Set([alice.identity.id, phone.author]));

  const laptop = await device();
  await restoreBackup(opened, laptop);
  assert.equal(laptop.store.latest(phone.author).seq, 1, "the phone's post came along");
  const restored = await loadOrCreateIdentity(laptop.backend);
  assert.equal(restored.id, alice.identity.id);
  assert.equal(restored.isRoot, true);
});

test('restoring on a linked device makes it the main device', async () => {
  const alice = await aliceDevice();
  const opened = await openBackup((await backupOf(alice)).bytes, PASSWORD);
  const tablet = await device();
  const { identity: linked } = await createDevice(alice.identity);
  const { saveIdentity } = await import('../src/core/identity.js');
  await saveIdentity(tablet.backend, linked.keyPairs);
  assert.equal((await loadOrCreateIdentity(tablet.backend)).isRoot, false);
  await restoreBackup(opened, tablet);
  const restored = await loadOrCreateIdentity(tablet.backend);
  assert.equal(restored.isRoot, true);
  assert.equal(restored.author, alice.identity.id);
});
