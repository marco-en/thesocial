import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, sleep, connPair, link, createMediaNode, fakeImage } from './helpers.js';
import { PROTOCOL_VERSION } from '../src/net/swarm.js';
import { CHUNK_BYTES } from '../src/net/blob-exchange.js';
import { createIdentity } from '../src/core/identity.js';
import { fromB64url } from '../src/core/encoding.js';

/** Publish a post with these fake images, holding their blobs locally as the author would. */
async function postImages(node, images, extra = {}) {
  for (const { hash, bytes } of images) await node.blobs.put(hash, bytes);
  return node.store.publish(node.identity, 'post', { images: images.map((i) => i.image), ...extra });
}

const synced = (node, entry) => until(() => node.store.get(entry.id), { message: 'post replicated' });

/**
 * A raw connection into a node, driven by the test: it says hello (announcing
 * blobs unless told not to) and records the node's blobs-channel frames.
 */
async function probe(node, { blobs = true } = {}) {
  const [mine, theirs] = connPair();
  node.swarm.add(theirs);
  const id = (await createIdentity()).id;
  mine.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, author: id, all: false, have: {}, ...(blobs ? { blobs: true } : {}) }));
  const requests = [];
  mine.on('blob-message', (data) => typeof data === 'string' && requests.push(JSON.parse(data)));
  await until(() => node.swarm.peers().some((p) => p.remote === id), { message: 'probe hello' });
  return { conn: mine, requests };
}

/** A binary chunk frame as the protocol spells it. */
function chunk(hash, offset, total, data) {
  const frame = new Uint8Array(40 + data.length);
  frame.set(fromB64url(hash), 0);
  new DataView(frame.buffer).setUint32(32, offset);
  new DataView(frame.buffer).setUint32(36, total);
  frame.set(data, 40);
  return frame;
}

test('a requested image is fetched from a peer and stored', async () => {
  const [a, b] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(3000);
  const entry = await postImages(b, [img]);
  link(a, b);
  await synced(a, entry);
  assert.equal(a.media.status(img.hash), 'idle');

  a.media.request(img.hash);
  await until(() => a.blobs.has(img.hash), { message: 'blob fetched' });
  assert.deepEqual(await a.blobs.get(img.hash), img.bytes);
  assert.equal(a.media.status(img.hash), 'ready');
});

test('a 1 MB zoom version arrives in 16 KB chunks, in order', async () => {
  const [a, b] = await Promise.all([createMediaNode(), createMediaNode()]);
  const display = await fakeImage(2000);
  const zoomBlob = await fakeImage(1024 * 1024);
  const { width, height, type } = zoomBlob.image;
  const withZoom = { ...display, image: { ...display.image, zoom: { hash: zoomBlob.hash, type, width: width * 2, height: height * 2, bytes: zoomBlob.bytes.length } } };
  await b.blobs.put(zoomBlob.hash, zoomBlob.bytes);
  const entry = await postImages(b, [withZoom]);
  const [, cb] = link(a, b);
  await synced(a, entry);

  a.media.request(zoomBlob.hash);
  await until(() => a.blobs.has(zoomBlob.hash), { message: 'zoom version fetched', timeout: 5000 });
  assert.deepEqual(await a.blobs.get(zoomBlob.hash), zoomBlob.bytes);
  const chunks = cb.blobsSent.filter((f) => typeof f !== 'string');
  assert.equal(chunks.length, Math.ceil(zoomBlob.bytes.length / CHUNK_BYTES));
  assert.ok(chunks.every((f) => f.byteLength <= 40 + CHUNK_BYTES));
  assert.equal(a.blobs.has(display.hash), false, 'only what was asked for');
});

test('hashes no post references are never requested', async () => {
  const node = await createMediaNode();
  const p = await probe(node);
  node.media.request('Q'.repeat(43));
  await sleep(50);
  assert.equal(p.requests.length, 0);
  assert.equal(node.media.status('Q'.repeat(43)), 'idle');
});

test('peers that did not announce blobs are never asked', async () => {
  const [node, author] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(1000);
  const entry = await postImages(author, [img]);
  await node.store.ingest(entry.msg);
  const old = await probe(node, { blobs: false });
  node.media.request(img.hash);
  await until(() => node.media.status(img.hash) === 'waiting', { message: 'waiting' });
  assert.equal(old.requests.length, 0);
});

test('bad bytes are refused, and the blob comes from another peer', async () => {
  const [a, b] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(CHUNK_BYTES + 500);
  const entry = await postImages(b, [img]);
  await a.store.ingest(entry.msg);

  // A liar answers first with the right size but the wrong content.
  const liar = await probe(a);
  a.media.request(img.hash);
  await until(() => liar.requests.length === 1, { message: 'request to the liar' });
  assert.deepEqual(liar.requests[0], { t: 'bget', hash: img.hash });
  const junk = new Uint8Array(img.bytes.length).fill(7);
  liar.conn.sendBlob(chunk(img.hash, 0, junk.length, junk.subarray(0, CHUNK_BYTES)));
  liar.conn.sendBlob(chunk(img.hash, CHUNK_BYTES, junk.length, junk.subarray(CHUNK_BYTES)));
  await until(() => a.media.status(img.hash) === 'waiting', { message: 'liar refused' });
  assert.equal(a.blobs.has(img.hash), false);

  // An honest peer connects: the wanted blob is fetched from it without asking again.
  link(a, b);
  await until(() => a.blobs.has(img.hash), { message: 'fetched from the honest peer' });
  assert.equal(liar.requests.length, 1, 'the liar is not asked again');
});

test('a chunk that disagrees with the declared size ends the attempt', async () => {
  const [node, author] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(1000);
  await node.store.ingest((await postImages(author, [img])).msg);
  const p = await probe(node);
  node.media.request(img.hash);
  await until(() => p.requests.length === 1, { message: 'request' });
  const bigger = new Uint8Array(1200);
  p.conn.sendBlob(chunk(img.hash, 0, bigger.length, bigger));
  await until(() => node.media.status(img.hash) === 'waiting', { message: 'attempt ended' });
});

test('a peer that overruns the declared size is cut off mid-stream', async () => {
  const [node, author] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(1000);
  await node.store.ingest((await postImages(author, [img])).msg);
  const p = await probe(node);
  node.media.request(img.hash);
  await until(() => p.requests.length === 1, { message: 'request' });

  // The header agrees with the post all the way through; the payload does not.
  // Nothing may accumulate past what the signed post committed to, so the
  // second chunk ends the attempt instead of growing the buffer.
  p.conn.sendBlob(chunk(img.hash, 0, 1000, new Uint8Array(600)));
  p.conn.sendBlob(chunk(img.hash, 600, 1000, new Uint8Array(600)));
  await until(() => node.media.status(img.hash) === 'waiting', { message: 'attempt ended' });
  assert.equal(node.blobs.has(img.hash), false, 'nothing stored');
});

test('a peer without the blob says so; the next one is tried', async () => {
  const [a, author] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(1000);
  await a.store.ingest((await postImages(author, [img])).msg);
  const empty = await createMediaNode();
  link(a, empty);
  await until(() => a.swarm.blobPeers().length === 1, { message: 'empty peer identified' });
  a.media.request(img.hash);
  await until(() => a.media.status(img.hash) === 'waiting', { message: 'refused by the empty peer' });
  link(a, author);
  await until(() => a.blobs.has(img.hash), { message: 'fetched from the author' });
});

test('display versions of followed authors are prefetched; sensitive posts and zoom versions are not', async () => {
  const [a, b] = await Promise.all([createMediaNode(), createMediaNode()]);
  const plain = await fakeImage(1000, { fill: 1 });
  const hidden = await fakeImage(1000, { fill: 2 });
  const zoomBlob = await fakeImage(3000, { fill: 3 });
  await b.blobs.put(zoomBlob.hash, zoomBlob.bytes);
  const zoom = { hash: zoomBlob.hash, type: 'image/webp', width: 2560, height: 1920, bytes: 3000 };
  await postImages(b, [{ ...plain, image: { ...plain.image, zoom } }]);
  const last = await postImages(b, [hidden], { sensitive: true });
  link(a, b);
  await synced(a, last);
  await sleep(1300);
  assert.equal(a.blobs.has(plain.hash), false, 'not followed yet: nothing prefetched');

  await a.store.publish(a.identity, 'follow', { target: b.identity.id, following: true });
  await until(() => a.blobs.has(plain.hash), { message: 'prefetch after follow', timeout: 4000 });
  await sleep(200);
  assert.equal(a.blobs.has(hidden.hash), false, 'sensitive post not prefetched');
  assert.equal(a.blobs.has(zoomBlob.hash), false, 'zoom version not prefetched');
  assert.ok(a.media.keeps(plain.hash), 'followed author: kept for good');
});

test('on a metered connection nothing is prefetched, but requested images still load', async () => {
  let metered = true;
  const [a, b] = await Promise.all([createMediaNode({ media: { isMetered: () => metered } }), createMediaNode()]);
  const first = await fakeImage(1000, { fill: 1 });
  const second = await fakeImage(1000, { fill: 2 });
  await postImages(b, [first]);
  const last = await postImages(b, [second]);
  await a.store.publish(a.identity, 'follow', { target: b.identity.id, following: true });
  link(a, b);
  await synced(a, last);
  await sleep(1300);
  assert.equal(a.blobs.has(first.hash) || a.blobs.has(second.hash), false, 'no prefetch while metered');

  a.media.request(second.hash);
  await until(() => a.blobs.has(second.hash), { message: 'on-screen image' });
  assert.equal(a.blobs.has(first.hash), false);

  metered = false;
  a.media.refresh();
  await until(() => a.blobs.has(first.hash), { message: 'prefetch once unmetered', timeout: 4000 });
});

test('a post you rewisped is kept like your own; what a follow passed on is prefetched', async () => {
  const [a, b, stranger] = await Promise.all([createMediaNode(), createMediaNode(), createMediaNode()]);
  const mine = await fakeImage(1000, { fill: 1 });
  const theirs = await fakeImage(1000, { fill: 2 });
  const passed = await postImages(stranger, [mine]);
  const alsoPassed = await postImages(stranger, [theirs]);
  link(a, stranger);
  link(b, stranger);
  await synced(a, alsoPassed);
  await sleep(1300);
  assert.equal(a.blobs.has(mine.hash), false, 'a stranger we do not follow: nothing prefetched');
  assert.equal(a.media.keeps(mine.hash), false);

  // We pass one on ourselves: its images are ours to serve from now on.
  await a.store.publish(a.identity, 'rewisp', { target: { id: passed.id, author: stranger.identity.author }, value: true });
  await until(() => a.blobs.has(mine.hash), { message: 'the post we rewisped', timeout: 4000 });
  assert.ok(a.media.keeps(mine.hash), 'kept for good: our followers see it because of us');
  assert.equal(a.media.keeps(theirs.hash), false, 'the other post is still a stranger’s');

  // B follows us; what we passed on is prefetched for them, but not kept.
  await b.store.publish(b.identity, 'follow', { target: a.identity.id, following: true });
  link(a, b);
  await until(() => b.blobs.has(mine.hash), { message: 'prefetched through the rewisp', timeout: 4000 });
  assert.equal(b.media.keeps(mine.hash), false, 'only the person who passed it on keeps it');
});

test('un-rewisping stops keeping the post’s images', async () => {
  const [a, stranger] = await Promise.all([createMediaNode(), createMediaNode()]);
  const img = await fakeImage(1000, { fill: 7 });
  const post = await postImages(stranger, [img]);
  link(a, stranger);
  await synced(a, post);
  const target = { id: post.id, author: stranger.identity.author };
  const now = Date.now();
  await a.store.publish(a.identity, 'rewisp', { target, value: true }, { ts: now - 1000 });
  await until(() => a.media.keeps(img.hash), { message: 'kept while rewisped' });
  await a.store.publish(a.identity, 'rewisp', { target, value: false }, { ts: now });
  assert.equal(a.media.keeps(img.hash), false);
});

test('prefetching off: never prefetches', async () => {
  const [a, b] = await Promise.all([createMediaNode({ media: { prefetch: 'never' } }), createMediaNode()]);
  const img = await fakeImage(1000);
  const entry = await postImages(b, [img]);
  await a.store.publish(a.identity, 'follow', { target: b.identity.id, following: true });
  link(a, b);
  await synced(a, entry);
  await sleep(1300);
  assert.equal(a.blobs.has(img.hash), false);
});
