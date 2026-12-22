// The notifications screen's rows (docs/NOTIFICATIONS.md §4), over the events
// views picks out of the logs (test/views.test.js covers those).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity } from '../src/core/identity.js';
import { buildViews, MAX_NOTICE_EVENTS } from '../src/core/views.js';
import { buildNotices, MAX_NOTICES, badgeCount, markNoticesSeen } from '../src/core/notices.js';

async function setup() {
  const [alice, bob, carol] = await Promise.all([createIdentity(), createIdentity(), createIdentity()]);
  const store = new Store(new MemoryBackend());
  await store.open();
  const pub = (who, type, body, options) => store.publish(who, type, body, options);
  return { alice, bob, carol, store, pub };
}

const ref = (entry, who) => ({ id: entry.id, author: who.author });
const reply = (parent, root = parent) => ({ parent, root });

/** Alice's notices, with whatever `hidden` and options a test wants. */
const noticesOf = (store, alice, options = {}, viewOptions = {}) =>
  buildNotices(buildViews(store, alice.id, viewOptions), options);

/** One row, in a form a test can read: kind, who, what of mine, how many events. */
const row = (n) => [n.kind, n.who.length, n.about?.msg.body.text ?? null, n.entries.length, n.section];

test('one row per thing of mine, however many people did it', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  const mine = await pub(alice, 'post', { text: 'mine' }, { ts: now - 9000 });
  await pub(alice, 'follow', { target: bob.id, following: true }, { ts: now - 8000 });
  await pub(alice, 'follow', { target: carol.id, following: true }, { ts: now - 7000 });
  await pub(bob, 'like', { target: mine.id, value: true }, { ts: now - 6000 });
  await pub(carol, 'like', { target: mine.id, value: true }, { ts: now - 5000 });
  await pub(carol, 'rewisp', { target: ref(mine, alice), value: true }, { ts: now - 4000 });

  const { notices } = noticesOf(store, alice);
  assert.deepEqual(notices.map(row), [
    ['rewisp', 1, 'mine', 1, 'follows'],
    ['like', 2, 'mine', 2, 'follows'],
  ]);
  assert.deepEqual(notices[1].who, [carol.id, bob.id], 'the people newest first');
  assert.ok(notices[1].collapsed, 'likes read as "and 1 other", not as two rows');
});

test('a later like brings its row back to the top', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  const first = await pub(alice, 'post', { text: 'first' }, { ts: now - 9000 });
  const second = await pub(alice, 'post', { text: 'second' }, { ts: now - 8000 });
  await pub(bob, 'like', { target: first.id, value: true }, { ts: now - 7000 });
  await pub(bob, 'like', { target: second.id, value: true }, { ts: now - 6000 });
  assert.deepEqual(
    noticesOf(store, alice).notices.map((n) => n.about.msg.body.text),
    ['second', 'first'],
  );

  await pub(carol, 'like', { target: first.id, value: true }, { ts: now - 1000 });
  assert.deepEqual(
    noticesOf(store, alice).notices.map((n) => n.about.msg.body.text),
    ['first', 'second'],
    'the row sorts by its newest event',
  );
});

test('replies are not collapsed across people, but group under the post they answer', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  const mine = await pub(alice, 'post', { text: 'mine' }, { ts: now - 9000 });
  const other = await pub(alice, 'post', { text: 'other' }, { ts: now - 8000 });
  await pub(bob, 'post', { text: 'one', reply: reply(ref(mine, alice)) }, { ts: now - 7000 });
  await pub(carol, 'post', { text: 'two', reply: reply(ref(mine, alice)) }, { ts: now - 6000 });
  await pub(bob, 'post', { text: 'elsewhere', reply: reply(ref(other, alice)) }, { ts: now - 5000 });

  const { notices } = noticesOf(store, alice);
  assert.deepEqual(notices.map(row), [
    ['reply', 1, 'other', 1, 'everyone'],
    ['reply', 2, 'mine', 2, 'everyone'],
  ]);
  assert.ok(!notices[0].collapsed, 'each reply is something to read');
  assert.deepEqual(
    notices[1].entries.map((e) => e.msg.body.text),
    ['two', 'one'],
    'newest first, under the one post of mine',
  );
});

test('mentions are one row holding each post that named me', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  const naming = (text, at = 0, len = 6) => ({ text, mentions: [{ at, len, id: alice.id }] });
  await pub(alice, 'follow', { target: bob.id, following: true }, { ts: now - 9000 });
  await pub(alice, 'follow', { target: carol.id, following: true }, { ts: now - 8000 });
  await pub(bob, 'post', naming('@Alice have you seen this'), { ts: now - 7000 });
  await pub(carol, 'post', naming('@Alice me too'), { ts: now - 6000 });

  const { notices } = noticesOf(store, alice);
  assert.deepEqual(notices.map(row), [['mention', 2, null, 2, 'follows']]);
  assert.ok(!notices[0].collapsed, 'each post that names me is something to read');
  assert.equal(notices[0].about, null, 'a mention concerns no message of mine');
  assert.equal(notices[0].target, null, 'and so has nothing to look up');
  assert.deepEqual(
    notices[0].entries.map((e) => e.msg.body.text),
    ['@Alice me too', '@Alice have you seen this'],
    'the posts themselves, newest first',
  );

  // A stranger naming me is the same row in the other section, never in the
  // one the badge counts: a mention is the classic way to put text in front of
  // somebody who did not ask for it (§4.5).
  const dave = await createIdentity();
  await pub(dave, 'post', naming('@Alice buy my coins'), { ts: now - 1000 });
  const split = noticesOf(store, alice, { seenAt: now - 9500 });
  assert.deepEqual(split.everyone.map((n) => n.who), [[dave.id]]);
  assert.equal(split.unseenFollows, 1);
  assert.equal(badgeCount(split), 1, 'the stranger is not in the number on the bell');
});

test('a follow has no post attached, and all of them are one row', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  await pub(bob, 'follow', { target: alice.id, following: true }, { ts: now - 2000 });
  await pub(carol, 'follow', { target: alice.id, following: true }, { ts: now - 1000 });

  const { notices } = noticesOf(store, alice);
  assert.deepEqual(notices.map(row), [['follow', 2, null, 2, 'everyone']]);
  assert.equal(notices[0].about, null);
  assert.equal(notices[0].target, null, 'nothing of mine to look up');
});

test('a notice whose post has not arrived keeps the ref to look it up by', async () => {
  const { alice, bob, store, pub } = await setup();
  const absent = { id: 'M'.repeat(43), author: alice.author };
  await pub(bob, 'post', { text: 'answering you', reply: reply(absent) });

  const [notice] = noticesOf(store, alice).notices;
  assert.equal(notice.about, null, 'rendered as a missing post');
  assert.deepEqual(notice.target, absent);
});

test('the two sections: the people you follow, and everyone else', async () => {
  const { alice, bob, carol, store, pub } = await setup();
  const now = Date.now();
  const mine = await pub(alice, 'post', { text: 'mine' }, { ts: now - 5000 });
  await pub(alice, 'follow', { target: bob.id, following: true }, { ts: now - 4000 });
  await pub(bob, 'like', { target: mine.id, value: true }, { ts: now - 3000 });
  await pub(carol, 'like', { target: mine.id, value: true }, { ts: now - 2000 });

  const { follows, everyone, notices } = noticesOf(store, alice);
  assert.deepEqual(follows.map((n) => n.who), [[bob.id]]);
  assert.deepEqual(everyone.map((n) => n.who), [[carol.id]], 'a stranger never joins the row that counts');
  assert.equal(notices.length, 2);

  // An accepted conversation counts as someone you follow, and the two likes
  // are then one row, because the split is what kept them apart.
  const accepted = noticesOf(store, alice, { accepted: (person) => person === carol.id });
  assert.deepEqual(accepted.follows.map((n) => n.who), [[carol.id, bob.id]]);
  assert.equal(accepted.everyone.length, 0);
  // …unless the people you follow have blocked them (§4.5).
  const demoted = noticesOf(store, alice, { accepted: () => true, demoted: (person) => person === carol.id });
  assert.deepEqual(demoted.everyone.map((n) => n.who), [[carol.id]]);
});

test('unseen is measured on what this device received, never on what a sender claims', async () => {
  const { alice, bob, store, pub } = await setup();
  const mine = await pub(alice, 'post', { text: 'mine' });
  const before = Date.now() - 1;
  // A sender who backdates by a year: the row still counts as new to me.
  const backdated = await pub(bob, 'like', { target: mine.id, value: true }, { ts: Date.now() - 365 * 86_400_000 });

  const fresh = noticesOf(store, alice, { seenAt: before });
  assert.equal(fresh.notices[0].unseen, true, 'a backdated ts cannot hide a notice');
  assert.equal(fresh.unseenFollows + fresh.unseenEveryone, 1);

  // Seen since: the same row, no longer new.
  const later = noticesOf(store, alice, { seenAt: Date.now() + 1000 });
  assert.equal(later.notices[0].unseen, false);
  assert.equal(later.unseenEveryone, 0);

  // And a message that genuinely arrived days late is new when it arrives,
  // whatever its own timestamp says: receivedAt is this device's clock.
  assert.ok(store.get(backdated.id).receivedAt > before);
});

test('only the people you follow are counted in the badge, unless this device asks otherwise', async () => {
  const counts = { unseenFollows: 2, unseenEveryone: 5 };
  assert.equal(badgeCount(counts), 2);
  assert.equal(badgeCount(counts, { noticesEveryone: true }), 7);
  assert.equal(badgeCount(counts, { noticesInApp: false, noticesEveryone: true }), 0);
  assert.equal(badgeCount({}), 0);
});

test('the seen mark is written into the settings and leaves the rest of them alone', async () => {
  const backend = new MemoryBackend();
  await backend.setMeta('settings', { internet: false, rooms: true });
  const at = await markNoticesSeen(backend, 1234);
  assert.equal(at, 1234);
  assert.deepEqual(await backend.getMeta('settings'), { internet: false, rooms: true, noticesSeenAt: 1234 });
  // No settings yet: the mark is the whole of them.
  const empty = new MemoryBackend();
  await markNoticesSeen(empty, 7);
  assert.deepEqual(await empty.getMeta('settings'), { noticesSeenAt: 7 });
});

test('events and rows are both bounded, newest first', async () => {
  const { alice, bob, store, pub } = await setup();
  const now = Date.now();
  const posts = [];
  for (let i = 0; i < MAX_NOTICE_EVENTS + 1; i++) {
    posts.push(await pub(alice, 'post', { text: `post ${i}` }, { ts: now - 900_000 + i }));
  }
  for (const [i, post] of posts.entries()) {
    await pub(bob, 'like', { target: post.id, value: true }, { ts: now - 500_000 + i });
  }

  const views = buildViews(store, alice.id);
  assert.equal(views.noticeEvents().length, MAX_NOTICE_EVENTS, 'at most 500 events considered');
  const { notices } = buildNotices(views);
  assert.equal(notices.length, MAX_NOTICES, 'at most 200 rows kept');
  // The newest event of all is the last like published, of the last post.
  assert.equal(notices[0].about.msg.body.text, `post ${posts.length - 1}`);
});
