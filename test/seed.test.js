// Links that carry a post (DESIGN.md §4.4): the codec that puts a signed post
// in a URL, and the side store that holds one without the log it belongs to.
//
// The point of the codec is that the reader checks everything: the signature,
// and that the message hashes to the id the link's path names. These tests are
// mostly about what it refuses.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encodeSeed, decodeSeed, SeedStore, SEED_CHAR_CAP } from '../src/core/seed.js';
import { b64url, utf8, pipeBytes } from '../src/core/encoding.js';
import { buildViews } from '../src/core/views.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity } from '../src/core/identity.js';

/** An identity with a store, a profile and one post. */
async function author({ text = 'A post worth sharing' } = {}) {
  const identity = await createIdentity();
  const store = new Store(new MemoryBackend());
  await store.open();
  const profile = await store.publish(identity, 'profile', { name: 'Ada', enc: identity.encryptionPublicKey });
  const post = await store.publish(identity, 'post', { text });
  return { identity, store, profile, post };
}

/** A code built here rather than by encodeSeed, to test payloads it would never write. */
async function rawCode(payload) {
  return b64url(await pipeBytes(utf8(JSON.stringify(payload)), new CompressionStream('deflate-raw')));
}

const RANDOM_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const noisy = (n) => Array.from({ length: n }, () => RANDOM_CHARS[Math.floor(Math.random() * RANDOM_CHARS.length)]).join('');

test('round-trips a post through a link', async () => {
  const { post } = await author();
  const code = await encodeSeed(post);
  assert.match(code, /^[A-Za-z0-9_-]+$/);

  const seed = await decodeSeed(code, post.id);
  assert.ok(seed, 'the seed decodes');
  assert.deepEqual(seed.post.msg, post.msg);
  assert.equal(seed.post.id, post.id);
  assert.equal(seed.profile, null, 'no profile unless one was seeded');
});

test('carries the author’s profile when it is from the same log', async () => {
  const { post, profile } = await author();
  const seed = await decodeSeed(await encodeSeed(post, profile), post.id);
  assert.deepEqual(seed.profile.msg, profile.msg);
  assert.equal(seed.profile.msg.body.name, 'Ada');
});

test('drops a profile signed by another log', async () => {
  // Nothing here can tie a device log's post to the identity a profile names
  // (§3.2), so a profile from elsewhere is not a name this link gets to claim.
  const { post } = await author();
  const other = await author();
  const code = await rawCode({ m: post.msg, p: other.profile.msg });

  const seed = await decodeSeed(code, post.id);
  assert.ok(seed, 'the post still stands');
  assert.equal(seed.profile, null, 'the borrowed profile is dropped');
});

test('tolerates whitespace a mail client wrapped into the link', async () => {
  const { post } = await author();
  const code = await encodeSeed(post);
  const wrapped = `${code.slice(0, 30)}\n ${code.slice(30, 60)}\r\n${code.slice(60)}`;
  assert.ok(await decodeSeed(wrapped, post.id));
});

test('refuses a seed whose signature does not hold', async () => {
  const { post } = await author();
  const sig = post.msg.sig;
  const forged = { ...post.msg, sig: (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1) };

  assert.equal(await decodeSeed(await rawCode({ m: forged }), post.id), null);
});

test('refuses a seed that is not the post the path names', async () => {
  const { post } = await author();
  const other = await author();
  const code = await encodeSeed(post);

  // The right post under the wrong id: the hash is what binds the two.
  assert.equal(await decodeSeed(code, other.post.id), null);
  // Edited text: a different message, so a different id, so dropped.
  const edited = await rawCode({ m: { ...post.msg, body: { text: 'Something I never wrote' } } });
  assert.equal(await decodeSeed(edited, post.id), null);
  // The wrong log in the path, when the caller gives one to check.
  assert.equal(await decodeSeed(code, post.id, other.identity.id), null);
  assert.ok(await decodeSeed(code, post.id, post.msg.author), 'the right log passes');
});

test('refuses anything that is not a post, so never a dm', async () => {
  const { profile } = await author();
  // A perfectly signed message of the wrong type.
  assert.equal(await decodeSeed(await rawCode({ m: profile.msg }), profile.id), null);
  // And the type the design says may never travel in a link.
  assert.equal(await decodeSeed(await rawCode({ m: { ...profile.msg, type: 'dm' } }), profile.id), null);
  await assert.rejects(encodeSeed(profile), /only a post can be seeded/);
});

test('refuses damaged, empty and absurd codes', async () => {
  const { post } = await author();
  for (const code of ['', '   ', 'not base64 !!', 'AAAA', 'z'.repeat(17 * 1024), null, undefined, 42]) {
    assert.equal(await decodeSeed(code, post.id), null, `refused: ${String(code).slice(0, 20)}`);
  }
  // A valid code under an id that isn't one.
  assert.equal(await decodeSeed(await encodeSeed(post), 'not-an-id'), null);
});

test('refuses a payload that expands past the cap', async () => {
  const { post } = await author();
  const bomb = await rawCode({ m: post.msg, filler: 'z'.repeat(2 * 1024 * 1024) });
  assert.ok(bomb.length < 16 * 1024, 'a small code, by design');
  assert.equal(await decodeSeed(bomb, post.id), null);
});

test('declines to write a code longer than the cap', async () => {
  // High-entropy text doesn't compress, so a long post runs past the cap and
  // the caller is told to offer a plain link instead.
  const big = await author({ text: noisy(4000) });
  assert.equal(await encodeSeed(big.post), null);

  const small = await author({ text: 'Short' });
  const code = await encodeSeed(small.post);
  assert.ok(code.length < SEED_CHAR_CAP, `a text post fits: ${code.length} chars`);
  // The cap is the caller's, so a tighter one refuses what the default takes.
  assert.equal(await encodeSeed(small.post, null, { cap: 10 }), null);
});

test('a text post makes a link of a usable length', async () => {
  // Prose, not a repeated character: `author`, `prev` and `sig` don't compress
  // at all and real text barely does, so this is the length people would see.
  const words = 'the quick brown fox jumps over a lazy dog while nobody watches the river turn gold'.split(' ');
  const prose = (n) => {
    let out = '';
    while (out.length < n) out += `${words[out.length % words.length]} `;
    return out.slice(0, n);
  };
  const { post, profile } = await author({ text: prose(200) });
  const bare = await encodeSeed(post);
  const withProfile = await encodeSeed(post, profile);

  // The figures §4.4 quotes, with room to move: the point is that a text post
  // is a link people can paste, and that a name costs little.
  assert.ok(bare.length > 300 && bare.length < 600, `bare seed: ${bare.length} chars`);
  assert.ok(withProfile.length - bare.length < 320, `a profile costs ${withProfile.length - bare.length} chars`);
});

test('an image post fits a link, four images do not', async () => {
  // A real thumbnail is base64 of compressed image bytes, so it is noise and
  // the seed carries it whole. One image fits the cap; four run past it, which
  // is the case §4.4 hands back to the plain link.
  const thumb = () => noisy(1000);
  const image = () => ({ hash: noisy(43), type: 'image/webp', width: 1280, height: 960, bytes: 200000, thumb: thumb(), alt: noisy(400) });
  const { identity, store } = await author();

  const one = await store.publish(identity, 'post', { text: 'Look at this', images: [image()] });
  const code = await encodeSeed(one);
  assert.ok(code && code.length < SEED_CHAR_CAP, `one image: ${code?.length} chars`);
  assert.ok((await decodeSeed(code, one.id)).post.msg.body.images[0].thumb.length === 1000, 'the thumbnail survives');

  const four = await store.publish(identity, 'post', { text: 'Four', images: [image(), image(), image(), image()] });
  assert.equal(await encodeSeed(four), null, 'four images are past the cap');
});

test('the side store keeps what it is given, newest use last', async () => {
  const { post, profile } = await author();
  const seeds = new SeedStore();
  seeds.add(post, profile);

  assert.equal(seeds.size, 2);
  assert.equal(seeds.get(post.id).msg.body.text, 'A post worth sharing');
  assert.ok(seeds.has(profile.id));
  assert.equal(seeds.get('missing'), null);
  assert.equal(seeds.profileOf(post.msg.author).id, profile.id);
  assert.equal(seeds.profileOf('nobody'), null);
  seeds.add(null); // a seed that didn't carry a profile
  assert.equal(seeds.size, 2);
});

test('the side store is bounded, and reading counts as a use', async () => {
  const seeds = new SeedStore({ capacity: 3 });
  const made = [];
  for (let i = 0; i < 4; i++) {
    const { post } = await author({ text: `post ${i}` });
    made.push(post);
  }
  seeds.add(made[0], made[1], made[2]);
  seeds.get(made[0].id); // used, so no longer the oldest
  seeds.add(made[3]);

  assert.equal(seeds.size, 3);
  assert.ok(seeds.has(made[0].id), 'the one just read survives');
  assert.ok(!seeds.has(made[1].id), 'the least recently used went');
  assert.ok(seeds.has(made[2].id) && seeds.has(made[3].id));
});

test('a seeded post stays out of the clock, the counts and the feeds', async () => {
  // The invariant that keeps a link-carried message from behaving like one of
  // ours: it is not in the store, so nothing derived from the store sees it.
  const me = await createIdentity();
  const store = new Store(new MemoryBackend());
  await store.open();
  await store.publish(me, 'profile', { name: 'Me', enc: me.encryptionPublicKey });

  const stranger = await author();
  const seed = await decodeSeed(await encodeSeed(stranger.post, stranger.profile), stranger.post.id);
  const seeds = new SeedStore();
  seeds.add(seed.post, seed.profile);

  // What a peer would be told we hold, and what the interface derives.
  assert.ok(!(stranger.identity.id in store.clock()), 'not in the clock');
  assert.equal(store.get(stranger.post.id), undefined, 'not in the store');

  const views = buildViews(store, me.id);
  assert.equal(views.entryOf(stranger.post.id), null, 'not an entry');
  assert.equal(views.nameOf(stranger.identity.id), null, 'the seeded profile is not a name we publish');
  assert.equal(views.replyCountOf(stranger.post.id), 0);
  assert.equal(views.likesOf(stranger.post.id).size, 0);
  assert.equal(views.rewispsOf(stranger.post.id).size, 0);
  assert.equal(views.postCountOf(stranger.identity.id), 0);
  assert.equal(views.homeFeed().length, 0, 'not in the home feed');
  assert.equal(views.everyoneFeed?.().length ?? 0, 0);

  // And it is still there to render, which is the whole point.
  assert.equal(seeds.get(stranger.post.id).msg.body.text, 'A post worth sharing');
});

test('a reply written from a seeded post carries the right refs', async () => {
  // replyRefsTo only needs the entry's id and message, so a seed is enough to
  // answer: the root is the post itself for a top-level one, and otherwise the
  // claim the seeded post passes on (§4.3, §4.4).
  const me = await createIdentity();
  const store = new Store(new MemoryBackend());
  await store.open();
  const views = buildViews(store, me.id);

  const top = await author();
  const seeded = (await decodeSeed(await encodeSeed(top.post), top.post.id)).post;
  assert.deepEqual(views.replyRefsTo(seeded), {
    parent: { id: top.post.id, author: top.post.msg.author },
    root: { id: top.post.id, author: top.post.msg.author },
  });

  // A seeded reply: we hold none of its chain, so its claimed root travels on.
  const claimed = { id: top.post.id, author: top.post.msg.author };
  const replyRef = { parent: claimed, root: claimed };
  const other = await createIdentity();
  const otherStore = new Store(new MemoryBackend());
  await otherStore.open();
  const reply = await otherStore.publish(other, 'post', { text: 'Answering', reply: replyRef });
  const seededReply = (await decodeSeed(await encodeSeed(reply), reply.id)).post;

  assert.deepEqual(views.replyRefsTo(seededReply), {
    parent: { id: reply.id, author: reply.msg.author },
    root: claimed,
  });
});
