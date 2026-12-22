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
import { shortId } from '../src/core/views.js';
import { mentionCandidates, mentionCollator, mentionQuery, resolveMentions } from '../src/ui/lib/mentions.js';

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

// ------------------------------------------- writing one: the `@` completion
//
// Stage 3 (§3.4). Three rules with no interface around them: what is being
// typed under the caret, who it could mean, and what the post ends up carrying.
// The last of them is held to the frozen validator above, which is the whole
// safety of writing a field an older client has to accept.

const collator = mentionCollator('en');
const [ME, CHAIN, STRANGER, FOLLOW, FOLLOWER, OTHER, NAMELESS, HIDDEN] = (
  await Promise.all(Array.from({ length: 8 }, () => createIdentity()))
).map((who) => who.id);
const NAMES = new Map([
  [ME, 'Me'],
  [CHAIN, 'Thread'],
  [STRANGER, 'Xan'],
  [FOLLOW, 'Marco Ennilo'],
  [FOLLOWER, 'Fran'],
  [OTHER, 'Chris'],
  [HIDDEN, 'Muted'],
  // NAMELESS published no profile: there is no name to read, which is the
  // normal case for someone whose log has not arrived.
]);

/** The four things the ranking asks a views of, and nothing else. */
const fixture = () => ({
  nameOf: (id) => NAMES.get(id) ?? null,
  isHidden: (id) => id === HIDDEN,
  followingOf: () => [FOLLOW, HIDDEN],
  followersOf: () => [FOLLOWER],
  knownAuthors: () => [CHAIN, STRANGER, OTHER, NAMELESS],
});

test('mentionQuery: the last @ before the caret, and what follows it', () => {
  assert.deepEqual(mentionQuery('@', 1), { at: 0, query: '' }, 'an empty query is legal: the likeliest people');
  assert.deepEqual(mentionQuery('hi @al', 6), { at: 3, query: 'al' });
  assert.deepEqual(mentionQuery('hi @Marco En', 12), { at: 3, query: 'Marco En' }, 'a name with a space in it');
  assert.deepEqual(mentionQuery('(@al', 4), { at: 1, query: 'al' }, 'after an opening bracket');
  assert.deepEqual(mentionQuery('（@al', 4), { at: 1, query: 'al' }, 'in any script');
  // The caret is what is being typed at, not the end of the text.
  assert.deepEqual(mentionQuery('hi @al and more', 6), { at: 3, query: 'al' });
  assert.equal(mentionQuery('hi @al and more words', 21), null, 'the sentence moved on three spaces ago');
});

test('mentionQuery: nothing to complete', () => {
  assert.equal(mentionQuery('no at sign here', 15), null);
  assert.equal(mentionQuery('mail me at marco@example.com', 28), null, 'a letter before the @ is an address');
  assert.equal(mentionQuery('1@x', 3), null, 'a digit too');
  assert.equal(mentionQuery('x.@y', 4), null, 'and a dot');
  assert.equal(mentionQuery('@ali\nce', 7), null, 'it stops at a newline');
  assert.equal(mentionQuery(`@${'a'.repeat(33)}`, 34), null, 'and at 32 characters');
  assert.ok(mentionQuery(`@${'a'.repeat(32)}`, 33), 'which is itself still a query');
  assert.equal(mentionQuery('@one two three four', 19), null, 'a third space is a sentence, not a name');
  assert.deepEqual(mentionQuery('@one two three', 14), { at: 0, query: 'one two three' }, 'two of them are a name of three words');
});

test('mentionCandidates: the thread first, then follows, followers, the rest', () => {
  const views = fixture();
  const order = mentionCandidates({ views, me: ME, chain: [CHAIN, STRANGER], collator });
  assert.deepEqual(order, [CHAIN, STRANGER, FOLLOW, FOLLOWER, OTHER, NAMELESS], 'the chain keeps the order it was given');
  // Each person once, in the best place they earn: someone in the thread you
  // also follow is in the thread. Inside a tier it is the app's own order for
  // people — those with a name first, by name, then by id.
  assert.deepEqual(mentionCandidates({ views, me: ME, chain: [FOLLOW], collator }), [
    FOLLOW,
    FOLLOWER,
    OTHER,
    CHAIN,
    STRANGER,
    NAMELESS,
  ]);
  assert.ok(!mentionCandidates({ views, me: ME, collator }).includes(ME), 'never yourself');
  assert.ok(!mentionCandidates({ views, me: ME, collator }).includes(HIDDEN), 'and nobody muted or blocked');
});

test('mentionCandidates: matched on name, on a word inside it, and on the id', () => {
  const views = fixture();
  const of = (query) => mentionCandidates({ views, me: ME, collator, query });
  assert.deepEqual(of('mar'), [FOLLOW], 'a prefix of the name, case ignored');
  assert.deepEqual(of('MAR'), [FOLLOW]);
  assert.deepEqual(of('en'), [FOLLOW], 'a word inside it, so "en" finds "Marco Ennilo"');
  assert.deepEqual(of('énn'), [FOLLOW], 'accents ignored: that is what the collator is for');
  assert.deepEqual(of('Marco E'), [FOLLOW], 'and the space in between');
  assert.deepEqual(of(OTHER.slice(0, 8)), [OTHER], 'the short id, which is how you tell two people of one name apart');
  assert.deepEqual(of('nobody by that name'), [], 'nothing matches, so the popup closes itself');
  // Someone with no profile is reachable by id and by nothing else: there is
  // no name to read, which is the normal case before a log arrives (§3.3).
  assert.deepEqual(of(NAMELESS.slice(0, 4)), [NAMELESS]);
});

test('mentionCandidates: ten at a time', async () => {
  const many = [];
  for (let i = 0; i < 14; i++) many.push((await createIdentity()).id);
  const views = {
    nameOf: () => 'Someone',
    isHidden: () => false,
    followingOf: () => many,
    followersOf: () => [],
    knownAuthors: () => [],
  };
  assert.equal(mentionCandidates({ views, me: ME, collator }).length, 10);
});

test('resolveMentions: offsets come from the text as it finally stands', () => {
  const picked = [{ id: alice.id, name: 'Alice' }, { id: bob.id, name: 'Bob' }];
  const text = 'ask @Alice or @Bob';
  assert.deepEqual(resolveMentions(text, picked), [
    { at: 4, len: 6, id: alice.id },
    { at: 14, len: 4, id: bob.id },
  ]);
  assert.deepEqual(resolveMentions(text, []), []);
  // Ascending whatever order they were picked in, because that is the order a
  // reader meets them in — and the order the validator wants.
  assert.deepEqual(resolveMentions(text, [...picked].reverse()).map((m) => m.at), [4, 14]);
});

test('resolveMentions: a name edited away is not in the post', () => {
  const picked = [{ id: alice.id, name: 'Alice' }, { id: bob.id, name: 'Bob' }];
  assert.deepEqual(resolveMentions('ask @Bob', picked), [{ at: 4, len: 4, id: bob.id }], 'Alice was deleted');
  assert.deepEqual(resolveMentions('ask them both', picked), [], 'and so was Bob');
  assert.deepEqual(resolveMentions('ask Alice', picked), [], 'the @ went with it');
});

test('resolveMentions: two people of one name claim occurrences left to right', () => {
  const picked = [{ id: alice.id, name: 'Chris' }, { id: bob.id, name: 'Chris' }];
  assert.deepEqual(resolveMentions('@Chris and @Chris', picked), [
    { at: 0, len: 6, id: alice.id },
    { at: 11, len: 6, id: bob.id },
  ]);
  // One occurrence for two picks: the second finds nothing left to claim.
  assert.deepEqual(resolveMentions('@Chris', picked), [{ at: 0, len: 6, id: alice.id }]);
  // And one person named twice is named once: the frozen rule wants the ids
  // distinct, so the second `@Alice` stays the characters it is.
  assert.deepEqual(resolveMentions('@Alice and @Alice', [{ id: alice.id, name: 'Alice' }]), [{ at: 0, len: 6, id: alice.id }]);
});

test('resolveMentions: a name is searched for, never matched as a pattern', () => {
  const picked = [{ id: alice.id, name: 'a.b(c)*' }];
  assert.deepEqual(resolveMentions('hi @a.b(c)* there', picked), [{ at: 3, len: 8, id: alice.id }]);
  assert.deepEqual(resolveMentions('hi @axbycoz there', picked), [], 'a regex would have matched this; indexOf does not');
});

test('resolveMentions: a nameless person is named by their short id', () => {
  // What the card shows for someone whose profile has not arrived is their
  // short id, so that is what the composer writes and what this finds (§3.3).
  const picked = [{ id: alice.id, name: shortId(alice.id) }];
  const text = `ask @${shortId(alice.id)} about it`;
  assert.deepEqual(resolveMentions(text, picked), [{ at: 4, len: 9, id: alice.id }]);
});

test('resolveMentions: more than the ceiling keeps the earliest in the text', async () => {
  const people = [alice, bob, carol];
  for (let i = people.length; i < LIMITS.mentions + 2; i++) people.push(await createIdentity());
  const picked = people.map((who, i) => ({ id: who.id, name: `P${i}` }));
  const text = picked.map(({ name }) => `@${name}`).join(' ');
  const named = resolveMentions(text, picked);
  assert.equal(named.length, LIMITS.mentions);
  assert.deepEqual(named.map((m) => m.id), people.slice(0, LIMITS.mentions).map((who) => who.id));
});

test('what resolveMentions writes, release 1 accepts: the tie between the two', async () => {
  // Every output above is a body this build — and so every build since release
  // 1 — admits. This is the property stage 3 rests on (§2), so it is checked
  // over the awkward cases rather than over one happy path.
  const picked = [
    { id: alice.id, name: 'Alice' },
    { id: bob.id, name: 'Alice' }, // the same name, a second person
    { id: carol.id, name: '👋 Chris' }, // a name counted in two UTF-16 units
  ];
  const texts = [
    'ask @Alice or @Alice, and @👋 Chris too',
    '@Alice@Alice @👋 Chris',
    'nobody at all',
    '@Alice',
    `${'x'.repeat(200)} @👋 Chris @Alice @Alice`,
  ];
  for (const text of texts) {
    const mentions = resolveMentions(text, picked);
    if (!mentions.length) continue;
    assert.ok(post({ text, mentions }), `accepted: ${text}`);
    assert.ok(isMentionList(mentions, text));
    // The spans really are the names, counted the way a reader counts them.
    for (const { at, len, id } of mentions) {
      const name = picked.find((p) => p.id === id).name;
      assert.equal(text.slice(at, at + len), `@${name}`);
    }
  }
});
