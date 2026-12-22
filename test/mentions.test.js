// Naming someone in a post (docs/NOTIFICATIONS.md §3). The validator is tested
// exhaustively because it is frozen: this is the release that only *accepts* a
// `mentions` field (§2), and a later composer writing one this build refuses
// would end that author's log for every client still running it — a fork that
// never heals. So what is checked here is also a record of what may never be
// tightened.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentity } from '../src/core/identity.js';
import { createMessage, verifyMessage, isValidBody, isMentionList, LIMITS } from '../src/core/feed.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';

const alice = await createIdentity();
const bob = await createIdentity();
const carol = await createIdentity();

// "hello @Alice Example and @Bob": the two spans it really has.
const TEXT = 'hello @Alice Example and @Bob';
const AT_ALICE = { at: 6, len: 14, id: alice.id };
const AT_BOB = { at: 25, len: 4, id: bob.id };

const post = (body) => isValidBody('post', body);

test('a post may name people, as spans of its own text', () => {
  assert.ok(post({ text: TEXT, mentions: [AT_ALICE, AT_BOB] }));
  assert.ok(post({ text: TEXT, mentions: [AT_ALICE] }));
  assert.ok(isMentionList([AT_ALICE, AT_BOB], TEXT));

  // Alongside everything else a post may carry.
  const ref = { id: 'M'.repeat(43), author: carol.id };
  assert.ok(post({ text: TEXT, mentions: [AT_ALICE], reply: { parent: ref, root: ref } }));
  assert.ok(post({ text: TEXT, mentions: [AT_ALICE], quote: ref }));
  assert.ok(post({ text: '@Alice', mentions: [{ at: 0, len: 6, id: alice.id }] }), 'a span at the start');
  assert.ok(post({ text: 'hi @A', mentions: [{ at: 3, len: 2, id: alice.id }] }), 'the shortest span: @ and one character');
  assert.ok(
    post({
      text: `x @${'a'.repeat(60)}`,
      mentions: [{ at: 2, len: 61, id: alice.id }],
    }),
    'a span reaching the end of the text',
  );
});

test('a post without mentions is exactly the post it was before', () => {
  // The field's absence changes nothing: every fixture this project already has
  // is a post with no `mentions`, and that is what most posts stay.
  assert.ok(post({ text: 'hello' }));
  assert.ok(post({ text: 'hello', mentions: undefined }));
  assert.ok(!post({ text: 'hello', mentions: null }));
  assert.ok(!post({ text: 'hello', mentions: [] }), 'an empty list is not a post that names nobody');
});

test('what the frozen rule refuses', async () => {
  // A picture post, to show that a mention with no text to be a span of is
  // refused for that reason and not for want of anything to show.
  const image = { hash: 'H'.repeat(43), type: 'image/webp', width: 800, height: 600, bytes: 50_000, thumb: 'T'.repeat(40) };
  assert.ok(post({ images: [image] }));

  const bad = {
    'no text to be a span of': { images: [image], mentions: [AT_ALICE] },
    'a span past the end': { text: 'hi @A', mentions: [{ at: 3, len: 3, id: alice.id }] },
    'a span of one character': { text: TEXT, mentions: [{ ...AT_ALICE, len: 1 }] },
    'a span of nothing': { text: TEXT, mentions: [{ ...AT_ALICE, len: 0 }] },
    'a negative offset': { text: TEXT, mentions: [{ ...AT_ALICE, at: -1 }] },
    'a fractional offset': { text: TEXT, mentions: [{ ...AT_ALICE, at: 6.5 }] },
    'a fractional length': { text: TEXT, mentions: [{ ...AT_ALICE, len: 14.5 }] },
    'an offset as text': { text: TEXT, mentions: [{ ...AT_ALICE, at: '6' }] },
    'a span not starting at @': { text: TEXT, mentions: [{ ...AT_ALICE, at: 7 }] },
    'overlapping spans': { text: TEXT, mentions: [AT_ALICE, { at: 10, len: 4, id: bob.id }] },
    'touching spans in the wrong order': { text: TEXT, mentions: [AT_BOB, AT_ALICE] },
    'the same id twice': { text: TEXT, mentions: [AT_ALICE, { ...AT_BOB, id: alice.id }] },
    'an id that is not one': { text: TEXT, mentions: [{ ...AT_ALICE, id: 'alice' }] },
    'a ref in place of an id': { text: TEXT, mentions: [{ ...AT_ALICE, id: { id: alice.id, author: alice.id } }] },
    'a field nobody knows': { text: TEXT, mentions: [{ ...AT_ALICE, name: 'Alice' }] },
    'a missing field': { text: TEXT, mentions: [{ at: 6, id: alice.id }] },
    'not a list': { text: TEXT, mentions: AT_ALICE },
    'a list of nothing': { text: TEXT, mentions: [null] },
  };
  for (const [name, body] of Object.entries(bad)) assert.equal(post(body), false, name);

  // The ceiling, and one over it: `@pN ` spans, four characters each.
  const naming = async (n) => {
    const people = await Promise.all(Array.from({ length: n }, () => createIdentity()));
    return {
      text: people.map((_, i) => `@p${i}`).join(' '),
      mentions: people.map((who, i) => ({ at: i * 4, len: 3, id: who.id })),
    };
  };
  assert.ok(post(await naming(LIMITS.mentions)), `${LIMITS.mentions} is the ceiling`);
  assert.equal(post(await naming(LIMITS.mentions + 1)), false, 'one over it is refused');
});

test('a mention is counted in UTF-16 units, the ones slice() counts in', () => {
  // An emoji is two of them, so the span that follows one is at 2, not 1 — and
  // a client that counted code points would render the name one place short.
  const text = '👋 @Alice';
  assert.equal(text.indexOf('@'), 3);
  assert.ok(post({ text, mentions: [{ at: 3, len: 6, id: alice.id }] }));
  assert.equal(post({ text, mentions: [{ at: 2, len: 6, id: alice.id }] }), false, 'the @ is not there');
});

test('a post naming someone is signed, verified and replicated like any other', async () => {
  const store = new Store(new MemoryBackend());
  await store.open();
  const second = new Store(new MemoryBackend());
  await second.open();

  const naming = await store.publish(carol, 'post', { text: TEXT, mentions: [AT_ALICE, AT_BOB] });
  const after = await store.publish(carol, 'post', { text: 'and the next thing I said' });
  assert.equal((await verifyMessage(JSON.parse(JSON.stringify(naming.msg)))).ok, true);

  // The whole point of release 1: a mention does not end the log for anybody
  // running this build. Message 2 lands, and message 3 after it, with no gap.
  const wire = (entry) => JSON.parse(JSON.stringify(entry.msg));
  assert.equal((await second.ingest(wire(naming))).status, 'added');
  assert.equal((await second.ingest(wire(after))).status, 'added', 'no gap: the mention did not end the log');
  assert.deepEqual(
    second.entries(carol.id).map((e) => e.msg.body.text),
    [TEXT, 'and the next thing I said'],
  );
});

test('createMessage refuses a mention this build would not accept from anybody', async () => {
  // The writer is tied to the frozen rule by the same validator, which is what
  // keeps stage 3's composer from publishing a log-forking post by accident.
  await assert.rejects(() => createMessage(carol, null, 'post', { text: TEXT, mentions: [{ at: 7, len: 14, id: alice.id }] }), TypeError);
  const { msg } = await createMessage(carol, null, 'post', { text: TEXT, mentions: [AT_ALICE] });
  assert.deepEqual(msg.body.mentions, [AT_ALICE]);
});
