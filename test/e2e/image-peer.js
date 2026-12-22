// A third person for the app scenario, "Carol", who posts images and video and
// passes other people's posts on. The app's composer writes none of those from
// a script, and has no video composer at all (DESIGN.md §4.6 is release 2), so
// this page runs the real core and networking code without the UI: it joins the
// app's tabs over BroadcastChannel, publishes posts with real WebP images and a
// real recorded clip, serves their blobs, and takes orders from the scenario.
//
// window.__carol once published: { ready, id, author, posts: { grid, sensitive,
// clip }, zoomHash, clip, peers(), requested, say(), reply(), rewisp(), quote(),
// dm(), dms(), groups(), said(), named() }.
//
// She runs the whole messaging stack — her own prekey bundle, her own sessions,
// and the group service — because the scenario needs a third person who writes
// a real private message, is a real member of a group made in the interface,
// and replicates everyone else's frames without being able to read one.

import { createIdentity } from '../../src/core/identity.js';
import { Chats } from '../../src/core/chats.js';
import { Groups } from '../../src/core/groups.js';
import { Sessions } from '../../src/core/sessions.js';
import { MemoryBackend } from '../../src/core/memory-backend.js';
import { Store } from '../../src/core/store.js';
import { BlobStore } from '../../src/core/blobs.js';
import { Swarm } from '../../src/net/swarm.js';
import { Network } from '../../src/net/network.js';
import { BlobExchange } from '../../src/net/blob-exchange.js';
import { Media } from '../../src/net/media.js';
import { hashB64url } from '../../src/core/crypto.js';
import { canonicalize, utf8 } from '../../src/core/encoding.js';
import { makePostImage } from '../browser/images.js';

const NAMESPACE = 'p2p-social/v1'; // the app's

const identity = await createIdentity();
const backend = new MemoryBackend();
const store = new Store(backend);
await store.open();
const blobs = await new BlobStore(backend).open();
const swarm = new Swarm(store, identity, { blobs: true });
const exchange = new BlobExchange({ swarm, blobs }).start();
new Media({ store, blobs, exchange, me: identity.id, prefetch: 'never' }).start();

async function postWithImages(text, specs, extra = {}) {
  const made = [];
  for (const spec of specs) made.push(await makePostImage(spec));
  for (const { blobs: list } of made) for (const blob of list) await blobs.put(blob.hash, blob.bytes);
  const entry = await store.publish(identity, 'post', { text, images: made.map((m) => m.image), ...extra });
  return { entry, images: made.map((m) => m.image) };
}

/**
 * A real, playable clip, recorded in this browser the way §4.6's third tier
 * records one: `MediaRecorder` over a canvas `captureStream`, with a timeslice
 * so the recording arrives in pieces. Those pieces are the blobs a manifest
 * names — the first is the header every later one needs, which is exactly an
 * initialisation segment — and concatenating them again yields the identical
 * file. That is the whole of release 1's player (§4.5), and this is the one
 * place it is proved against a browser rather than against a fixture.
 *
 * No encoder of ours and no dependency: the composer that would make one of
 * these is release 2, and the spike that chooses its library has not been run
 * (§14). WebM over VP8 is what every Chrome can record, and the app plays what
 * it is given.
 */
async function recordClip({ width = 320, height = 240, frames = 45, fps = 15 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const paint = (i) => {
    ctx.fillStyle = `hsl(${(i * 8) % 360} 70% 45%)`;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round(height / 4)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i), (i * 7) % width, height / 2);
  };

  paint(0);
  const mimeType = ['video/webm;codecs=vp8', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('this browser records no WebM');
  const recorder = new MediaRecorder(canvas.captureStream(fps), { mimeType, videoBitsPerSecond: 400_000 });
  const parts = [];
  recorder.ondataavailable = (event) => event.data.size && parts.push(event.data);
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));
  const started = performance.now();
  recorder.start(400); // a piece every 400 ms, so there is more than one
  for (let i = 1; i <= frames; i++) {
    paint(i);
    await new Promise((resolve) => setTimeout(resolve, 1000 / fps));
  }
  const ms = Math.max(1, Math.round(performance.now() - started));
  recorder.stop();
  await stopped;

  const bytes = [];
  for (const part of parts) bytes.push(new Uint8Array(await part.arrayBuffer()));
  if (bytes.length < 2) throw new Error(`the recorder produced ${bytes.length} piece(s): nothing to segment`);
  return { bytes, ms, width, height, mime: 'video/webm', codecs: mimeType.includes('vp8') ? 'vp8' : 'vp9' };
}

/** Publish a post carrying a recorded clip, holding every blob of it. */
async function postWithVideo(text) {
  const clip = await recordClip();
  const hashes = [];
  for (const part of clip.bytes) hashes.push(await hashB64url(part));
  const [init, ...media] = clip.bytes;
  const manifest = {
    v: 1,
    mime: clip.mime,
    codecs: clip.codecs,
    width: clip.width,
    height: clip.height,
    ms: clip.ms,
    init: { h: hashes[0], b: init.length },
    seg: media.map((part, i) => ({ h: hashes[i + 1], b: part.length, ms: Math.max(1, Math.round(clip.ms / media.length)) })),
  };
  const manifestBytes = utf8(canonicalize(manifest));
  const manifestHash = await hashB64url(manifestBytes);
  // The poster is an ordinary image variant, on the image path and nowhere
  // else (§4.5); `thumb` is the inline placeholder the card shows first.
  const { image, blobs: posterBlobs } = await makePostImage({ label: 'Clip', hue: 280, width: clip.width, height: clip.height });
  const { thumb, ...poster } = image;

  for (const blob of posterBlobs) await blobs.put(blob.hash, blob.bytes);
  await blobs.put(manifestHash, manifestBytes);
  for (let i = 0; i < clip.bytes.length; i++) await blobs.put(hashes[i], clip.bytes[i]);

  const video = {
    hash: manifestHash,
    bytes: manifestBytes.length,
    type: clip.mime,
    width: clip.width,
    height: clip.height,
    ms: clip.ms,
    total: clip.bytes.reduce((sum, part) => sum + part.length, 0),
    poster,
    thumb,
    alt: 'A counter on a changing background',
  };
  const entry = await store.publish(identity, 'post', { text, video });
  return { entry, video, segments: hashes, manifestHash };
}

await store.publish(identity, 'profile', { name: 'Carol', bio: 'Posts pictures.', enc: identity.encryptionPublicKey });
const grid = await postWithImages('Three pictures from Carol', [
  { label: 'One', hue: 200, zoom: true, alt: 'A blue test card labelled One' },
  { label: 'Two', hue: 20, width: 960, height: 1280 },
  { label: 'Three', hue: 120 },
]);
const sensitive = await postWithImages('Sensitive test', [{ label: 'Hidden', hue: 300 }], { sensitive: true });
const clip = await postWithVideo('A clip from Carol');

// Blob requests received, by hash: lets the scenario check what the app asked for.
const requested = {};
swarm.on('conn', (conn) =>
  conn.on('blob-message', (data) => {
    if (typeof data !== 'string') return;
    const { t, hash } = JSON.parse(data);
    if (t === 'bget') requested[hash] = (requested[hash] ?? 0) + 1;
  }),
);

const network = new Network({ swarm, namespace: NAMESPACE, iceServers: [], joinGlobal: false });
network.enableLocal();

// Messaging, as the app has it: this device's own prekey bundle published in
// its log, and the conversation service over both envelopes.
const sessions = await new Sessions({ backend, store, identity }).open();
const groups = await new Groups({ backend, store, identity, sessions }).open();
const chats = await new Chats({ backend, store, blobs, identity, sessions, groups }).open();

const publish = async (type, body) => (await store.publish(identity, type, body)).id;

window.__carol = {
  ready: true,
  id: identity.id,
  author: identity.author,
  posts: { grid: grid.entry.id, sensitive: sensitive.entry.id, clip: clip.entry.id },
  zoomHash: grid.images[0].zoom.hash,
  /** What the clip is made of, for the scenario to check what was asked for. */
  clip: { manifest: clip.manifestHash, segments: clip.segments, total: clip.video.total, ms: clip.video.ms, poster: clip.video.poster.hash },
  peers: () => swarm.peers().filter((p) => p.remote).length,
  requested,
  /** Say something: a plain post, for what the app's composer would write. */
  say: (text) => publish('post', { text }),
  /** Answer a post: a direct reply, so parent and root are the same message. */
  reply: (id, author, text) => publish('post', { text, reply: { parent: { id, author }, root: { id, author } } }),
  /** Pass a post on unchanged, or take it back with `on: false`. */
  rewisp: (id, author, on = true) => publish('rewisp', { target: { id, author }, value: on }),
  /** Pass a post on with something of our own. */
  quote: (id, author, text) => publish('post', { text, quote: { id, author } }),
  /**
   * Write someone a private message, through the same conversation service the
   * app uses: a ratcheted `chat` frame if they have published a prekey bundle,
   * a sealed `dm` otherwise (docs/MESSAGING.md §4.2). The app writes these
   * through its interface; this is the same core code, driven from a script.
   */
  dm: async (to, text) => (await chats.send(to, { text })).id,
  /**
   * Every private message this third party has replicated, as the JSON she
   * holds — both envelopes. She can read none of the ones that are not hers,
   * and the scenario checks exactly that.
   */
  dms: () =>
    store
      .authors()
      .flatMap((author) => store.entries(author))
      .filter((entry) => entry.msg.type === 'dm' || entry.msg.type === 'chat')
      .map((entry) => JSON.stringify(entry.msg)),
  /**
   * The groups this third person is in, as the interface would see them:
   * [{ id, name, epoch, members }]. A group she was added to in the app's
   * interface arrives here as an epoch over the pairwise session, with no
   * public message naming it anywhere (docs/MESSAGING.md §6.2).
   */
  groups: () => groups.list().map(({ id, name, epoch, members }) => ({ id, name, epoch, members })),
  /**
   * The people each message in a conversation names, as the spans it carries
   * (docs/NOTIFICATIONS.md §3.5): a third member reading a group with the core
   * alone, so what is checked is the payload and not a rendering of it.
   */
  named: (id) => chats.conversation(id).messages.map((m) => m.mentions),
  /** What she can read in one conversation, group or person, oldest first. */
  said: (id) =>
    chats
      .conversation(id)
      .messages.map((m) => m.text)
      .filter((text) => text !== null),
};
document.getElementById('out').textContent = `Carol ${identity.id} is online with ${store.size} messages.`;
