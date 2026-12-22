import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity } from '../src/core/identity.js';
import { createMessage, signPrekeyClaim } from '../src/core/feed.js';
import { buildViews, sortTime, shortId } from '../src/core/views.js';
import { createDevice } from './helpers.js';

/** A `prekeys` body for `device`, signed by it: the one message a device writes by itself. */
async function prekeysBody(device) {
  const bundle = { ik: device.encryptionPublicKey, spk: (await createIdentity()).encryptionPublicKey, exp: Date.now() + 30 * 86_400_000 };
  return { ...bundle, spkSig: await signPrekeyClaim(device.signingKey, bundle) };
}

async function setup() {
  const [alice, bob, carol] = await Promise.all([createIdentity(), createIdentity(), createIdentity()]);
  const store = new Store(new MemoryBackend());
  await store.open();
  const pub = (who, type, body, options) => store.publish(who, type, body, options);
  return { alice, bob, carol, store, pub };
}

test('latest profile wins and names are trimmed', async () => {
  const { alice, store, pub } = await setup();
  await pub(alice, 'profile', { name: 'Al', enc: alice.encryptionPublicKey });
  await pub(alice, 'profile', { name: '  Alice  ', bio: 'hi', enc: alice.encryptionPublicKey });
  const v = buildViews(store, alice.id);
  assert.equal(v.nameOf(alice.id), 'Alice');
  assert.equal(v.profiles.get(alice.id).bio, 'hi');
  assert.equal(v.nameOf('unknown'), null);
});

test('follows: latest value wins, followers are derived, self-follows ignored', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  await pub(alice, 'follow', { target: carol.id, following: true });
  await pub(alice, 'follow', { target: carol.id, following: false });
  await pub(alice, 'follow', { target: alice.id, following: true });
  await pub(bob, 'follow', { target: carol.id, following: true });

  const v = buildViews(store, alice.id);
  assert.deepEqual([...v.following], [bob.id]);
  assert.ok(v.isFollowing(bob.id));
  assert.ok(!v.isFollowing(carol.id));
  assert.deepEqual([...v.followersOf(carol.id)], [bob.id]);
  assert.deepEqual([...v.followersOf(bob.id)], [alice.id]);
  assert.equal(v.followersOf(alice.id).size, 0);
  assert.ok(!v.knownAuthors().has(carol.id), 'someone only a stranger follows is nobody to list');
});

test('the people list holds people, not page loads and seeds', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const dave = await createIdentity();
  await pub(alice, 'profile', { name: 'Alice', enc: alice.encryptionPublicKey });
  // What a browser that opened the site and left leaves behind: one message,
  // published by the device itself (DESIGN.md §3).
  await pub(bob, 'prekeys', await prekeysBody(bob));
  // And what a seed's log holds: follows, including of that page load, because
  // an archive seed follows whatever the people list hands it (docs/SEED.md).
  await pub(carol, 'follow', { target: alice.id, following: true });
  await pub(carol, 'follow', { target: bob.id, following: true });

  let v = buildViews(store, alice.id);
  assert.ok(!v.knownAuthors().has(bob.id), 'a page load is nobody, seed or no seed');
  assert.ok(!v.knownAuthors().has(carol.id), 'a log of follows and nothing else is not a person');
  assert.ok(v.knownAuthors().has(alice.id), 'a profile is');

  // A post is as good as a profile, and your own follow puts anyone on the
  // page: a follow by id arrives before the log does.
  await pub(bob, 'post', { text: 'something of my own at last' });
  await pub(alice, 'follow', { target: dave.id, following: true });
  v = buildViews(store, alice.id);
  assert.ok(v.knownAuthors().has(bob.id), 'someone who posted');
  assert.ok(v.knownAuthors().has(dave.id), 'someone I follow, before anything of theirs has arrived');
});

test('likes: latest value per author wins', async () => {
  const { alice, bob, store, pub } = await setup();
  const post = await pub(alice, 'post', { text: 'hello' });
  await pub(bob, 'like', { target: post.id, value: true });
  await pub(alice, 'like', { target: post.id, value: true });
  await pub(alice, 'like', { target: post.id, value: false });
  const v = buildViews(store, alice.id);
  assert.deepEqual([...v.likesOf(post.id)], [bob.id]);
  assert.equal(v.likesOf('nothing').size, 0);
});

test('posts are newest first; home feed is me plus people I follow', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  await pub(alice, 'post', { text: 'a1' }, { ts: now - 3000 });
  await pub(bob, 'post', { text: 'b1' }, { ts: now - 2000 });
  await pub(carol, 'post', { text: 'c1' }, { ts: now - 1000 });
  await pub(alice, 'follow', { target: bob.id, following: true });

  const v = buildViews(store, alice.id);
  assert.deepEqual(v.posts.map((e) => e.msg.body.text), ['c1', 'b1', 'a1']);
  assert.deepEqual(v.homeFeed().map((item) => item.post.msg.body.text), ['b1', 'a1']);
  assert.deepEqual(v.postsBy(carol.id).map((e) => e.msg.body.text), ['c1']);
  assert.equal(v.postCountOf(alice.id), 1);
});

test('a future-dated post sorts no later than when it was received', async () => {
  const { alice, bob } = await setup();
  const replica = new Store(new MemoryBackend());
  await replica.open();
  const future = await createMessage(alice, null, 'post', { text: 'from the future' }, { ts: Date.now() + 10 * 365 * 86400_000 });
  await replica.ingest(JSON.parse(JSON.stringify(future.msg)));
  await new Promise((r) => setTimeout(r, 5));
  await replica.publish(bob, 'post', { text: 'genuinely newer' });

  const v = buildViews(replica, bob.id);
  assert.deepEqual(v.posts.map((e) => e.msg.body.text), ['genuinely newer', 'from the future']);
  const entry = replica.get(future.id);
  assert.equal(sortTime(entry), entry.receivedAt);
});

test('shortId', () => {
  assert.equal(shortId('abcdefghijklmnop'), 'abcdefgh');
});

// ------------------------------------------------------------ threads (DESIGN.md §4.3)

const ref = (entry, who) => ({ id: entry.id, author: who.author });
const reply = (parent, root = parent) => ({ parent, root });

test('replies are grouped by the message they answer, and counted apart from posts', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  // Timestamps are spaced and in the past: sortTime clamps a message to when it
  // was received, so two replies published in the same millisecond would tie.
  const now = Date.now();
  const post = await pub(alice, 'post', { text: 'what do you think?' }, { ts: now - 4000 });
  const first = await pub(bob, 'post', { text: 'good', reply: reply(ref(post, alice)) }, { ts: now - 3000 });
  const second = await pub(carol, 'post', { text: 'bad', reply: reply(ref(post, alice)) }, { ts: now - 2000 });
  const nested = await pub(alice, 'post', { text: 'why?', reply: { parent: ref(second, carol), root: ref(post, alice) } }, { ts: now - 1000 });

  const v = buildViews(store, alice.id);
  assert.deepEqual(
    v.repliesTo(post.id).map((e) => e.msg.body.text),
    ['good', 'bad'],
    'oldest first',
  );
  assert.equal(v.replyCountOf(post.id), 2, 'direct replies');
  assert.equal(v.threadCountOf(post.id), 3, 'the whole thread, nested replies included');
  assert.equal(v.threadRootOf(nested), post.id);
  assert.deepEqual(
    v.ancestorsOf(nested).map((e) => e.msg.body.text),
    ['what do you think?', 'bad'],
    'oldest first',
  );
  assert.deepEqual(v.ancestorsOf(post), []);

  assert.deepEqual(v.postsBy(alice.id).map((e) => e.msg.body.text), ['what do you think?'], 'posts are top-level only');
  assert.deepEqual(v.repliesBy(alice.id).map((e) => e.msg.body.text), ['why?']);
  assert.equal(v.postCountOf(alice.id), 1);
  assert.equal(v.replyCountBy(alice.id), 1);
  assert.equal(v.posts.length, 4, 'every post, replies included');
  assert.equal(v.entryOf(first.id).msg.body.text, 'good');
  assert.equal(v.entryOf('nothing'), null);
});

test('the refs a new reply carries name the parent and the thread root', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const post = await pub(alice, 'post', { text: 'what do you think?' });
  const answer = await pub(bob, 'post', { text: 'good', reply: reply(ref(post, alice)) });
  const v = buildViews(store, carol.id);

  // Replying to a top-level post: it is both the parent and the root.
  const toPost = v.replyRefsTo(v.entryOf(post.id));
  assert.deepEqual(toPost, { parent: ref(post, alice), root: ref(post, alice) });

  // Replying to a reply: the parent is the reply, the root the post it hangs under.
  const toReply = v.replyRefsTo(v.entryOf(answer.id));
  assert.deepEqual(toReply, { parent: ref(answer, bob), root: ref(post, alice) });

  // A root we don't hold: the claim the parent passes on is carried along.
  const absent = { id: 'M'.repeat(43), author: alice.author };
  const orphan = await pub(carol, 'post', { text: 'answering what we lack', reply: { parent: absent, root: absent } });
  const after = buildViews(store, carol.id);
  assert.deepEqual(after.replyRefsTo(after.entryOf(orphan.id)), { parent: ref(orphan, carol), root: absent });
});

test('a reply whose parent is missing keeps the root it claims', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const root = await pub(alice, 'post', { text: 'root' });
  const absent = { id: 'M'.repeat(43), author: bob.author };
  const orphan = await pub(carol, 'post', { text: 'answering something we lack', reply: { parent: absent, root: ref(root, alice) } });

  const v = buildViews(store, alice.id);
  assert.equal(v.threadRootOf(orphan), root.id);
  assert.deepEqual(v.ancestorsOf(orphan), []);
  assert.equal(v.threadCountOf(root.id), 1, 'it counts in the thread it claims');
  assert.equal(v.replyCountOf(root.id), 0, 'but it answers the message we lack, not the root');
});

test('a reply that claims a false root is moved to the thread its parent belongs to', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const popular = await pub(alice, 'post', { text: 'popular' });
  const quiet = await pub(bob, 'post', { text: 'quiet' });
  // carol answers bob but points the thread at alice's post.
  const sneaky = await pub(carol, 'post', { text: 'buy my coin', reply: { parent: ref(quiet, bob), root: ref(popular, alice) } });

  const v = buildViews(store, alice.id);
  assert.equal(v.threadRootOf(sneaky), quiet.id, 'the parent decides');
  assert.equal(v.threadCountOf(popular.id), 0);
  assert.equal(v.threadCountOf(quiet.id), 1);
});

test('rewisps: the latest value wins per person, across their devices', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const { identity: phone, link } = await createDevice(alice);
  const now = Date.now();
  await pub(alice, 'device', link, { ts: now - 9000 });
  const post = await pub(carol, 'post', { text: 'pass it on' }, { ts: now - 8000 });
  const target = ref(post, carol);

  await pub(alice, 'rewisp', { target, value: true }, { ts: now - 7000 });
  await pub(phone, 'rewisp', { target, value: false }, { ts: now - 6000 }); // undone on the other device
  await pub(bob, 'rewisp', { target, value: true }, { ts: now - 5000 });
  await pub(bob, 'rewisp', { target: { id: 'X'.repeat(43), author: carol.author }, value: true }, { ts: now - 4000 });

  const v = buildViews(store, carol.id);
  assert.deepEqual([...v.rewispsOf(post.id)], [bob.id], 'one entry per person, latest wins across logs');
  assert.equal(v.rewispsOf('nothing').size, 0);
  assert.deepEqual(v.rewispsBy(alice.id), [], 'an undone rewisp is not one');
  assert.deepEqual(
    v.rewispsBy(bob.id).map((r) => r.target.id),
    ['X'.repeat(43), post.id],
    'newest first, a missing target included',
  );
});

test('the home feed folds rewisps into one item per post', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  await pub(alice, 'follow', { target: bob.id, following: true });
  await pub(alice, 'follow', { target: carol.id, following: true });
  const stranger = await createIdentity();
  const old = await pub(stranger, 'post', { text: 'from a stranger' }, { ts: now - 10_000 });
  const own = await pub(bob, 'post', { text: 'by bob' }, { ts: now - 9000 });
  await pub(bob, 'rewisp', { target: ref(old, stranger), value: true }, { ts: now - 2000 });
  await pub(carol, 'rewisp', { target: ref(old, stranger), value: true }, { ts: now - 1000 });
  await pub(carol, 'rewisp', { target: ref(own, bob), value: true }, { ts: now - 500 });

  const items = buildViews(store, alice.id).homeFeed();
  assert.deepEqual(
    items.map((item) => [item.post.msg.body.text, item.rewispedBy.length]),
    [
      ['by bob', 1], // already in the feed from bob: it gains the rewisp line, not a second card
      ['from a stranger', 2],
    ],
    'newest event first, one item per post',
  );
  assert.deepEqual(items[1].rewispedBy, [carol.id, bob.id], 'newest rewisp first');
});

test('the home feed shows a placeholder for a rewisped post that has not arrived', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  const absent = { id: 'M'.repeat(43), author: carol.author };
  await pub(bob, 'rewisp', { target: absent, value: true });

  const [item] = buildViews(store, alice.id).homeFeed();
  assert.equal(item.post, null);
  assert.deepEqual(item.target, absent, 'which log to look in');
  assert.deepEqual(item.rewispedBy, [bob.id]);
});

test('a rewisp of anything but a post is ignored once that message is held', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  await pub(alice, 'follow', { target: bob.id, following: true });
  const follow = await pub(carol, 'follow', { target: alice.id, following: true });
  await pub(bob, 'rewisp', { target: ref(follow, carol), value: true });
  assert.deepEqual(buildViews(store, alice.id).homeFeed(), []);
});

test('the home feed keeps replies in a conversation it can follow', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const stranger = await createIdentity();
  await pub(alice, 'follow', { target: bob.id, following: true });
  const mine = await pub(alice, 'post', { text: 'mine' });
  const theirs = await pub(stranger, 'post', { text: 'theirs' });
  await pub(bob, 'post', { text: 'to me', reply: reply(ref(mine, alice)) });
  await pub(bob, 'post', { text: 'to a stranger', reply: reply(ref(theirs, stranger)) });
  await pub(carol, 'post', { text: 'from someone I do not follow', reply: reply(ref(mine, alice)) });

  const texts = buildViews(store, alice.id)
    .homeFeed()
    .map((item) => item.post.msg.body.text);
  assert.deepEqual(new Set(texts), new Set(['mine', 'to me']));
});

test("a person's page lists their posts and rewisps, not their replies", async () => {
  const { alice, bob, store, pub } = await setup();
  const now = Date.now();
  const theirs = await pub(bob, 'post', { text: 'by bob' }, { ts: now - 3000 });
  await pub(alice, 'post', { text: 'mine' }, { ts: now - 2000 });
  await pub(alice, 'post', { text: 'my reply', reply: reply(ref(theirs, bob)) }, { ts: now - 1500 });
  await pub(alice, 'rewisp', { target: ref(theirs, bob), value: true }, { ts: now - 1000 });

  const v = buildViews(store, alice.id);
  assert.deepEqual(
    v.personFeed(alice.id).map((item) => [item.post.msg.body.text, item.rewispedBy]),
    [
      ['by bob', [alice.id]],
      ['mine', []],
    ],
  );
  assert.deepEqual(v.repliesBy(alice.id).map((e) => e.msg.body.text), ['my reply']);
});

// ------------------------------------------------- notices (NOTIFICATIONS.md §4.1)

/** What a notice event says, in a form a test can read at a glance. */
const noticed = (v) => v.noticeEvents().map((e) => [e.kind, e.person, e.about?.msg.body.text ?? null]);

test('every kind of notice is picked out of the logs, and only the ones about me', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  const mine = await pub(alice, 'post', { text: 'mine' }, { ts: now - 9000 });
  const theirs = await pub(carol, 'post', { text: 'theirs' }, { ts: now - 8000 });

  await pub(bob, 'like', { target: mine.id, value: true }, { ts: now - 7000 });
  await pub(bob, 'rewisp', { target: ref(mine, alice), value: true }, { ts: now - 6000 });
  await pub(bob, 'post', { text: 'answering you', reply: reply(ref(mine, alice)) }, { ts: now - 5000 });
  await pub(bob, 'follow', { target: alice.id, following: true }, { ts: now - 4000 });
  // None of these are about me: someone else's post, someone else's follower.
  await pub(bob, 'like', { target: theirs.id, value: true }, { ts: now - 3000 });
  await pub(bob, 'follow', { target: carol.id, following: true }, { ts: now - 2000 });
  await pub(bob, 'post', { text: 'answering them', reply: reply(ref(theirs, carol)) }, { ts: now - 1000 });

  assert.deepEqual(noticed(buildViews(store, alice.id)), [
    ['follow', bob.id, null],
    ['reply', bob.id, 'mine'],
    ['rewisp', bob.id, 'mine'],
    ['like', bob.id, 'mine'],
  ]);
});

test('naming me in a post is a notice, and naming someone else is not', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  // The text says one thing and the span names a key: the name is read from
  // the id's own profile, so what the text claims decides nothing (§3.3).
  const naming = (who, text, at, len) => ({ text, mentions: [{ at, len, id: who.id }] });
  await pub(bob, 'post', naming(alice, 'morning @Alice — the list is in trackers.json', 8, 6), { ts: now - 3000 });
  await pub(bob, 'post', naming(carol, 'and @Carol too', 4, 6), { ts: now - 2000 });
  // Two of my logs named in one post is one notice, not one each: a mention
  // of a device log is a mention of the person (§4.1).
  const { identity: phone, link } = await createDevice(alice);
  await pub(alice, 'device', link, { ts: now - 1500 });
  await pub(
    bob,
    'post',
    { text: '@Alice and @Alice', mentions: [{ at: 0, len: 6, id: alice.id }, { at: 11, len: 6, id: phone.author }] },
    { ts: now - 1000 },
  );

  assert.deepEqual(noticed(buildViews(store, alice.id)), [
    ['mention', bob.id, null],
    ['mention', bob.id, null],
  ]);
  // A mention concerns no message of mine, so there is nothing to look up: the
  // post that names me is the event itself.
  const events = buildViews(store, alice.id).noticeEvents();
  assert.deepEqual(events.map((e) => [e.about, e.target]), [
    [null, null],
    [null, null],
  ]);
  assert.deepEqual(
    events.map((e) => e.entry.msg.body.text),
    ['@Alice and @Alice', 'morning @Alice — the list is in trackers.json'],
  );
});

test('naming yourself, or being named by someone hidden, is no notice', async () => {
  const { alice, bob, store, pub } = await setup();
  const mentions = [{ at: 0, len: 6, id: alice.id }];
  await pub(alice, 'post', { text: '@Alice talking about herself', mentions });
  await pub(bob, 'post', { text: '@Alice are you there', mentions });
  assert.deepEqual(noticed(buildViews(store, alice.id, { hidden: (person) => person === bob.id })), []);
  assert.deepEqual(noticed(buildViews(store, alice.id)), [['mention', bob.id, null]], 'and one without the mute');
});

test('your own actions are never a notice, whichever device of yours did them', async () => {
  const { alice, store, pub } = await setup();
  const { identity: phone, link } = await createDevice(alice);
  await pub(alice, 'device', link);
  const mine = await pub(alice, 'post', { text: 'mine' });

  await pub(alice, 'like', { target: mine.id, value: true });
  await pub(phone, 'like', { target: mine.id, value: true });
  await pub(phone, 'rewisp', { target: ref(mine, alice), value: true });
  await pub(phone, 'post', { text: 'a note to myself', reply: reply(ref(mine, alice)) });
  assert.deepEqual(noticed(buildViews(store, alice.id)), []);
});

test('a like or reply reaching one of my device logs is about me', async () => {
  const { alice, bob, store, pub } = await setup();
  const { identity: phone, link } = await createDevice(alice);
  const now = Date.now();
  await pub(alice, 'device', link, { ts: now - 5000 });
  // Posted from the phone: the post lives in the device's log, not alice's.
  const fromPhone = await pub(phone, 'post', { text: 'from the phone' }, { ts: now - 4000 });
  await pub(bob, 'like', { target: fromPhone.id, value: true }, { ts: now - 3000 });
  await pub(bob, 'post', { text: 'nice phone', reply: reply(ref(fromPhone, phone)) }, { ts: now - 2000 });
  await pub(bob, 'follow', { target: phone.id, following: true }, { ts: now - 1000 });

  assert.deepEqual(noticed(buildViews(store, alice.id)), [
    ['follow', bob.id, null],
    ['reply', bob.id, 'from the phone'],
    ['like', bob.id, 'from the phone'],
  ]);
});

test('a hidden person’s likes, replies and follows are no notice at all', async () => {
  const { alice, bob, store, pub } = await setup();
  const mine = await pub(alice, 'post', { text: 'mine' });
  await pub(bob, 'like', { target: mine.id, value: true });
  await pub(bob, 'post', { text: 'hello', reply: reply(ref(mine, alice)) });
  await pub(bob, 'follow', { target: alice.id, following: true });

  const hidden = buildViews(store, alice.id, { hidden: (person) => person === bob.id });
  assert.deepEqual(noticed(hidden), []);
  assert.equal(noticed(buildViews(store, alice.id)).length, 3, 'and three without the mute');
});

test('a like, repost or follow that was taken back leaves no notice behind', async () => {
  const { alice, bob, store, pub } = await setup();
  const now = Date.now();
  const mine = await pub(alice, 'post', { text: 'mine' }, { ts: now - 6000 });
  await pub(bob, 'like', { target: mine.id, value: true }, { ts: now - 5000 });
  await pub(bob, 'like', { target: mine.id, value: false }, { ts: now - 4000 });
  await pub(bob, 'rewisp', { target: ref(mine, alice), value: true }, { ts: now - 3000 });
  await pub(bob, 'rewisp', { target: ref(mine, alice), value: false }, { ts: now - 2000 });
  await pub(bob, 'follow', { target: alice.id, following: true }, { ts: now - 1500 });
  await pub(bob, 'follow', { target: alice.id, following: false }, { ts: now - 1000 });
  assert.deepEqual(noticed(buildViews(store, alice.id)), []);

  // A reply cannot be taken back: a log is append-only.
  await pub(bob, 'post', { text: 'said and said', reply: reply(ref(mine, alice)) });
  assert.deepEqual(noticed(buildViews(store, alice.id)), [['reply', bob.id, 'mine']]);
});

test('a like of a post this device does not hold is no notice, and becomes one when it arrives', async () => {
  const { alice, bob, store, pub } = await setup();
  // Alice's own post, published into another store: the like arrives first.
  const other = new Store(new MemoryBackend());
  await other.open();
  const mine = await other.publish(alice, 'post', { text: 'written elsewhere' });
  await pub(bob, 'like', { target: mine.id, value: true });
  assert.deepEqual(noticed(buildViews(store, alice.id)), [], 'nothing to say it is about');

  await store.ingest(JSON.parse(JSON.stringify(mine.msg)));
  assert.deepEqual(noticed(buildViews(store, alice.id)), [['like', bob.id, 'written elsewhere']]);
});

test('a reply or repost of a post of mine that has not arrived is still a notice', async () => {
  const { alice, bob, store, pub } = await setup();
  // Unlike a like, each of these names the log the message lives in, so it is
  // about me by its own account; the row stands in for the post (§4.3).
  const now = Date.now();
  const absent = { id: 'M'.repeat(43), author: alice.author };
  await pub(bob, 'post', { text: 'answering something you wrote', reply: reply(absent) }, { ts: now - 2000 });
  await pub(bob, 'rewisp', { target: absent, value: true }, { ts: now - 1000 });

  const events = buildViews(store, alice.id).noticeEvents();
  assert.deepEqual(events.map((e) => [e.kind, e.about, e.target.id]), [
    ['rewisp', null, absent.id],
    ['reply', null, absent.id],
  ]);
});

test('a like or reply pointing at someone else’s message, or at no post at all, is dropped', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const theirs = await pub(carol, 'post', { text: 'theirs' });
  const follow = await pub(alice, 'follow', { target: carol.id, following: true });
  // A reply that claims the parent is in alice's log while it is in carol's.
  await pub(bob, 'post', { text: 'lying', reply: reply({ id: theirs.id, author: alice.author }) });
  // And one answering a message of mine that is not a post.
  await pub(bob, 'post', { text: 'answering a follow', reply: reply(ref(follow, alice)) });
  await pub(bob, 'like', { target: follow.id, value: true });
  assert.deepEqual(noticed(buildViews(store, alice.id)), []);
});

test('a quoted post is resolved when it is held', async () => {
  const { alice, bob, store, pub } = await setup();
  const post = await pub(bob, 'post', { text: 'quotable' });
  const quoting = await pub(alice, 'post', { text: 'look at this', quote: ref(post, bob) });
  const absent = await pub(alice, 'post', { text: 'look at that', quote: { id: 'M'.repeat(43), author: bob.author } });

  const v = buildViews(store, alice.id);
  assert.equal(v.quotedBy(quoting).id, post.id);
  assert.equal(v.quotedBy(absent), null);
  assert.equal(v.quotedBy(post), null);
});
