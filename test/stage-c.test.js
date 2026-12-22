// Messaging stage C: group chat (docs/MESSAGING.md §4.5, §6.2, §6.3).
//
// A group is sender keys per epoch, distributed over the pairwise sessions of
// stage B, with every frame still a message in its sender's own signed log. So
// what has to be tested is mostly what cannot happen: a member cannot write as
// another member, a removed member cannot read the next epoch, two concurrent
// changes cannot leave two groups, and nothing a stranger replicates opens.
//
// The ratchet itself is in test/ratchet.test.js and the pairwise service in
// test/stage-b.test.js; this file is the group machinery above them.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { BlobStore } from '../src/core/blobs.js';
import { createIdentity } from '../src/core/identity.js';
import { isMentionList, isValidBody } from '../src/core/feed.js';
import { buildViews } from '../src/core/views.js';
import { Chats } from '../src/core/chats.js';
import { Sessions } from '../src/core/sessions.js';
import { Groups } from '../src/core/groups.js';
import { groupSummary, clockFor, clockToWire, clockFromWire } from '../src/core/causal.js';
import { MAX_PAYLOAD_BYTES, controlPayloadOf, plaintextOf } from '../src/core/chat.js';
import {
  EPOCH_MAX_AGE_MS,
  authorize,
  canonicalEpoch,
  deviceIndex,
  firstEpoch,
  isEpoch,
  merge,
  nextEpoch,
  sameMembership,
} from '../src/core/epochs.js';
import { createBackup, openBackup, restoreBackup } from '../src/core/backup.js';
import { createDeviceService } from '../src/net/pairing.js';
import { resolveMentions } from '../src/ui/lib/mentions.js';
import { createDevice } from './helpers.js';

// ------------------------------------------------------------------ fixtures

/** A person with everything a group needs: sessions, groups, conversations. */
async function createPerson(name = 'Someone', { identity = null, backend = new MemoryBackend(), seed = [] } = {}) {
  const me = identity ?? (await createIdentity());
  const store = new Store(backend);
  await store.open();
  const blobs = await new BlobStore(backend).open();
  if (seed.length) await store.ingestMany(seed);
  if (name) await store.publish(me, 'profile', { name, enc: me.encryptionPublicKey });
  const sessions = await new Sessions({ backend, store, identity: me }).open();
  const groups = await new Groups({ backend, store, identity: me, sessions }).open();
  const chats = await new Chats({ backend, store, blobs, identity: me, sessions, groups }).open();
  return { identity: me, backend, store, blobs, sessions, groups, chats };
}

/**
 * Copy every message of `from`'s logs into `to`'s store, as gossip would.
 * `only` restricts it to certain logs: replication carries whatever a peer
 * holds, so without it one person who knows everybody connects everybody.
 */
const deliver = (from, to, only = null) =>
  to.store.ingestMany(
    from.store
      .authors()
      .filter((author) => !only || only.includes(author))
      .flatMap((author) => from.store.entries(author).map((entry) => entry.msg)),
  );

/**
 * What anyone could see change: every log's length, every conversation's
 * length, and the epoch each group is in. Two of these the same, a pass apart,
 * is what "nothing is happening" looks like from outside.
 */
const fingerprint = (people) =>
  people
    .map((person) =>
      [
        person.store
          .authors()
          .map((author) => `${author}:${person.store.latest(author)?.seq ?? 0}`)
          .sort()
          .join(','),
        person.chats
          .snapshot()
          .conversations.map((row) => `${row.key}:${row.messages.length}`)
          .sort()
          .join(','),
        person.groups
          .list()
          .map((group) => `${group.id}:${group.epoch}`)
          .sort()
          .join(','),
      ].join('|'),
    )
    .join('||');

/**
 * Wait until everyone has read what arrived. `chats.idle()` is the whole of it:
 * sleeping for a pass and hoping is what makes a replication test flaky, since
 * a store that has just ingested a frame and one that will never open it look
 * the same from outside.
 */
const quiet = (people) => Promise.all(people.map((person) => person.chats.idle()));

/** Everyone learns everything anyone has: one round of replication among all. */
async function gossip(...people) {
  for (const from of people) for (const to of people) if (from !== to) await deliver(from, to);
  await quiet(people);
}

/**
 * Replicate until nothing new arrives. A membership change takes a round trip
 * per member — the proposer's frame out, each member's own chain for the new
 * epoch back — so this is rounds until a whole one changes nothing anywhere,
 * not a fixed number of them.
 */
async function converge(...people) {
  for (let round = 0; round < 12; round++) {
    const before = fingerprint(people);
    await gossip(...people);
    if (fingerprint(people) === before) return;
  }
  throw new Error('did not converge');
}

async function settle(predicate, label = 'condition') {
  for (let i = 0; i < 500; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error(`timed out waiting for ${label}`);
}

const close = (...people) => people.forEach((person) => person.chats.stop());

const said = (person, id) =>
  person.chats
    .conversation(id)
    .messages.map((m) => m.text)
    .join(',');

/** Three people who already hold each other's logs, so each can start a session. */
async function three() {
  const a = await createPerson('Alice');
  const b = await createPerson('Bob');
  const c = await createPerson('Carol');
  await gossip(a, b, c);
  return [a, b, c];
}

// =================================================================== epochs
//
// Pure membership state: the part that has to be identical on every device,
// because every member checks every change against the epoch it already holds.

test('an epoch is canonical, so two members derive byte-identical state', () => {
  const members = [
    { root: 'B'.repeat(43), devices: ['Z'.repeat(43), 'Y'.repeat(43)] },
    { root: 'A'.repeat(43), devices: ['X'.repeat(43)] },
  ];
  const one = firstEpoch({ name: 'Trip', members, creator: 'A'.repeat(43) });
  const other = firstEpoch({ name: 'Trip', members: [...members].reverse(), creator: 'A'.repeat(43), now: one.at });
  assert.ok(isEpoch(one));
  assert.equal(JSON.stringify(one), JSON.stringify(other));
  assert.deepEqual(
    one.members.map((m) => m.root),
    [members[1].root, members[0].root],
    'members sorted by id',
  );
  assert.deepEqual(one.members[1].devices, ['Y'.repeat(43), 'Z'.repeat(43)], 'and devices within a member');
  // The device order is what a vector clock's indices mean (§6.3).
  assert.deepEqual(
    deviceIndex(one).map((d) => d.device),
    ['X'.repeat(43), 'Y'.repeat(43), 'Z'.repeat(43)],
  );
});

test('an epoch is refused for every way it could be malformed', () => {
  const root = 'A'.repeat(43);
  const ok = firstEpoch({ name: 'Group', members: [{ root, devices: ['X'.repeat(43)] }], creator: root });
  assert.ok(isEpoch(ok));
  const broken = [
    { ...ok, n: 0 },
    { ...ok, n: 1.5 },
    { ...ok, name: 'x'.repeat(65) },
    { ...ok, members: [] },
    { ...ok, members: [{ root, devices: [] }] },
    { ...ok, members: [{ root, devices: ['short'] }] },
    { ...ok, members: [{ root, devices: ['X'.repeat(43)], extra: 1 }] },
    { ...ok, members: [{ root, devices: ['X'.repeat(43)] }, { root, devices: ['Y'.repeat(43)] }] },
    { ...ok, admins: [] },
    { ...ok, admins: ['B'.repeat(43)] }, // an admin who is not a member
    { ...ok, at: -1 },
    { ...ok, who: 'extra field' },
  ];
  for (const epoch of broken) assert.equal(isEpoch(epoch), false, JSON.stringify(epoch).slice(0, 60));
});

test('only an admin may remove, any member may add, anyone may leave', () => {
  const [alice, bob, carol] = ['A', 'B', 'C'].map((c) => c.repeat(43));
  const member = (root) => ({ root, devices: [root] });
  const base = firstEpoch({ name: 'Group', members: [member(alice), member(bob)], creator: alice });

  // Bob is a member, not an admin.
  assert.equal(authorize(base, nextEpoch(base, { add: [member(carol)] }), bob), null, 'any member may add');
  assert.match(authorize(base, nextEpoch(base, { remove: [alice] }), bob), /admin/);
  assert.equal(authorize(base, nextEpoch(base, { remove: [bob] }), bob), null, 'leaving is always allowed');
  assert.match(authorize(base, nextEpoch(base, { promote: [bob] }), bob), /promote/);
  assert.equal(authorize(base, nextEpoch(base, { promote: [bob] }), alice), null, 'an admin may promote');
  assert.equal(authorize(base, nextEpoch(base, { remove: [bob] }), alice), null);
  // Nobody may propose a change for a group they are not in, and nobody may
  // strip an admin of what they have without removing them.
  assert.match(authorize(base, nextEpoch(base, { add: [member(carol)] }), carol), /outside the group/);
  assert.match(authorize(base, { ...nextEpoch(base, {}), admins: [bob] }, bob), /demote/);
  assert.match(authorize(base, base, alice), /not newer/, 'an epoch must be newer than the one it replaces');
});

test('two changes at one epoch number merge: adds union, removals win', () => {
  const [alice, bob, carol, dave] = ['A', 'B', 'C', 'D'].map((c) => c.repeat(43));
  const member = (root) => ({ root, devices: [root] });
  const base = firstEpoch({ name: 'Group', members: [member(alice), member(bob), member(carol)], creator: alice });

  // Alice adds Dave while Bob removes Carol, both proposing epoch 2.
  const byAlice = nextEpoch(base, { add: [member(dave)] });
  const byBob = nextEpoch(base, { remove: [carol] });
  assert.equal(byAlice.n, byBob.n);

  const merged = merge(base, byAlice, byBob);
  assert.equal(merged.n, 3, 'the merge is the epoch after both');
  assert.deepEqual(
    merged.members.map((m) => m.root).sort(),
    [alice, bob, dave].sort(),
    'Dave is in and Carol is out: removals win over adds',
  );
  // Both sides merge the same two proposals and get the same thing, whichever
  // order they arrived in.
  assert.ok(sameMembership(merged, merge(base, byBob, byAlice)));

  // With no base to compare against, the merge keeps what both agree on,
  // which is the safe half of the rule.
  const blind = merge(null, byAlice, byBob);
  assert.deepEqual(
    blind.members.map((m) => m.root).sort(),
    [alice, bob].sort(),
  );
});

test('a group whose last admin leaves gets one, so it is never unremovable', () => {
  const [alice, bob] = ['A', 'B'].map((c) => c.repeat(43));
  const member = (root) => ({ root, devices: [root] });
  const base = firstEpoch({ name: 'Group', members: [member(alice), member(bob)], creator: alice });
  const after = nextEpoch(base, { remove: [alice] });
  assert.deepEqual(after.admins, [bob]);
  assert.equal(authorize(base, after, alice), null);
});

test('an epoch has to fit one frame, which is the real limit on a group’s size', () => {
  // §17 allows 64 members and 128 member devices. It cannot allow both at once,
  // because the whole epoch travels in one payload (§4.5), and a change that
  // would not fit is refused rather than left to not arrive. These are the
  // numbers the refusal is made of.
  const id = (n) => String(n).padStart(43, 'A');
  const fits = (members, per) => {
    const records = [];
    let next = 0;
    for (let m = 0; m < members; m++) {
      records.push({ root: id(next++), devices: Array.from({ length: per }, () => id(next++)) });
    }
    const epoch = firstEpoch({ name: 'x'.repeat(64), members: records, creator: records[0].root });
    assert.ok(isEpoch(epoch), `${members}x${per} is a valid epoch`);
    const payload = controlPayloadOf({ from: id(0), g: id(1), kind: 'keys', epoch, ck: 'A'.repeat(43) });
    try {
      return plaintextOf(payload).length <= MAX_PAYLOAD_BYTES;
    } catch {
      return false; // past the largest padding bucket, which is the cap itself
    }
  };
  assert.equal(fits(64, 1), true, '64 members on one device each');
  assert.equal(fits(4, 32), true, '128 devices over four members');
  assert.equal(fits(64, 2), false, 'but not both caps at once');
});

// =================================================================== clocks

test('a clock travels as indices and comes back as devices', () => {
  const index = ['X', 'Y', 'Z'].map((c) => ({ root: c.repeat(43), device: c.repeat(43) }));
  const messages = [
    { author: 'X'.repeat(43), e: 2, n: 4 },
    { author: 'X'.repeat(43), e: 2, n: 7 },
    { author: 'Z'.repeat(43), e: 2, n: 0 },
    { author: 'Y'.repeat(43), e: 1, n: 9 }, // another epoch: not this clock's business
  ];
  const clk = clockFor(messages, { e: 2 });
  assert.deepEqual(clk, { ['X'.repeat(43)]: 7, ['Z'.repeat(43)]: 0 });
  const wire = clockToWire(clk, index);
  assert.deepEqual(wire, { 0: 7, 2: 0 }, 'indices, not 43-character ids');
  assert.deepEqual(clockFromWire(wire, index), clk, 'and back again');
  // A device the epoch does not list has no index, so it is left out rather
  // than guessed at.
  assert.deepEqual(clockToWire({ ['Q'.repeat(43)]: 3 }, index), {});
});

test('order, delivery and gaps all come out of the clocks', () => {
  const a = 'A'.repeat(43);
  const b = 'B'.repeat(43);
  // Bob's answer acknowledges Alice's second frame, so it sorts after it
  // however the timestamps lie.
  const messages = [
    { id: 'a0', author: a, e: 1, n: 0, clk: {}, ts: 100, receivedAt: 100 },
    { id: 'a1', author: a, e: 1, n: 1, clk: {}, ts: 500, receivedAt: 500 },
    { id: 'b0', author: b, e: 1, n: 0, clk: { [a]: 1 }, ts: 200, receivedAt: 200 },
  ];
  const { ordered, acked, gaps } = groupSummary(messages);
  assert.deepEqual(
    ordered.map((m) => m.id),
    ['a0', 'a1', 'b0'],
    'causal order beats a lower timestamp',
  );
  assert.equal(acked.get('a1'), 1, "Bob's frame says he read it");
  assert.equal(acked.get('b0'), 0, 'and nobody has acknowledged his');
  assert.equal(gaps, 0);

  // Bob claims to have read a frame we do not hold: exactly one is missing.
  const withGap = [...messages, { id: 'b1', author: b, e: 1, n: 1, clk: { [a]: 2 }, ts: 600, receivedAt: 600 }];
  assert.equal(groupSummary(withGap).gaps, 1);
});

test('a clock that describes a cycle is ordered anyway', () => {
  const a = 'A'.repeat(43);
  const b = 'B'.repeat(43);
  const messages = [
    { id: 'x', author: a, e: 1, n: 0, clk: { [b]: 0 }, ts: 1, receivedAt: 1 },
    { id: 'y', author: b, e: 1, n: 0, clk: { [a]: 0 }, ts: 2, receivedAt: 2 },
  ];
  const { ordered } = groupSummary(messages);
  assert.equal(ordered.length, 2, 'a claim can lie; it cannot hang the conversation');
});

// =================================================================== a group

test('a group is created, its keys are distributed, and everyone can talk', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  assert.equal(group.epoch, 1);
  assert.deepEqual(group.members.sort(), [a.identity.id, b.identity.id, c.identity.id].sort());
  assert.deepEqual(group.admins, [a.identity.id], 'the creator is the first admin');
  assert.equal(group.isAdmin, true);

  // The epoch and Alice's chain key went out over the pairwise sessions, as
  // ordinary `chat` messages in her own log.
  const frames = a.store.entries(a.identity.author).filter((e) => e.msg.type === 'chat');
  assert.ok(frames.length >= 1);
  assert.ok(frames.every((e) => isValidBody('chat', e.msg.body)));
  assert.ok(!JSON.stringify(frames.map((e) => e.msg)).includes('Trip'), 'the group’s name is not public');

  await converge(a, b, c);
  await settle(() => b.groups.get(group.id) && c.groups.get(group.id), 'the invitation to arrive');
  assert.equal(b.groups.get(group.id).name, 'Trip');
  assert.equal(b.groups.get(group.id).invitedBy, a.identity.id);
  assert.equal(b.groups.get(group.id).isAdmin, false);

  // A group message is one frame with one key entry, whatever the group's size.
  const entry = await a.chats.send(group.id, { text: 'we leave on friday' });
  assert.equal(entry.msg.type, 'chat');
  assert.equal(entry.msg.body.k.length, 1, 'one entry for the whole group');
  assert.equal(entry.msg.body.k[0].h.length, 72, 'a group header is the shorter of the two');
  assert.ok(!JSON.stringify(entry.msg).includes('we leave on friday'));
  assert.ok(!JSON.stringify(entry.msg).includes(group.id), 'and it names no group');

  await converge(a, b, c);
  await settle(() => said(b, group.id) === 'we leave on friday', 'Bob reads it');
  await settle(() => said(c, group.id) === 'we leave on friday', 'Carol reads it');

  // Everyone answers, and everyone sees the whole conversation.
  await b.chats.send(group.id, { text: 'bringing the tent' });
  await converge(a, b, c);
  await c.chats.send(group.id, { text: 'and i have the maps' });
  await converge(a, b, c);
  const expected = 'we leave on friday,bringing the tent,and i have the maps';
  for (const person of [a, b, c]) {
    await settle(() => said(person, group.id) === expected, `the whole conversation at ${person.identity.id.slice(0, 6)}`);
  }
  // Causal order, not arrival order: Carol's frame acknowledged Bob's.
  const conversation = a.chats.conversation(group.id);
  assert.equal(conversation.group.name, 'Trip');
  assert.equal(conversation.gaps, 0);
  assert.equal(conversation.encryption, 'ratchet');
  assert.equal(conversation.legacy, false);
  close(a, b, c);
});

test('naming somebody in a group travels with the message, as spans of its text', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await settle(() => b.groups.get(group.id) && c.groups.get(group.id), 'the invitation to arrive');

  // What the composer does at submit (docs/NOTIFICATIONS.md §3.5, through
  // src/ui/lib/mentions.js): who was picked while writing, matched against the
  // text as it finally stands. The name is the one Carol's profile publishes,
  // because that is what the completion writes and what a reader will read.
  const text = 'ask @Carol, she has the maps';
  const mentions = resolveMentions(text, [{ id: c.identity.id, name: 'Carol' }]);
  assert.deepEqual(mentions, [{ at: 4, len: 6, id: c.identity.id }]);
  assert.ok(isMentionList(mentions, text), 'and it satisfies the rule frozen at mentions release 1');

  await a.chats.send(group.id, { text, mentions });
  await converge(a, b, c);
  for (const person of [a, b, c]) {
    await settle(() => said(person, group.id) === text, `the message at ${person.identity.id.slice(0, 6)}`);
    const [message] = person.chats.conversation(group.id).messages;
    assert.deepEqual(message.mentions, mentions, 'with the span, for everyone in the group');
  }

  // A span that does not fit the text it claims to be of is refused before
  // anything is sealed: the frozen rule holds the writer, in a group exactly as
  // in a post.
  const before = a.store.latest(a.identity.author).seq;
  await assert.rejects(() => a.chats.send(group.id, { text: 'nothing of the sort', mentions }), { code: 'chat.empty' });
  assert.equal(a.store.latest(a.identity.author).seq, before, 'the log did not grow');
  close(a, b, c);
});

test('a group message is delivered when the clocks say it was read', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await a.chats.send(group.id, { text: 'anybody there?' });
  await converge(a, b, c);
  const delivered = () => a.chats.conversation(group.id).messages[0].delivered;
  assert.equal(delivered(), 0, 'nobody has said anything back yet');

  await b.chats.send(group.id, { text: 'here' });
  await converge(a, b, c);
  await settle(() => delivered() === 1, 'one acknowledgement');
  await c.chats.send(group.id, { text: 'also here' });
  await converge(a, b, c);
  await settle(() => delivered() === 2, 'both');
  close(a, b, c);
});

test('the conversation list holds groups and people together', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await a.chats.send(b.identity.id, { text: 'just you' });
  await a.chats.send(group.id, { text: 'all of you' });
  await converge(a, b, c);

  const list = a.chats.snapshot().conversations;
  assert.equal(list.length, 2);
  const groupRow = list.find((row) => row.key === group.id);
  const directRow = list.find((row) => row.key === b.identity.id);
  assert.equal(groupRow.partner, null);
  assert.equal(groupRow.group.name, 'Trip');
  assert.equal(directRow.group, null);

  // Bob sees both too, and the group's unread count is its own.
  await settle(() => b.chats.snapshot().conversations.length === 2, 'both at Bob');
  assert.equal(b.chats.conversation(group.id).unread, 1);
  b.chats.markRead(group.id);
  assert.equal(b.chats.conversation(group.id).unread, 0);
  assert.equal(b.chats.conversation(a.identity.id).unread, 1, 'reading one is not reading the other');

  // Every member's log is wanted from peers, because a frame sits in it.
  assert.ok(a.chats.partners().has(c.identity.id));
  close(a, b, c);
});

test('a group with nothing said in it is still a conversation', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Quiet', members: [b.identity.id] });
  const row = a.chats.snapshot().conversations.find((c) => c.key === group.id);
  assert.ok(row, 'it is in the list');
  assert.equal(row.messages.length, 0);
  assert.equal(row.last, null);
  assert.equal(row.state, 'open');
  assert.equal(a.chats.canWriteTo(group.id), true);
  close(a, b);
});

// ============================================================ membership

test('a member added later reads what follows and nothing before', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);
  await a.chats.send(group.id, { text: 'before carol' });
  await converge(a, b);
  await settle(() => said(b, group.id) === 'before carol', 'Bob reads the first');

  await a.groups.invite(group.id, c.identity.id);
  assert.equal(a.groups.get(group.id).epoch, 2, 'adding rolls the epoch');
  await converge(a, b, c);
  await settle(() => c.groups.get(group.id), 'Carol is invited');
  assert.equal(c.groups.get(group.id).epoch, 2);

  await a.chats.send(group.id, { text: 'after carol' });
  await converge(a, b, c);
  await settle(() => said(c, group.id) === 'after carol', 'Carol reads the second');
  assert.equal(said(c, group.id), 'after carol', 'and not the one from before she joined');
  await settle(() => said(b, group.id) === 'before carol,after carol', 'Bob has both');
  close(a, b, c);
});

test('a removed member cannot read the epoch that follows', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await a.chats.send(group.id, { text: 'while carol was here' });
  await converge(a, b, c);
  await settle(() => said(c, group.id) === 'while carol was here', 'Carol read it');

  await a.groups.remove(group.id, c.identity.id);
  const after = a.groups.get(group.id);
  assert.equal(after.epoch, 2);
  assert.deepEqual(after.members.sort(), [a.identity.id, b.identity.id].sort());

  await converge(a, b, c);
  await a.chats.send(group.id, { text: 'and now she is not' });
  await converge(a, b, c);
  await settle(() => said(b, group.id) === 'while carol was here,and now she is not', 'Bob has both');
  // Carol holds the frame and cannot open it: the new epoch's chains were
  // distributed over the pairwise sessions, and she got none of them.
  assert.equal(said(c, group.id), 'while carol was here', 'what she had, she keeps; nothing after it');
  assert.equal(c.groups.get(group.id), null, 'and the group is gone from her list');
  close(a, b, c);
});

test('a member who is not an admin cannot remove anyone', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await settle(() => b.groups.get(group.id), 'Bob is in');
  await assert.rejects(() => b.groups.remove(group.id, c.identity.id), { code: 'chat.notAdmin' });
  assert.equal(b.groups.get(group.id).epoch, 1, 'nothing changed');

  // Promoted, Bob may.
  await a.groups.promote(group.id, b.identity.id);
  await converge(a, b, c);
  await settle(() => b.groups.get(group.id).isAdmin, 'Bob is an admin');
  await b.groups.remove(group.id, c.identity.id);
  await converge(a, b, c);
  await settle(() => a.groups.get(group.id).members.length === 2, 'Alice agrees Carol is out');
  close(a, b, c);
});

test('leaving tells the others, and the group goes from the list', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await settle(() => c.groups.get(group.id), 'Carol is in');
  await c.groups.leave(group.id);
  assert.equal(c.groups.get(group.id), null);
  assert.equal(c.chats.canWriteTo(group.id), false);

  await converge(a, b, c);
  await settle(() => a.groups.get(group.id).members.length === 2, 'Alice sees her go');
  assert.ok(!a.groups.get(group.id).members.includes(c.identity.id));
  await a.chats.send(group.id, { text: 'she left' });
  await converge(a, b, c);
  await settle(() => said(b, group.id) === 'she left', 'Bob still reads the group');
  close(a, b, c);
});

test('two concurrent changes merge into one group, not two', async () => {
  const [a, b, c] = await three();
  const dave = await createPerson('Dave');
  await gossip(a, b, c, dave);
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c, dave);
  await settle(() => b.groups.get(group.id) && c.groups.get(group.id), 'everyone is in');
  await a.groups.promote(group.id, b.identity.id);
  await converge(a, b, c, dave);
  await settle(() => b.groups.get(group.id).isAdmin, 'Bob is an admin');

  // Alice adds Dave; Bob removes Carol. Neither has heard of the other, so
  // both propose the same epoch number.
  const alicesEpoch = a.groups.get(group.id).epoch;
  await a.groups.invite(group.id, dave.identity.id);
  await b.groups.remove(group.id, c.identity.id);
  assert.equal(a.groups.get(group.id).epoch, b.groups.get(group.id).epoch, 'the same number from both');
  assert.equal(a.groups.get(group.id).epoch, alicesEpoch + 1);

  await converge(a, b, c, dave);
  // §6.2's rule: union of adds, removals win. Dave is in, Carol is out, and
  // both sides agree about it without having agreed on anything.
  const expected = [a.identity.id, b.identity.id, dave.identity.id].sort();
  await settle(() => a.groups.get(group.id).epoch > alicesEpoch + 1, 'the merge');
  assert.deepEqual(a.groups.get(group.id).members.sort(), expected);
  assert.deepEqual(b.groups.get(group.id).members.sort(), expected);
  assert.equal(a.groups.get(group.id).epoch, b.groups.get(group.id).epoch, 'and on which epoch they are in');
  assert.ok(a.groups.get(group.id).merged, 'the interface is told it was merged, not agreed');

  // And the merged group still works.
  await a.chats.send(group.id, { text: 'after the merge' });
  await converge(a, b, c, dave);
  await settle(() => said(b, group.id) === 'after the merge', 'Bob reads it');
  await settle(() => said(dave, group.id) === 'after the merge', 'Dave reads it');
  assert.equal(c.groups.get(group.id), null, 'and Carol is out of it');
  close(a, b, c, dave);
});

test('a rename rolls the epoch, and everyone sees the new name', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);
  await a.groups.rename(group.id, 'Weekend');
  assert.equal(a.groups.get(group.id).name, 'Weekend');
  assert.equal(a.groups.get(group.id).epoch, 2);
  await converge(a, b);
  await settle(() => b.groups.get(group.id)?.name === 'Weekend', 'Bob sees the new name');
  await a.chats.send(group.id, { text: 'under the new name' });
  await converge(a, b);
  await settle(() => said(b, group.id) === 'under the new name', 'and the group still works');
  close(a, b);
});

test('an epoch nobody changes rolls on its own once it is old enough', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);

  // An epoch dated last week, which is what restoring a backup made before a
  // holiday looks like — the one way in from outside, and the reason age is a
  // trigger at all (§4.5: a chain cannot run forever).
  const [record] = a.groups.exportGroups();
  const lastWeek = Date.now() - (EPOCH_MAX_AGE_MS + 1000);
  await a.groups.importGroups([{ ...record, epoch: { ...record.epoch, n: record.epoch.n + 1, at: lastWeek } }]);
  assert.equal(a.groups.get(group.id).epoch, 2);

  // Saying anything re-keys: the frame goes out under the old epoch, and the
  // epoch after it is announced in the same breath.
  await a.chats.send(group.id, { text: 'after the holiday' });
  assert.equal(a.groups.get(group.id).epoch, 3, 'the epoch rolled itself');
  assert.deepEqual(a.groups.get(group.id).members.sort(), [a.identity.id, b.identity.id].sort(), 'and nobody moved');

  await converge(a, b);
  await settle(() => b.groups.get(group.id)?.epoch === 3, 'Bob is in the new epoch too');
  await settle(() => said(b, group.id) === 'after the holiday', 'and read the frame from the old one');

  // Which did not leave the group needing a re-key on every message since.
  await a.chats.send(group.id, { text: 'and again' });
  assert.equal(a.groups.get(group.id).epoch, 3, 'a fresh epoch is not due');
  await converge(a, b);
  await settle(() => said(b, group.id) === 'after the holiday,and again', 'both');
  close(a, b);
});

test('a member whose keys never arrived asks for them, once', async () => {
  // Bob has never heard of Carol, so when he joins the group he cannot seal his
  // sender chain to her: `targetsFor` has no bundle of hers to encrypt to. A
  // member distributes its chain once per epoch and never learns that it did
  // not arrive, so unless the member who missed it asks, Bob's frames stay shut
  // to Carol for the rest of the epoch (§6.3).
  const a = await createPerson('Alice');
  const b = await createPerson('Bob');
  const c = await createPerson('Carol');
  const logs = { a: [a.identity.author], b: [b.identity.author], c: [c.identity.author] };
  await deliver(a, b, logs.a);
  await deliver(b, a, logs.b); // Alice and Bob know each other
  await deliver(c, a, logs.c);
  await deliver(a, c, [...logs.a, ...logs.b]); // Carol knows both; Bob knows only Alice
  await quiet([a, b, c]);

  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  const round = async () => {
    await deliver(a, b, logs.a);
    await deliver(a, c, [...logs.a, ...logs.b]);
    await deliver(b, a, logs.b);
    await deliver(c, a, logs.c);
    await quiet([a, b, c]);
  };
  await round();
  await round();
  await settle(() => b.groups.get(group.id) && c.groups.get(group.id), 'both are in the group');
  // Carol could seal her chain to Bob and did. Bob had no bundle of hers to
  // seal his to, so she holds nothing of his: two chains, her own and Alice's,
  // in a group of three.
  assert.equal(c.groups.chainCount, 2, 'Carol holds her own chain and Alice’s, and no third');

  // Bob says something; Alice reads it and answers, so her frame's clock names
  // his.
  await b.chats.send(group.id, { text: 'bob was here' });
  await deliver(b, a, logs.b);
  await quiet([a, b]);
  await settle(() => said(a, group.id) === 'bob was here', 'Alice read it');
  await a.chats.send(group.id, { text: 'so was alice' });

  // Carol holds Bob's frame and cannot open it, and Alice's clock tells her so.
  await deliver(a, c, logs.a);
  await deliver(a, c, logs.b);
  await quiet([a, b, c]);
  assert.equal(said(c, group.id), 'so was alice', 'one of the two opened');
  assert.ok(c.chats.conversation(group.id).gaps > 0, 'and the other is a gap she can see');

  // Which is what makes her ask. Bob answers with his chain for the epoch —
  // only its owner may, because forwarding someone else's would mean handing
  // over the position we have reached in it — and the frame opens.
  await converge(a, b, c);
  await settle(() => said(c, group.id) === 'bob was here,so was alice', 'the frame opens after all');
  assert.equal(c.chats.conversation(group.id).gaps, 0, 'and the gap is closed');
  close(a, b, c);
});

// ============================================================ what others see

test('a stranger replicating a group reads nothing and joins nothing', async () => {
  const [a, b] = await three();
  const relay = await createPerson('Relay');
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);
  await a.chats.send(group.id, { text: 'private' });
  await deliver(a, relay);
  await deliver(b, relay);
  await settle(() => !relay.chats.scanning, 'the relay to finish scanning');

  assert.equal(relay.chats.snapshot().conversations.length, 0, 'nothing to show');
  assert.equal(relay.chats.snapshot().requests.length, 0, 'and nothing to accept');
  assert.deepEqual(relay.groups.list(), [], 'no group');
  assert.equal(relay.groups.chainCount, 0, 'and no chain');
  const frame = relay.store.entries(a.identity.author).find((e) => e.msg.type === 'chat');
  assert.ok(frame, 'it does hold the frames');
  assert.deepEqual(Object.keys(frame.msg.body).sort(), ['c', 'k'], 'which say nothing but k and c');

  // Nor does a group turn into anything the public views derive.
  const views = buildViews(relay.store, relay.identity.id);
  assert.equal(views.homeFeed().length, 0);
  assert.equal(views.postCountOf(a.identity.id), 0);
  close(a, b, relay);
});

test('a member cannot write a frame as another member', async () => {
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await settle(() => b.groups.get(group.id) && c.groups.get(group.id), 'everyone is in');

  // Bob holds Carol's chain key — every member does, that is what sender keys
  // are — and writes a frame claiming to be from her. It is sealed under his
  // own chain, because that is the only one he can write with, and it lands in
  // his own log, where `from` names him and not her.
  const forged = await b.groups.seal(group.id, plaintextClaiming(c.identity.id, group.id));
  await b.store.publish(b.identity, 'chat', forged.body);
  await converge(a, b, c);
  await settle(() => !a.chats.scanning, 'Alice to read what arrived');
  const messages = a.chats.conversation(group.id).messages;
  assert.equal(messages.length, 0, 'the frame opened and was thrown away');
  assert.ok(!messages.some((m) => m.partner === c.identity.id));
  close(a, b, c);
});

test('a frame labelled with another group’s id is refused', async () => {
  const [a, b] = await three();
  const one = await a.groups.create({ name: 'One', members: [b.identity.id] });
  const two = await a.groups.create({ name: 'Two', members: [b.identity.id] });
  await converge(a, b);
  await settle(() => b.groups.get(one.id) && b.groups.get(two.id), 'both groups');

  // Sealed under Alice's chain for group one, labelled as group two.
  const sealed = await a.groups.seal(one.id, plaintextClaiming(a.identity.id, two.id));
  await a.store.publish(a.identity, 'chat', sealed.body);
  await converge(a, b);
  await settle(() => !b.chats.scanning, 'Bob to read what arrived');
  assert.equal(b.chats.conversation(two.id).messages.length, 0, 'not accepted into the other group');
  assert.equal(b.chats.conversation(one.id).messages.length, 0, 'nor kept in the one it came from');
  close(a, b);
});

test('a group frame cannot be read twice, by this device or anyone', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);
  await a.chats.send(group.id, { text: 'once' });
  await converge(a, b);
  await settle(() => said(b, group.id) === 'once', 'Bob reads it');

  // Removing it from this device removes the only copy there is: the message
  // key was spent on first use (§10).
  await b.chats.forget(group.id);
  assert.equal(b.chats.conversation(group.id).messages.length, 0);
  const again = await createPerson(null, { identity: b.identity, backend: b.backend });
  await settle(() => !again.chats.scanning, 'a restart');
  assert.equal(again.chats.conversation(group.id).messages.length, 0, 'the frame is noise now');
  close(a, b, again);
});

// ============================================================ multi-device

test('a group message is readable on the sender’s other device', async () => {
  const a = await createPerson('Alice');
  const b = await createPerson('Bob');
  const { identity: phoneIdentity, link } = await createDevice(a.identity, 'Phone');
  await a.store.publish(a.identity, 'device', link);
  await gossip(a, b);
  const phone = await createPerson(null, { identity: phoneIdentity, seed: a.store.authors().flatMap((author) => a.store.entries(author).map((e) => e.msg)) });
  await gossip(a, b, phone);

  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b, phone);
  await settle(() => phone.groups.get(group.id), 'the phone is in the group too');
  assert.deepEqual(phone.groups.get(group.id).members.sort(), [a.identity.id, b.identity.id].sort());

  await a.chats.send(group.id, { text: 'from the laptop' });
  await converge(a, b, phone);
  await settle(() => said(phone, group.id) === 'from the laptop', 'the phone sees what the laptop wrote');
  // And the phone can write to the group itself, under a chain of its own.
  await phone.chats.send(group.id, { text: 'and from the phone' });
  await converge(a, b, phone);
  await settle(() => said(b, group.id).includes('and from the phone'), 'Bob reads both');
  close(a, b, phone);
});

test('removing a device rolls every group and drops the sessions with it', async () => {
  // §12: a device taken out of an identity keeps what it already holds, so
  // what removal can do is stop anything new reaching it. That is a new epoch
  // for every group — the removed device holds this epoch's chains — and the
  // pairwise sessions with it dropped.
  const a = await createPerson('Alice');
  const b = await createPerson('Bob');
  const { identity: phoneIdentity, link } = await createDevice(a.identity, 'Phone');
  await a.store.publish(a.identity, 'device', link);
  await gossip(a, b);
  const phone = await createPerson(null, {
    identity: phoneIdentity,
    seed: a.store.authors().flatMap((author) => a.store.entries(author).map((e) => e.msg)),
  });
  await gossip(a, b, phone);

  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b, phone);
  await settle(() => phone.groups.get(group.id), 'the phone is in the group');
  await a.chats.send(group.id, { text: 'while the phone was mine' });
  await converge(a, b, phone);
  await settle(() => said(phone, group.id) === 'while the phone was mine', 'the phone read it');
  assert.ok(a.sessions.count > 0, 'Alice holds a session with her own phone');
  assert.ok(a.groups.indexOf(group.id).some((d) => d.device === phoneIdentity.author), 'the epoch lists the phone');

  const devices = createDeviceService({
    backend: a.backend,
    store: a.store,
    identity: a.identity,
    network: null,
    sessions: a.sessions,
    groups: a.groups,
  });
  const done = await devices.remove(phoneIdentity.author);
  assert.equal(done.groups, 1, 'the one group was re-keyed');
  assert.ok(done.sessions > 0, 'and the sessions with the phone were dropped');
  assert.equal(a.groups.get(group.id).epoch, 2, 'which is a new epoch');
  // Refreshing our own member record is what takes the device out of the
  // membership as well as out of the keys: it would otherwise keep a clock
  // index for a device nothing will be addressed to again.
  assert.ok(!a.groups.indexOf(group.id).some((d) => d.device === phoneIdentity.author), 'and the epoch no longer lists it');

  await converge(a, b, phone);
  await a.chats.send(group.id, { text: 'and now it is not' });
  await converge(a, b, phone);
  await settle(() => said(b, group.id) === 'while the phone was mine,and now it is not', 'Bob reads both');
  assert.equal(said(phone, group.id), 'while the phone was mine', 'the phone keeps what it had and reads nothing after');
  close(a, b, phone);
});

test('a group we have left stays a group, with its history and no composer', async () => {
  // Without this the records of a left group would key a conversation that
  // nothing claims, and the list would show a person whose name is a group id.
  const [a, b, c] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id, c.identity.id] });
  await converge(a, b, c);
  await a.chats.send(group.id, { text: 'while carol was here' });
  await converge(a, b, c);
  await settle(() => said(c, group.id) === 'while carol was here', 'Carol read it');

  await a.groups.remove(group.id, c.identity.id);
  await converge(a, b, c);
  await settle(() => c.groups.get(group.id) === null, 'the group is out of Carol’s list');

  const left = c.chats.conversation(group.id);
  assert.ok(left.group, 'it is still a group conversation');
  assert.equal(left.partner, null, 'and not a conversation with a person');
  assert.equal(left.group.left, true);
  assert.equal(left.group.isMember, false);
  assert.equal(left.group.isAdmin, false);
  assert.equal(left.group.name, 'Trip', 'named by the last epoch she held');
  assert.equal(left.state, 'open', 'history is never a request');
  assert.equal(said(c, group.id), 'while carol was here', 'what she read, she keeps');
  assert.equal(c.chats.canWriteTo(group.id), false);
  // And it is a group in the list as well, not a stranger with a hashed name.
  const row = c.chats.snapshot().conversations.find((r) => r.key === group.id);
  assert.ok(row?.group, 'the conversation list agrees');
  close(a, b, c);
});

test('somebody with no prekey bundle cannot be offered a group', async () => {
  // A group frame is ratcheted or it does not exist (§6.2): there is no sealed
  // envelope for one, so the interface asks this before offering a name rather
  // than after a refusal.
  const [a, b] = await three();
  const stranger = await createIdentity();
  assert.equal(a.chats.canJoinGroup(b.identity.id), true);
  assert.equal(a.chats.canJoinGroup(stranger.id), false, 'no bundle, no group');
  assert.equal(a.chats.canJoinGroup(a.identity.id), false, 'and never ourselves');
  await assert.rejects(() => a.groups.create({ name: 'Trip', members: [stranger.id] }), { code: 'chat.noDevice' });
  close(a, b);
});

// ============================================================ storage, backup

test('a group survives a restart: chains come back out of storage', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);
  await a.chats.send(group.id, { text: 'before the restart' });
  await converge(a, b);
  await settle(() => said(b, group.id) === 'before the restart', 'Bob reads it');
  assert.ok(b.groups.chainCount > 0, 'Bob holds a chain');
  a.chats.stop();
  b.chats.stop();

  const alice = await createPerson(null, { identity: a.identity, backend: a.backend });
  const bob = await createPerson(null, { identity: b.identity, backend: b.backend });
  assert.equal(alice.groups.get(group.id).name, 'Trip');
  assert.equal(bob.groups.get(group.id).epoch, 1);
  assert.equal(said(bob, group.id), 'before the restart', 'and the history is still there');

  // The next message continues the chain rather than starting a new one.
  await alice.chats.send(group.id, { text: 'after it' });
  await converge(alice, bob);
  await settle(() => said(bob, group.id) === 'before the restart,after it', 'the chain carried on');
  close(alice, bob);
});

test('a backup carries a group’s membership and history, and no chain', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  await converge(a, b);
  await a.chats.send(group.id, { text: 'worth keeping' });
  await converge(a, b);
  await settle(() => said(b, group.id) === 'worth keeping', 'Bob reads it');

  const backup = await createBackup({ identity: b.identity, store: b.store, blobs: b.blobs, chats: b.chats, password: 'correct horse battery', iterations: 1 });
  const text = JSON.stringify(await openBackup(backup.bytes, 'correct horse battery', { iterations: 1 }));
  assert.ok(text.includes('worth keeping'), 'the plaintext is in it, because nothing else can read the frame');
  assert.ok(text.includes(group.id), 'and so is the group');

  // Restored into an empty browser: the group and its history come back, and
  // no sender chain does.
  const restored = new MemoryBackend();
  const store = new Store(restored);
  await store.open();
  const blobs = await new BlobStore(restored).open();
  const opened = await openBackup(backup.bytes, 'correct horse battery', { iterations: 1 });
  // The log comes back before anything publishes to it: opening Sessions would
  // write a fresh `prekeys` message, and a restore onto a log that has already
  // been written to is a fork (backup.js). So the conversation history goes in
  // afterwards, which is the one part that needs the services.
  await restoreBackup(opened, { backend: restored, store, blobs });
  const sessions = await new Sessions({ backend: restored, store, identity: b.identity }).open();
  const groups = await new Groups({ backend: restored, store, identity: b.identity, sessions }).open();
  const chats = await new Chats({ backend: restored, store, blobs, identity: b.identity, sessions, groups }).open();
  await chats.importHistory(opened.chats);

  assert.equal(groups.get(group.id).name, 'Trip');
  assert.equal(chats.conversation(group.id).messages.map((m) => m.text).join(','), 'worth keeping');
  assert.equal(groups.chainCount, 0, 'no ratchet state is ever in a backup (§9)');
  assert.deepEqual(await restored.loadGroupChains(), []);
  chats.stop();
  close(a, b);
});

// ============================================================ refusals

test('making a group is refused with a reason, and nothing is published', async () => {
  const [a, b] = await three();
  const stranger = await createIdentity();
  const before = a.store.latest(a.identity.author).seq;
  await assert.rejects(() => a.groups.create({ name: '', members: [b.identity.id] }), { code: 'chat.groupName' });
  await assert.rejects(() => a.groups.create({ name: 'Nobody', members: [] }), { code: 'chat.groupEmpty' });
  await assert.rejects(() => a.groups.create({ name: 'Trip', members: [stranger.id] }), { code: 'chat.noDevice' });
  assert.equal(a.store.latest(a.identity.author).seq, before, 'nothing was published');
  assert.deepEqual(a.groups.list(), []);
  close(a, b);
});

test('a group nobody may act on refuses each action by name', async () => {
  const [a, b] = await three();
  const group = await a.groups.create({ name: 'Trip', members: [b.identity.id] });
  const missing = 'Z'.repeat(43);
  await assert.rejects(() => a.groups.invite(missing, b.identity.id), { code: 'chat.notMember' });
  await assert.rejects(() => a.groups.rename(group.id, ''), { code: 'chat.groupName' });
  await assert.rejects(() => a.groups.promote(group.id, missing), { code: 'chat.notInGroup' });
  await assert.rejects(() => a.groups.remove(group.id, a.identity.id), { code: 'chat.leaveInstead' });
  close(a, b);
});

/** A group payload claiming to be from someone else, padded as one. */
function plaintextClaiming(from, g) {
  const payload = { v: 3, from, g, ts: Date.now(), text: 'trust me' };
  const bytes = new TextEncoder().encode(JSON.stringify(payload, Object.keys(payload).sort()));
  const out = new Uint8Array(256);
  out.set(bytes);
  return out;
}
