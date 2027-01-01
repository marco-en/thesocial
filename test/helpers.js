// Shared test helpers (Node).

import { Emitter } from '../src/core/emitter.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity, identityFromKeyPairs } from '../src/core/identity.js';
import { generateSigningKeyPair } from '../src/core/crypto.js';
import { signDeviceClaim } from '../src/core/feed.js';
import { Swarm } from '../src/net/swarm.js';
import { BlobStore } from '../src/core/blobs.js';
import { hashB64url } from '../src/core/crypto.js';
import { canonicalize, utf8 } from '../src/core/encoding.js';
import { BlobExchange } from '../src/net/blob-exchange.js';
import { Media } from '../src/net/media.js';

/** Resolve once `predicate()` is truthy; reject after `timeout` ms. */
export async function until(predicate, { timeout = 2000, message = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${message}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** In-memory stand-in for a Peer: asynchronous delivery, close propagates. */
export class FakeConn extends Emitter {
  constructor(initiator) {
    super();
    this.initiator = initiator;
    this.closed = false;
    this.other = null;
    this.sent = []; // every frame sent, parsed
  }

  /** A FakeConn stands in for a Peer that has already opened. */
  get isOpen() {
    return !this.closed;
  }

  send(data) {
    if (this.closed) throw new Error('closed');
    try {
      this.sent.push(JSON.parse(data));
    } catch {
      this.sent.push(data); // tests deliberately send junk
    }
    const other = this.other;
    setTimeout(() => other && !other.closed && other.emit('message', data), 0);
  }

  /** The blobs channel: strings or binary frames, delivered as 'blob-message' (binary as an ArrayBuffer copy). */
  sendBlob(data) {
    if (this.closed) throw new Error('closed');
    const copy = typeof data === 'string' ? data : ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data.slice(0);
    this.blobsSent.push(copy);
    const other = this.other;
    setTimeout(() => other && !other.closed && other.emit('blob-message', copy), 0);
    return true;
  }

  blobsSent = [];

  /** The chat channel (docs/MESSAGING.md §7), delivered as 'chat-message'. */
  sendChat(data) {
    if (this.closed) throw new Error('closed');
    this.chatSent.push(data);
    const other = this.other;
    setTimeout(() => other && !other.closed && other.emit('chat-message', data), 0);
    return true;
  }

  chatSent = [];

  close() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
    this.other?.close();
  }
}

/** Two connected FakeConns; the first is the initiator. */
export function connPair() {
  const a = new FakeConn(true);
  const b = new FakeConn(false);
  a.other = b;
  b.other = a;
  return [a, b];
}

/**
 * A new device of `root` (an identity on its main device): its identity, and
 * the body of the device message that links it, for the root to publish.
 */
export async function createDevice(root, name = 'Phone') {
  const signing = await generateSigningKeyPair();
  const identity = await identityFromKeyPairs({ signing, encryption: root.keyPairs.encryption, root: root.id });
  const link = { key: identity.author, name, active: true, proof: await signDeviceClaim(signing.privateKey, root.id) };
  return { identity, link };
}

/** A node: identity + store + swarm. */
export async function createNode(swarmOptions) {
  const identity = await createIdentity();
  const store = new Store(new MemoryBackend());
  await store.open();
  const swarm = new Swarm(store, identity, swarmOptions);
  return { identity, store, swarm };
}

/** A node that also stores and exchanges image blobs: + blobs, exchange, media. */
export async function createMediaNode({ exchange: exchangeOptions = {}, media: mediaOptions = {} } = {}) {
  const identity = await createIdentity();
  const backend = new MemoryBackend();
  const store = new Store(backend);
  await store.open();
  const blobs = await new BlobStore(backend).open();
  const swarm = new Swarm(store, identity, { blobs: true });
  const exchange = new BlobExchange({ swarm, blobs, ...exchangeOptions }).start();
  const media = new Media({ store, blobs, exchange, me: identity.id, ...mediaOptions }).start();
  return { identity, store, swarm, blobs, exchange, media };
}

/**
 * Bytes for a fake image plus the post entry describing it. Returns
 * { bytes, hash, image } where image is a valid entry for a post's `images`.
 */
export async function fakeImage(size = 1000, { fill = Math.floor(Math.random() * 256), ...fields } = {}) {
  const bytes = new Uint8Array(size).map((_, i) => (i * 31 + fill) & 0xff);
  const hash = await hashB64url(bytes);
  return { bytes, hash, image: { hash, type: 'image/webp', width: 1280, height: 960, bytes: size, thumb: 'A'.repeat(40), ...fields } };
}

/**
 * A fake video: the manifest blob, its segments' bytes, and the `video` field a
 * post would carry. Returns { video, manifest: { hash, bytes }, segments:
 * [{ hash, bytes }] }, where every `bytes` is a Uint8Array ready to `put`.
 *
 * `total` defaults to exactly what the manifest lists, so a test that wants the
 * post to under-declare passes a smaller one.
 */
export async function fakeVideo({ segments = 3, segmentBytes = 2000, initBytes = 300, ms = 3000, total, ...fields } = {}) {
  const blob = async (size, fill) => {
    const bytes = new Uint8Array(size).map((_, i) => (i * 17 + fill) & 0xff);
    return { bytes, hash: await hashB64url(bytes) };
  };
  const init = await blob(initBytes, 0);
  const media = [];
  for (let i = 0; i < segments; i++) media.push(await blob(segmentBytes, i + 1));
  const manifest = {
    v: 1,
    mime: 'video/mp4',
    codecs: 'avc1.640028,mp4a.40.2',
    width: 1280,
    height: 720,
    ms,
    init: { h: init.hash, b: initBytes },
    seg: media.map((seg) => ({ h: seg.hash, b: segmentBytes, ms: Math.round(ms / segments) })),
  };
  const manifestBytes = utf8(canonicalize(manifest));
  const { bytes: posterBytes, hash: posterHash, image } = await fakeImage(1500, { fill: 9, width: 1280, height: 720 });
  const { thumb, ...poster } = image;
  return {
    manifest: { hash: await hashB64url(manifestBytes), bytes: manifestBytes, object: manifest },
    segments: [init, ...media],
    poster: { hash: posterHash, bytes: posterBytes },
    video: {
      hash: await hashB64url(manifestBytes),
      bytes: manifestBytes.length,
      type: 'video/mp4',
      width: 1280,
      height: 720,
      ms,
      total: total ?? initBytes + segments * segmentBytes,
      poster,
      thumb: 'A'.repeat(40),
      ...fields,
    },
  };
}

/**
 * Publish a post carrying a `fakeVideo`, with every blob of it held locally
 * as the author would hold them: the poster, the manifest and the segments.
 */
export async function postVideo(node, fake, extra = {}) {
  await node.blobs.put(fake.video.poster.hash, fake.poster.bytes);
  await node.blobs.put(fake.manifest.hash, fake.manifest.bytes);
  for (const segment of fake.segments) await node.blobs.put(segment.hash, segment.bytes);
  return node.store.publish(node.identity, 'post', { video: fake.video, ...extra });
}

/** Connect two nodes; `a` initiates. Returns [connOfA, connOfB]. */
export function link(a, b) {
  const [ca, cb] = connPair();
  a.swarm.add(ca);
  b.swarm.add(cb);
  return [ca, cb];
}

export const sameClock = (a, b) => JSON.stringify(sortKeys(a.store.clock())) === JSON.stringify(sortKeys(b.store.clock()));
const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
