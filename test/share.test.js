// Building a link to a post (DESIGN.md §4.4).
//
// The trap this guards is the query string: `?profile=` and `?trackers=`
// belong to the tab they were typed in (bootstrap.js), so a link copied from a
// test tab must not carry them, or its recipient lands in a separate database
// with pinned trackers.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { appUrl, postUrl, postLinks, shareUrl } from '../src/ui/lib/share.js';
import { decodeSeed } from '../src/core/seed.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity } from '../src/core/identity.js';

/** Stands in for window.location, as a tab in the middle of a session has it. */
const loc = (overrides = {}) => ({
  origin: 'https://marco-en.github.io',
  pathname: '/wisp/',
  search: '?profile=bob&trackers=ws%3A%2F%2F127.0.0.1%3A8000',
  hash: '#/home',
  ...overrides,
});

async function post(text = 'Shareable') {
  const identity = await createIdentity();
  const store = new Store(new MemoryBackend());
  await store.open();
  const profile = await store.publish(identity, 'profile', { name: 'Ada', enc: identity.encryptionPublicKey });
  return { identity, store, profile, entry: await store.publish(identity, 'post', { text }) };
}

test('the app’s address keeps the path and drops the session', () => {
  assert.equal(appUrl(loc()), 'https://marco-en.github.io/wisp/');
  // Served from the root, and from a dev server on a port.
  assert.equal(appUrl(loc({ pathname: '/' })), 'https://marco-en.github.io/');
  assert.equal(appUrl(loc({ origin: 'http://localhost:8080', pathname: '/' })), 'http://localhost:8080/');
});

test('a post’s link carries no trace of the tab it was copied from', async () => {
  const { entry } = await post();
  const url = postUrl({ id: entry.id, author: entry.msg.author }, null, loc());

  assert.equal(url, `https://marco-en.github.io/wisp/#/p/${entry.msg.author}/${entry.id}`);
  assert.ok(!url.includes('profile='), 'no ?profile=');
  assert.ok(!url.includes('trackers='), 'no ?trackers=');
  assert.ok(!url.includes('#/home'), 'not the hash we were on');
});

test('both links are offered, and the seeded one decodes to the post', async () => {
  const { entry, profile } = await post('A post to share');
  const { plain, seeded } = await postLinks(entry, profile, loc());

  assert.equal(plain, postUrl({ id: entry.id, author: entry.msg.author }, null, loc()));
  assert.ok(seeded.startsWith(`${plain}?s=`), 'the seed rides on the same address');

  // What a recipient's browser would do with it: parse, then verify.
  const url = new URL(seeded);
  const [path, query] = url.hash.slice(1).split('?');
  const [, , author, id] = path.split('/');
  const seed = await decodeSeed(new URLSearchParams(query).get('s'), id, author);
  assert.equal(seed.post.msg.body.text, 'A post to share');
  assert.equal(seed.profile.msg.body.name, 'Ada');
});

test('the seed lives in the fragment, which browsers do not send to the host', async () => {
  const { entry, profile } = await post();
  const { seeded } = await postLinks(entry, profile, loc());
  const url = new URL(seeded);

  assert.equal(url.search, '', 'nothing in the query string');
  assert.ok(url.hash.includes('?s='), 'the seed is inside the fragment');
  // What the host would see in its log is the app itself, and no more.
  assert.equal(`${url.origin}${url.pathname}`, 'https://marco-en.github.io/wisp/');
});

test('only the plain link is offered for a post too big to travel', async () => {
  // High-entropy text doesn't compress, so the longest posts run past the cap.
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const noise = Array.from({ length: 4000 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  const { entry } = await post(noise);

  const { plain, seeded } = await postLinks(entry, null, loc());
  assert.ok(plain.length < 200, 'the plain link is short whatever the post says');
  assert.equal(seeded, null, 'the caller is told to offer only the plain link');
});

test('sharing never throws when the browser has no share sheet', async () => {
  const navigator = globalThis.navigator;
  try {
    // Node has a navigator without `share`; make the absence explicit anyway.
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    assert.equal(await shareUrl('https://example.invalid/#/p/a/b', 'A post'), false);

    // A sheet the person dismissed is a refusal, not a crash: the caller copies instead.
    Object.defineProperty(globalThis, 'navigator', {
      value: { share: () => Promise.reject(new Error('AbortError')) },
      configurable: true,
    });
    assert.equal(await shareUrl('https://example.invalid/#/p/a/b', 'A post'), false);

    Object.defineProperty(globalThis, 'navigator', { value: { share: () => Promise.resolve() }, configurable: true });
    assert.equal(await shareUrl('https://example.invalid/#/p/a/b', 'A post'), true);
  } finally {
    Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
  }
});
