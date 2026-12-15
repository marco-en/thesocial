// A third person for the app scenario, "Carol", who posts images and passes
// other people's posts on. The app's composer writes neither images from a
// script nor replies and rewisps (release 1 only shows those, DESIGN.md §4.3),
// so this page runs the real core and networking code without the UI: it joins
// the app's tabs over BroadcastChannel, publishes posts with real WebP images,
// serves their blobs, and takes orders from the scenario.
//
// window.__carol once published: { ready, id, author, posts: { grid, sensitive },
// zoomHash, peers(), requested, say(), reply(), rewisp(), quote(), dm(), dms(),
// groups(), said() }.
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

await store.publish(identity, 'profile', { name: 'Carol', bio: 'Posts pictures.', enc: identity.encryptionPublicKey });
const grid = await postWithImages('Three pictures from Carol', [
  { label: 'One', hue: 200, zoom: true, alt: 'A blue test card labelled One' },
  { label: 'Two', hue: 20, width: 960, height: 1280 },
  { label: 'Three', hue: 120 },
]);
const sensitive = await postWithImages('Sensitive test', [{ label: 'Hidden', hue: 300 }], { sensitive: true });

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
  posts: { grid: grid.entry.id, sensitive: sensitive.entry.id },
  zoomHash: grid.images[0].zoom.hash,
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
  /** What she can read in one conversation, group or person, oldest first. */
  said: (id) =>
    chats
      .conversation(id)
      .messages.map((m) => m.text)
      .filter((text) => text !== null),
};
document.getElementById('out').textContent = `Carol ${identity.id} is online with ${store.size} messages.`;
