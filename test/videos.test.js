import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentity, loadOrCreateIdentity } from '../src/core/identity.js';
import { createBackup, openBackup } from '../src/core/backup.js';
import { BlobStore } from '../src/core/blobs.js';
import { LIMITS } from '../src/core/feed.js';
import { MANIFEST_VERSION, SEGMENT_BYTES, VideoIndex, parseManifest, videoOf } from '../src/core/videos.js';
import { ImageIndex, imageVariantsOf, posterOf } from '../src/core/images.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { utf8 } from '../src/core/encoding.js';
import { hashB64url } from '../src/core/crypto.js';
import { createMediaNode, fakeVideo, until } from './helpers.js';

const alice = await createIdentity();
const bob = await createIdentity();
const H = (c) => c.repeat(43);
const bytesOf = (manifest) => utf8(JSON.stringify(manifest));
const without = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

const sample = await fakeVideo();

// ------------------------------------------------------------ the manifest

test('a manifest that agrees with its post is read, frozen, and lists every blob', () => {
  const m = parseManifest(sample.manifest.bytes, sample.video);
  assert.ok(m);
  assert.equal(m.v, MANIFEST_VERSION);
  assert.equal(m.mime, sample.video.type);
  assert.equal(m.seg.length, 3);
  assert.equal(m.init.h, sample.segments[0].hash);
  assert.deepEqual(
    m.seg.map((seg) => seg.h),
    sample.segments.slice(1).map((seg) => seg.hash),
  );
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.seg) && Object.isFrozen(m.seg[0]));

  // Fields the wire format does not have do not appear on the way back out.
  assert.deepEqual(Object.keys(m).sort(), ['codecs', 'height', 'init', 'mime', 'ms', 'seg', 'v', 'width']);
});

test('the segments may not add up to more than the post signed', () => {
  const { manifest, video } = sample;
  const listed = manifest.object.init.b + manifest.object.seg.reduce((sum, seg) => sum + seg.b, 0);
  assert.equal(video.total, listed, 'the fixture declares exactly what it lists');

  // Exactly the budget is fine; one byte over it is the whole point of this.
  assert.ok(parseManifest(manifest.bytes, { ...video, total: listed }));
  assert.equal(parseManifest(manifest.bytes, { ...video, total: listed - 1 }), null);

  // The real shape of the bug: a post that says 2 MB and a manifest listing 20.
  const fat = { ...manifest.object, seg: manifest.object.seg.map((seg) => ({ ...seg, b: 900_000 })) };
  assert.equal(parseManifest(bytesOf(fat), video), null);
  assert.ok(parseManifest(bytesOf(fat), { ...video, total: 300 + 3 * 900_000 }), 'but not if the post said so');
});

test('manifests: every bound is checked', () => {
  const { object, bytes } = sample.manifest;
  const video = sample.video;
  const withSeg = (entry) => ({ ...object, seg: [entry, ...object.seg.slice(1)] });
  const seg = (fields) => withSeg({ ...object.seg[0], ...fields });

  const cases = {
    'not json': utf8('{'),
    'not an object': utf8('[]'),
    'json null': utf8('null'),
    'a number': utf8('42'),
    'empty object': bytesOf({}),
    'unknown field': bytesOf({ ...object, extra: 1 }),
    'a later version': bytesOf({ ...object, v: MANIFEST_VERSION + 1 }),
    'version as a string': bytesOf({ ...object, v: '1' }),
    'unknown container': bytesOf({ ...object, mime: 'video/ogg' }),
    'container the post did not name': bytesOf({ ...object, mime: 'video/webm' }),
    'no codecs': bytesOf({ ...object, codecs: '' }),
    'codecs with a space': bytesOf({ ...object, codecs: 'avc1.640028, mp4a.40.2' }),
    'codecs with a quote': bytesOf({ ...object, codecs: 'avc1"' }),
    'codecs too long': bytesOf({ ...object, codecs: 'a'.repeat(121) }),
    'another width': bytesOf({ ...object, width: 1281 }),
    'another height': bytesOf({ ...object, height: 721 }),
    'another duration': bytesOf({ ...object, ms: video.ms + 1 }),
    'no init': bytesOf(without(object, 'init')),
    'init with a duration': bytesOf({ ...object, init: { ...object.init, ms: 10 } }),
    'init hash too short': bytesOf({ ...object, init: { ...object.init, h: 'short' } }),
    'init of no bytes': bytesOf({ ...object, init: { ...object.init, b: 0 } }),
    'init over the blob ceiling': bytesOf({ ...object, init: { ...object.init, b: SEGMENT_BYTES + 1 } }),
    'no segments': bytesOf({ ...object, seg: [] }),
    'segments not an array': bytesOf({ ...object, seg: object.seg[0] }),
    'segment missing its size': bytesOf(withSeg(without(object.seg[0], 'b'))),
    'segment missing its duration': bytesOf(withSeg(without(object.seg[0], 'ms'))),
    'segment missing its hash': bytesOf(withSeg(without(object.seg[0], 'h'))),
    'segment with an extra field': bytesOf(seg({ k: true })),
    'segment of no bytes': bytesOf(seg({ b: 0 })),
    'segment over the blob ceiling': bytesOf(seg({ b: SEGMENT_BYTES + 1 })),
    'segment size as a string': bytesOf(seg({ b: '2000' })),
    'segment of no duration': bytesOf(seg({ ms: 0 })),
    'segment longer than the whole video': bytesOf(seg({ ms: video.ms + 1 })),
    'fractional segment duration': bytesOf(seg({ ms: 10.5 })),
    'bad segment hash': bytesOf(seg({ h: H('!') })),
    // One hash is one sequence of bytes, so two entries naming it cannot
    // disagree about how long it is.
    // Smaller, so the total still fits and the disagreement is the only fault.
    'the same segment at two sizes': bytesOf({
      ...object,
      seg: [object.seg[0], { ...object.seg[1], h: object.seg[0].h, b: object.seg[0].b - 1 }, object.seg[2]],
    }),
  };
  for (const [name, blob] of Object.entries(cases)) {
    assert.equal(parseManifest(blob, video), null, name);
  }

  // A repeated segment at one size is ordinary: a second of black encodes to
  // the same bytes twice, and the same bytes are one blob.
  const repeat = { ...object, seg: [object.seg[0], { ...object.seg[0] }] };
  const listed = object.init.b + 2 * object.seg[0].b;
  assert.ok(parseManifest(bytesOf(repeat), { ...video, total: listed }));
  assert.ok(parseManifest(bytes, video), 'and the fixture itself still passes');
});

test('a manifest can name thousands of segments inside the blob ceiling', async () => {
  // The format imposes no duration limit of its own (DESIGN.md §4.5): at
  // roughly 60 bytes an entry a manifest holds thousands of segments well
  // inside one blob. What bounds a video is LIMITS.videoMs, which is policy and
  // lives in the signed post where a reader can act on it.
  const long = await fakeVideo({ segments: 2000, segmentBytes: 500, ms: LIMITS.videoMs });
  assert.ok(long.manifest.bytes.length < SEGMENT_BYTES, 'the manifest still fits one blob');
  assert.ok(parseManifest(long.manifest.bytes, long.video));
});

// ------------------------------------------------------------ the index

const storeWith = async (...posts) => {
  const store = new Store(new MemoryBackend());
  await store.open();
  for (const [identity, body] of posts) await store.publish(identity, 'post', body);
  return store;
};

test('VideoIndex makes the manifest askable, and the segments only once it is here', async () => {
  const store = await storeWith([alice, { text: 'a clip', video: sample.video }]);
  const index = new VideoIndex(store);
  const [init, ...media] = sample.segments;

  assert.deepEqual(index.blobRef(sample.video.hash), {
    bytes: sample.video.bytes,
    author: alice.id,
    keep: false,
    kind: 'manifest',
  });
  assert.equal(index.blobRef(init.hash), null, 'a segment nothing has vouched for yet');
  assert.equal(index.manifest(sample.video.hash), null);
  assert.ok(index.needsManifest(sample.video.hash));

  assert.equal(index.addManifest(sample.video.hash, sample.manifest.bytes), true);
  assert.equal(index.needsManifest(sample.video.hash), false, 'read once');
  assert.equal(index.addManifest(sample.video.hash, sample.manifest.bytes), false);
  assert.equal(index.manifest(sample.video.hash).seg.length, 3);
  assert.deepEqual(index.blobRef(init.hash), { bytes: init.bytes.length, author: alice.id, keep: false, kind: 'segment' });
  for (const segment of media) assert.equal(index.blobRef(segment.hash).bytes, segment.bytes.length);
  assert.equal(index.blobRef(H('z')), null);
});

test('a manifest that does not check out is unplayable for good', async () => {
  const store = await storeWith([alice, { video: sample.video }]);
  const index = new VideoIndex(store);
  // Right length, wrong contents (1280 for 1281): the author wrote it, so no
  // peer has a better copy and nothing should ask for one.
  const wrong = bytesOf({ ...sample.manifest.object, width: 1281 });
  assert.equal(wrong.length, sample.video.bytes, 'the same bytes, differently');
  assert.equal(index.addManifest(sample.video.hash, wrong), false);
  assert.equal(index.unplayable(sample.video.hash), true);
  assert.equal(index.needsManifest(sample.video.hash), false, 'and is not wanted again');
  assert.equal(index.addManifest(sample.video.hash, sample.manifest.bytes), false, 'not even from the real thing');
  assert.equal(index.manifest(sample.video.hash), null);
  assert.equal(index.blobRef(sample.segments[0].hash), null, 'so its segments stay unreachable');
});

test('a manifest of the wrong length is refused without being parsed', async () => {
  const store = await storeWith([alice, { video: sample.video }]);
  const index = new VideoIndex(store);
  assert.equal(index.addManifest(sample.video.hash, sample.manifest.bytes.subarray(0, 10)), false);
  assert.equal(index.unplayable(sample.video.hash), true);
});

test('two posts may name one manifest, and then they must describe it alike', async () => {
  const store = await storeWith(
    [alice, { video: sample.video }],
    [bob, { video: sample.video }], // the same video, passed on by copying it
  );
  const index = new VideoIndex(store);
  index.addManifest(sample.video.hash, sample.manifest.bytes);

  // Bob's log alone keeps the video reachable after Alice is blocked.
  const gone = index.drop(alice.id);
  assert.deepEqual(gone, []);
  assert.equal(index.blobRef(sample.video.hash).author, bob.id);
  assert.equal(index.blobRef(sample.segments[0].hash).author, bob.id);
  assert.deepEqual(index.drop(bob.id).sort(), [sample.video.hash, ...sample.segments.map((s) => s.hash)].sort());
  assert.equal(index.blobRef(sample.video.hash), null, 'and nothing is fetchable any more');
});

test('a post that describes a manifest differently gets no reference at all', async () => {
  const store = await storeWith(
    [alice, { video: sample.video }],
    // The same manifest blob, with a different promise about what it costs.
    // Whichever of the two is lying, the first declaration is the one that
    // holds: refusing the manifest outright would let anyone un-publish a
    // video by posting a false copy of it.
    [bob, { video: { ...sample.video, total: sample.video.total + 5_000_000 } }],
  );
  const index = new VideoIndex(store);
  index.addManifest(sample.video.hash, sample.manifest.bytes);
  assert.equal(index.blobRef(sample.video.hash).author, alice.id);
  assert.deepEqual(index.drop(bob.id), [], 'bob never got a reference to drop');
  assert.equal(index.drop(alice.id).length, 1 + sample.segments.length);
});

test('a video post is indexed from a store that already holds it', async () => {
  const store = await storeWith([alice, { text: 'plain' }], [alice, { video: sample.video }]);
  assert.equal(new VideoIndex(store).needsManifest(sample.video.hash), true);
  assert.equal(new VideoIndex(await storeWith([alice, { text: 'plain' }])).needsManifest(sample.video.hash), false);
});

test('videoOf', () => {
  assert.equal(videoOf({ type: 'post', body: { text: 'x' } }), null);
  assert.equal(videoOf({ type: 'like', body: { target: H('a'), value: true } }), null);
  assert.equal(videoOf(undefined), null);
  assert.equal(videoOf({ type: 'post', body: { video: sample.video } }), sample.video);
});

// ------------------------------------------------------- what is kept of one

/** Arbitrary bytes of a size, with the hash they must be stored under. */
const blobOf = async (size, fill) => {
  const bytes = new Uint8Array(size).map((_, i) => (i * 13 + fill) & 0xff);
  return { bytes, hash: await hashB64url(bytes) };
};

/** A video long enough to have an opening and a body: ten 2 s fragments. */
const longVideo = () => fakeVideo({ segments: 10, ms: 20_000 });

test('the opening of a video is its manifest, its init segment and its first seconds', async () => {
  const long = await longVideo();
  const index = new VideoIndex(await storeWith([alice, { video: long.video }]));
  const [init, ...media] = long.segments;

  assert.equal(index.isOpening(long.video.hash), true, 'the manifest, before anything else can be found');
  assert.deepEqual(index.openingOf(long.video.hash), [], 'though which blobs those are is not known yet');

  assert.equal(index.addManifest(long.video.hash, long.manifest.bytes), true);
  assert.deepEqual(index.openingOf(long.video.hash), [
    long.video.hash,
    init.hash,
    ...media.slice(0, 3).map((seg) => seg.hash),
  ]);
  assert.equal(index.isOpening(init.hash), true);
  assert.equal(index.isOpening(media[2].hash), true, 'six seconds in, at two seconds a fragment');
  assert.equal(index.isOpening(media[3].hash), false, 'and the body of the clip is not');
  assert.equal(index.isOpening(H('a')), false, 'nor is a hash this knows nothing of');
});

test('the opening stops at a megabyte, but never short of one segment', async () => {
  // Six seconds of this is 1.8 MB, so bytes bind before time does.
  const chunky = await fakeVideo({ segments: 5, segmentBytes: 600_000, ms: 20_000 });
  const index = new VideoIndex(await storeWith([alice, { video: chunky.video }]));
  assert.equal(index.addManifest(chunky.video.hash, chunky.manifest.bytes), true);
  assert.deepEqual(index.openingOf(chunky.video.hash), [
    chunky.video.hash,
    chunky.segments[0].hash,
    chunky.segments[1].hash,
  ]);

  // And a video whose first segment is a whole blob keeps it regardless: an
  // opening that keeps nothing is not an opening.
  const huge = await fakeVideo({ segments: 2, segmentBytes: SEGMENT_BYTES, ms: 8000 });
  const other = new VideoIndex(await storeWith([alice, { video: huge.video }]));
  assert.equal(other.addManifest(huge.video.hash, huge.manifest.bytes), true);
  assert.equal(other.isOpening(huge.segments[1].hash), true, 'the first media segment, over budget by itself');
  assert.equal(other.isOpening(huge.segments[2].hash), false);
});

test('a manifest that cannot be used is worth no bytes at all', async () => {
  const index = new VideoIndex(await storeWith([alice, { video: sample.video }]));
  assert.equal(index.isOpening(sample.video.hash), true);
  index.addManifest(sample.video.hash, utf8('{'));
  assert.equal(index.isOpening(sample.video.hash), false, 'no later reading of it comes out differently');
});

test('the cache spends video before images, however recently used', async () => {
  const picture = await blobOf(400, 1);
  const segment = await blobOf(400, 2);
  const blobs = await new BlobStore(new MemoryBackend(), {
    cacheBytes: 600,
    video: (hash) => hash === segment.hash,
  }).open();
  await blobs.put(picture.hash, picture.bytes);
  await new Promise((r) => setTimeout(r, 2));
  await blobs.put(segment.hash, segment.bytes); // newer, and still the first to go

  assert.deepEqual(await blobs.prune(), [segment.hash]);
  assert.ok(blobs.has(picture.hash), 'the older image stays: a card on screen loses more by losing it');
});

test('past the ceiling, others’ video goes before others’ images, and ours before nothing', async () => {
  const mine = await blobOf(400, 1);
  const theirClip = await blobOf(400, 2);
  const theirPicture = await blobOf(400, 3);
  const stranger = await blobOf(400, 4);
  const kept = new Set([mine.hash, theirClip.hash, theirPicture.hash]);
  const video = new Set([mine.hash, theirClip.hash, stranger.hash]);
  const blobs = await new BlobStore(new MemoryBackend(), {
    cacheBytes: 10_000, // big enough never to bite, so only the total ceiling acts
    totalBytes: 800,
    keep: (hash) => kept.has(hash),
    mine: (hash) => hash === mine.hash,
    video: (hash) => video.has(hash),
  }).open();
  // Oldest first, so that last-used order cannot explain the result below.
  for (const blob of [theirPicture, theirClip, stranger, mine]) {
    await blobs.put(blob.hash, blob.bytes);
    await new Promise((r) => setTimeout(r, 2));
  }

  // 1600 held against 800: the stranger's segment is unprotected, so it goes
  // first whatever class it is in; then the kept video, while the kept image
  // survives although it is the least recently used thing here.
  assert.deepEqual(await blobs.prune(), [stranger.hash, theirClip.hash]);
  assert.ok(blobs.has(theirPicture.hash) && blobs.has(mine.hash));
  assert.deepEqual(await blobs.prune(), [], 'nothing more it is allowed to take');
});

// ------------------------------------------------------------ the poster

test('a poster is an image as far as the index is concerned', async () => {
  const store = await storeWith([alice, { video: sample.video, sensitive: true }]);
  const index = new ImageIndex(store);
  const ref = index.get(sample.video.poster.hash);
  assert.equal(ref.role, 'poster');
  assert.equal(ref.bytes, sample.video.poster.bytes);
  assert.equal(ref.sensitive, true);
  assert.ok(index.referencedBy(sample.video.poster.hash, new Set([alice.id])), 'so a follower keeps it');
  assert.equal(index.has(sample.video.hash), false, 'but the manifest is not an image');

  assert.equal(posterOf({ type: 'post', body: { text: 'x' } }), null);
  assert.deepEqual(
    imageVariantsOf({ type: 'post', body: { video: sample.video } }).map((v) => v.role),
    ['poster'],
  );
});

test('a backup carries a video post and its poster, and not the video', async () => {
  const backend = new MemoryBackend();
  const store = new Store(backend);
  await store.open();
  const blobs = await new BlobStore(backend).open();
  const me = await loadOrCreateIdentity(backend);
  await blobs.put(sample.video.poster.hash, sample.poster.bytes);
  await blobs.put(sample.video.hash, sample.manifest.bytes);
  for (const segment of sample.segments) await blobs.put(segment.hash, segment.bytes);
  await store.publish(me, 'post', { text: 'a clip', video: sample.video });

  const backup = await createBackup({ identity: me, store, blobs, password: 'correct horse battery', iterations: 1000 });
  assert.equal(backup.missingImages, 0);
  const opened = await openBackup(backup.bytes, 'correct horse battery');
  assert.deepEqual(
    opened.blobs.map((blob) => blob.hash),
    [sample.video.poster.hash],
    'the poster, and nothing else of it: a few minutes of video is a file of another order (§13)',
  );
});

test('a video post we passed on has its poster kept', async () => {
  const { media, store, identity } = await createMediaNode({ media: { prefetch: 'never' } });
  const post = await store.publish(alice, 'post', { video: sample.video });
  assert.equal(media.keepsOwn(sample.video.poster.hash), false, 'a stranger’s video, to begin with');

  // Passing a post on makes us responsible for serving it (§4.3).
  await store.publish(identity, 'rewisp', { target: { id: post.id, author: alice.id }, value: true });
  assert.equal(media.keepsOwn(sample.video.poster.hash), true);
  assert.equal(media.keepsOwn(sample.video.hash), false, 'but not the video itself, yet');
  media.stop();
});

// ------------------------------------------------------------ wired into Media

test('Media reads a manifest as it arrives, and only then asks for segments', async () => {
  const node = await createMediaNode({ media: { prefetch: 'never' } });
  const { media, blobs, store } = node;
  await store.publish(alice, 'post', { video: sample.video });
  const segment = sample.segments[1];

  assert.equal(media.videos.needsManifest(sample.video.hash), true);
  media.request(segment.hash);
  assert.equal(media.status(segment.hash), 'idle', 'a segment no manifest vouches for is never asked for');

  await blobs.put(sample.video.hash, sample.manifest.bytes);
  await until(() => media.videos.manifest(sample.video.hash), { message: 'the manifest to be read' });
  media.request(segment.hash);
  assert.notEqual(media.status(segment.hash), 'idle', 'now it is wanted');

  // A stranger's video: fetched because somebody asked, cached, and nothing
  // here is obliged to hold any of it (§7.4).
  assert.equal(media.keeps(segment.hash), false);
  assert.equal(media.keepsOwn(segment.hash), false);
  media.stop();
});

test('a followed author’s video is kept as far as its opening, and cached past it', async () => {
  const long = await longVideo();
  const { media, blobs, store, identity } = await createMediaNode({ media: { prefetch: 'never' } });
  await store.publish(alice, 'post', { video: long.video });
  await store.publish(identity, 'follow', { target: alice.id, following: true });
  const [init, ...segments] = long.segments;

  assert.equal(media.keeps(long.video.hash), true, 'the manifest first: nothing is findable without it');
  await blobs.put(long.video.hash, long.manifest.bytes);
  await until(() => media.videos.manifest(long.video.hash), { message: 'the manifest to be read' });

  assert.equal(media.keeps(init.hash), true);
  assert.equal(media.keeps(segments[0].hash), true);
  assert.equal(media.keeps(segments[9].hash), false, 'the body of the clip ages out of the cache');
  assert.equal(media.keepsOwn(init.hash), false, 'and their device, and their other followers, hold it too');
  assert.equal(media.isVideo(init.hash), true);
  assert.equal(media.isVideo(long.video.poster.hash), false, 'the poster is an image, on the image budget');
  media.stop();
});

test('a video of our own is kept whole, because nobody else is obliged to hold it', async () => {
  const long = await longVideo();
  const { media, blobs, store, identity } = await createMediaNode({ media: { prefetch: 'never' } });
  await store.publish(identity, 'post', { video: long.video });
  await blobs.put(long.video.hash, long.manifest.bytes);
  await until(() => media.videos.manifest(long.video.hash), { message: 'the manifest to be read' });

  const last = long.segments.at(-1);
  assert.equal(media.keeps(last.hash), true);
  assert.equal(media.keepsOwn(last.hash), true, 'the far end of it included — this is what can fill the store (§9)');
  media.stop();
});

test('a video we passed on: our followers get its opening out of us, not the clip', async () => {
  const long = await longVideo();
  const { media, blobs, store, identity } = await createMediaNode({ media: { prefetch: 'never' } });
  const post = await store.publish(alice, 'post', { video: long.video });
  await blobs.put(long.video.hash, long.manifest.bytes);
  await until(() => media.videos.manifest(long.video.hash), { message: 'the manifest to be read' });
  const [init, ...segments] = long.segments;
  assert.equal(media.keeps(init.hash), false, 'a stranger’s, to begin with');

  await store.publish(identity, 'rewisp', { target: { id: post.id, author: alice.id }, value: true });
  assert.equal(media.keeps(init.hash), true);
  assert.equal(media.keeps(segments[9].hash), false, 'its opening, and no further');
  assert.equal(media.keepsOwn(init.hash), false, 'passing a video on does not make it unevictable (§9)');
  media.stop();
});

test('Media reads a manifest the store already held', async () => {
  const { media, blobs, store } = await createMediaNode({ media: { prefetch: 'never' } });
  await blobs.put(sample.video.hash, sample.manifest.bytes); // here before the post that names it
  await store.publish(alice, 'post', { video: sample.video });
  assert.equal(media.videos.manifest(sample.video.hash), null, 'nothing has looked at it yet');

  media.request(sample.video.hash);
  await until(() => media.videos.manifest(sample.video.hash), { message: 'the held manifest to be read' });
  assert.equal(media.videos.manifest(sample.video.hash).seg.length, 3);
  media.stop();
});

test('blocking an author takes their video with it', async () => {
  const { media, blobs, store } = await createMediaNode({ media: { prefetch: 'never' } });
  await store.publish(alice, 'post', { video: sample.video });
  await blobs.put(sample.video.hash, sample.manifest.bytes);
  await until(() => media.videos.manifest(sample.video.hash), { message: 'the manifest to be read' });
  const segment = sample.segments[1];
  await blobs.put(segment.hash, segment.bytes);

  await store.purge(alice.id);
  await until(() => !blobs.has(sample.video.hash), { message: 'the blobs to go' });
  assert.equal(media.videos.blobRef(segment.hash), null);
  assert.equal(media.videos.manifest(sample.video.hash), null);
  assert.equal(blobs.has(segment.hash), false, 'the bytes are deleted, not left to age out');
  media.stop();
});
