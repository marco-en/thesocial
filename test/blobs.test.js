// The blob store's ceilings and what it reports about them (DESIGN.md §9).
//
// Eviction order itself is covered by test/images.test.js, test/videos.test.js
// (where video's own class in that order is) and test/blob-exchange.test.js;
// what is here is the part that follows the browser's granted quota, and the
// pressure the interface shows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BlobStore,
  ceilingsFor,
  DEFAULT_CACHE_BYTES,
  DEFAULT_TOTAL_BYTES,
  MAX_TOTAL_BYTES,
  MIN_TOTAL_BYTES,
  RESERVE_BYTES,
  CACHE_SHARE,
} from '../src/core/blobs.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { hashB64url } from '../src/core/crypto.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Distinct bytes of a given size, with the hash they must be stored under. */
async function blob(size, fill = 0) {
  const bytes = new Uint8Array(size).map((_, i) => (i * 31 + fill) & 0xff);
  return { bytes, hash: await hashB64url(bytes) };
}

/** A store with the ceilings and quota a test wants. `estimate` may throw. */
async function store(options = {}) {
  return new BlobStore(new MemoryBackend(), options).open();
}

const estimating = (quota, usage = 0) => () => Promise.resolve({ quota, usage });

// ------------------------------------------------------------- ceilingsFor

test('ceilingsFor: no usable quota keeps the constants', () => {
  for (const quota of [undefined, null, 0, -1, NaN, Infinity, 'lots']) {
    assert.deepEqual(ceilingsFor(quota), { cacheBytes: DEFAULT_CACHE_BYTES, totalBytes: DEFAULT_TOTAL_BYTES });
  }
});

test('ceilingsFor: the stingiest browser reproduces the constants', () => {
  // Where DEFAULT_TOTAL_BYTES came from: half of the ~1 GB a persisted origin
  // gets. The constants and the rule agree there, which is the point.
  const { totalBytes, cacheBytes } = ceilingsFor(GB);
  assert.equal(totalBytes, DEFAULT_TOTAL_BYTES);
  assert.equal(cacheBytes, DEFAULT_CACHE_BYTES);
});

test('ceilingsFor: a generous quota stops at the maximum', () => {
  assert.equal(ceilingsFor(100 * GB).totalBytes, MAX_TOTAL_BYTES);
  assert.equal(ceilingsFor(8 * GB).totalBytes, MAX_TOTAL_BYTES);
  // Just under twice the maximum still takes its half rather than the cap.
  assert.equal(ceilingsFor(6 * GB).totalBytes, 3 * GB);
});

test('ceilingsFor: the reserve is never spent on blobs', () => {
  // A small quota asks for MIN_TOTAL_BYTES, but not past what the reserve
  // leaves: the stores carrying messages and ratchet state come first.
  const quota = 100 * MB;
  const { totalBytes } = ceilingsFor(quota);
  assert.equal(totalBytes, quota - RESERVE_BYTES);
  assert.ok(totalBytes < MIN_TOTAL_BYTES, 'the floor yields to the reserve');
  assert.ok(quota - totalBytes >= RESERVE_BYTES);
});

test('ceilingsFor: a quota smaller than the reserve holds nothing', () => {
  assert.equal(ceilingsFor(32 * MB).totalBytes, 0);
  assert.equal(ceilingsFor(RESERVE_BYTES).totalBytes, 0);
});

test('ceilingsFor: the cache keeps its share of whatever the total is', () => {
  for (const quota of [GB, 4 * GB, 300 * MB]) {
    const { totalBytes, cacheBytes } = ceilingsFor(quota);
    assert.equal(cacheBytes, Math.round(totalBytes * CACHE_SHARE));
    assert.ok(cacheBytes < totalBytes);
  }
});

test('ceilingsFor: the total never exceeds the quota', () => {
  for (const quota of [10 * MB, 64 * MB, 128 * MB, 512 * MB, GB, 20 * GB]) {
    assert.ok(ceilingsFor(quota).totalBytes <= quota, `${quota} bytes`);
  }
});

// -------------------------------------------------------- following the quota

test('the ceilings follow the quota the browser reports', async () => {
  const blobs = await store({ estimate: estimating(20 * GB, 1234) });
  const limits = blobs.limits();
  assert.equal(limits.totalBytes, MAX_TOTAL_BYTES);
  assert.equal(limits.quota, 20 * GB);
  assert.equal(limits.originUsage, 1234);
  assert.equal(limits.fromQuota, true);
});

test('ceilings given by the caller are never moved by the quota', async () => {
  const blobs = await store({ totalBytes: 5000, estimate: estimating(20 * GB) });
  assert.equal(blobs.limits().totalBytes, 5000);
  assert.equal(blobs.limits().fromQuota, false);
  // Even a later refresh leaves them alone.
  await blobs.refreshQuota();
  assert.equal(blobs.limits().totalBytes, 5000);
  // The quota is still read and reported, it just doesn't decide anything.
  assert.equal(blobs.limits().quota, 20 * GB);
});

test('giving only the cache ceiling pins both', async () => {
  const blobs = await store({ cacheBytes: 1000, estimate: estimating(20 * GB) });
  assert.equal(blobs.limits().cacheBytes, 1000);
  assert.equal(blobs.limits().totalBytes, DEFAULT_TOTAL_BYTES);
  assert.equal(blobs.limits().fromQuota, false);
});

test('a refresh moves the ceilings with the disk, and says so', async () => {
  let quota = 8 * GB;
  const blobs = await store({ estimate: () => Promise.resolve({ quota, usage: 0 }) });
  assert.equal(blobs.limits().totalBytes, MAX_TOTAL_BYTES);

  const moves = [];
  blobs.on('limits', (limits) => moves.push(limits.totalBytes));
  quota = GB; // the disk filled up under us
  await blobs.refreshQuota();
  assert.equal(blobs.limits().totalBytes, DEFAULT_TOTAL_BYTES);
  assert.deepEqual(moves, [DEFAULT_TOTAL_BYTES], 'anything showing the ceiling is told');

  // A refresh that changes nothing says nothing: 'pressure' would not have
  // covered this, and a card redrawing on every prune is noise.
  await blobs.refreshQuota();
  assert.deepEqual(moves, [DEFAULT_TOTAL_BYTES]);
});

test('a browser that will not estimate leaves the constants in place', async () => {
  for (const estimate of [() => Promise.reject(new Error('no')), () => null, () => Promise.resolve({})]) {
    const blobs = await store({ estimate });
    assert.equal(blobs.limits().totalBytes, DEFAULT_TOTAL_BYTES);
    assert.equal(blobs.limits().cacheBytes, DEFAULT_CACHE_BYTES);
    assert.equal(blobs.limits().quota, null);
  }
});

test('a quota-derived ceiling is what eviction enforces', async () => {
  // 100 MB granted leaves 36 MB for blobs once the reserve is kept back.
  const blobs = await store({ estimate: estimating(100 * MB) });
  const totalBytes = blobs.limits().totalBytes;
  assert.equal(totalBytes, 100 * MB - RESERVE_BYTES);
  // Nothing protects these, so the cache ceiling binds first.
  const cacheBytes = blobs.limits().cacheBytes;
  const size = Math.ceil(cacheBytes / 4);
  for (let i = 0; i < 6; i++) {
    const { bytes, hash } = await blob(size, i);
    await blobs.put(hash, bytes);
  }
  await blobs.prune();
  assert.ok(blobs.usage().cached <= cacheBytes, 'pruned down to the cache ceiling');
  assert.ok(blobs.usage().total <= totalBytes);
});

// ------------------------------------------------------------------- usage

test('usage splits what is held into cached, kept and own', async () => {
  const own = await blob(1000, 1);
  const followed = await blob(1000, 2);
  const stranger = await blob(1000, 3);
  const blobs = await store({
    totalBytes: 10_000,
    keep: (h) => h === own.hash || h === followed.hash,
    mine: (h) => h === own.hash,
  });
  for (const { bytes, hash } of [own, followed, stranger]) await blobs.put(hash, bytes);

  const usage = blobs.usage();
  assert.equal(usage.total, 3000);
  assert.equal(usage.cached, 1000);
  assert.equal(usage.kept, 2000);
  assert.equal(usage.own, 1000);
  assert.equal(usage.cached + usage.kept, usage.total);
});

test('the total survives forget, prune and a blob lost behind our back', async () => {
  const blobs = await store({ totalBytes: 10_000 });
  const made = [];
  for (let i = 0; i < 4; i++) made.push(await blob(1000, i));
  for (const { bytes, hash } of made) await blobs.put(hash, bytes);
  assert.equal(blobs.usage().total, 4000);

  await blobs.forget([made[0].hash]);
  assert.equal(blobs.usage().total, 3000);

  // Storage cleared under us: get() drops the record, and the total with it.
  const backend = new MemoryBackend();
  const lonely = await new BlobStore(backend, { totalBytes: 10_000 }).open();
  await lonely.put(made[1].hash, made[1].bytes);
  assert.equal(lonely.usage().total, 1000);
  await backend.deleteBlobs([made[1].hash]);
  assert.equal(await lonely.get(made[1].hash), null);
  assert.equal(lonely.usage().total, 0);
});

test('the total is restored from what was persisted', async () => {
  const backend = new MemoryBackend();
  const first = await new BlobStore(backend, { totalBytes: 10_000 }).open();
  const { bytes, hash } = await blob(2048);
  await first.put(hash, bytes);
  assert.equal(first.usage().total, 2048);

  const second = await new BlobStore(backend, { totalBytes: 10_000 }).open();
  assert.equal(second.usage().total, 2048);
});

// ---------------------------------------------------------------- pressure

test('pressure is ok while the store is under its ceiling', async () => {
  const blobs = await store({ totalBytes: 10_000, keep: () => true, mine: () => true });
  const { bytes, hash } = await blob(1000);
  await blobs.put(hash, bytes);
  assert.equal(blobs.pressure(), 'ok');
});

test('pressure is evicting when kept images reach the ceiling', async () => {
  // Kept, but not ours: a followed author's, which a peer can serve again.
  const blobs = await store({ totalBytes: 2500, cacheBytes: 2500, keep: () => true });
  const levels = [];
  blobs.on('pressure', (level) => levels.push(level));
  for (let i = 0; i < 3; i++) {
    const { bytes, hash } = await blob(1000, i);
    await blobs.put(hash, bytes);
  }
  assert.equal(blobs.pressure(), 'evicting');
  assert.deepEqual(levels, ['evicting']);

  // Eviction spends them and the store comes back under the ceiling by itself.
  const removed = await blobs.prune();
  assert.equal(removed.length, 1);
  assert.equal(blobs.pressure(), 'ok');
  assert.deepEqual(levels, ['evicting', 'ok']);
});

test('pressure is full when blobs nothing may evict are over the ceiling', async () => {
  const blobs = await store({ totalBytes: 2500, keep: () => true, mine: () => true });
  const levels = [];
  blobs.on('pressure', (level) => levels.push(level));
  for (let i = 0; i < 3; i++) {
    const { bytes, hash } = await blob(1000, i);
    await blobs.put(hash, bytes);
  }
  assert.equal(blobs.pressure(), 'full');
  // And it stays there: a prune has nothing it is allowed to take.
  assert.deepEqual(await blobs.prune(), []);
  assert.equal(blobs.pressure(), 'full');
  assert.deepEqual(levels, ['full']);
});

test('pinning can fill the store, and forgetting empties it again', async () => {
  const blobs = await store({ totalBytes: 2500, keep: () => false });
  const made = [];
  for (let i = 0; i < 3; i++) made.push(await blob(1000, i));
  for (const { bytes, hash } of made) await blobs.put(hash, bytes);
  assert.equal(blobs.pressure(), 'ok'); // nothing protects them yet

  blobs.pin(made.map((m) => m.hash));
  assert.equal(blobs.pressure(), 'full');

  await blobs.forget([made[0].hash, made[1].hash]);
  assert.equal(blobs.pressure(), 'ok');
});

test('setKeep re-reads the pressure, since it changes what counts', async () => {
  const blobs = await store({ totalBytes: 2500 });
  for (let i = 0; i < 3; i++) {
    const { bytes, hash } = await blob(1000, i);
    await blobs.put(hash, bytes);
  }
  assert.equal(blobs.pressure(), 'ok');
  const levels = [];
  blobs.on('pressure', (level) => levels.push(level));
  // Following their author: the same bytes are now ours to hold.
  blobs.setKeep(
    () => true,
    () => true,
  );
  assert.equal(blobs.pressure(), 'full');
  assert.deepEqual(levels, ['full']);
});
