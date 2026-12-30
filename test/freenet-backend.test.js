// The Freenet backend has to behave exactly like the backend it replaces, and
// has to do it in few enough writes to be usable. Those are two different
// claims, so this file makes them separately:
//
//   * a conformance suite, run against MemoryBackend *and* FreenetBackend, so
//     that "the same interface" is checked rather than asserted. MemoryBackend
//     is the reference: it is what the rest of the test suite builds on, so a
//     behaviour it has is a behaviour the app relies on.
//   * tests of the things only this backend does — segmenting, coalescing,
//     reloading from the store, refusing an unknown format, and carrying a
//     CryptoKey through bytes and back.
//
// The store is faked rather than a real node: the real one is measured in
// freenet/kvprobe, and what needs testing here is this module's use of it. The
// fake counts writes, because the write count is the whole reason for the
// design.

import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import { MemoryBackend } from '../src/core/memory-backend.js';
import { FreenetBackend } from '../src/core/freenet-backend.js';
import { containerContractId, inFreenetContainer } from '../src/core/freenet-container.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
if (!globalThis.CryptoKey) globalThis.CryptoKey = webcrypto.CryptoKey;

/** A delegate store, as the node would keep it: bytes by key, and a tally of the writes. */
class FakeKv {
  #values = new Map();
  writes = 0;
  batches = 0;

  async open() {}

  async get(key) {
    const v = this.#values.get(key);
    return v === undefined ? null : v.slice();
  }

  async set(key, value) {
    this.#values.set(key, value.slice());
    this.writes++;
  }

  async del(key) {
    return this.#values.delete(key);
  }

  async has(key) {
    return this.#values.has(key);
  }

  async len(key) {
    return this.#values.get(key)?.length ?? null;
  }

  async list(prefix = '') {
    return [...this.#values.keys()].filter((k) => k.startsWith(prefix));
  }

  async setMany(entries) {
    this.batches++;
    for (const [key, value] of entries) {
      this.#values.set(key, value.slice());
      this.writes++;
    }
  }

  async delMany(keys) {
    for (const key of keys) this.#values.delete(key);
  }

  close() {}

  /** For the tests: the keys as the store holds them. */
  keys() {
    return [...this.#values.keys()].sort();
  }
}

const message = (id, author, seq = 1) => ({ id, msg: { author, seq, text: `post ${id}` } });

/** Every assertion that both backends must satisfy. */
function conformance(name, makeBackend) {
  test(`${name}: messages round-trip, and a copy is stored rather than the caller's object`, async () => {
    const backend = await makeBackend();
    const entry = message('m1', 'alice');
    await backend.putMessage(entry);
    entry.msg.text = 'mutated after the call';

    const loaded = await backend.loadMessages();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].msg.text, 'post m1');

    // And what comes back is a copy too.
    loaded[0].msg.text = 'mutated after the load';
    assert.equal((await backend.loadMessages())[0].msg.text, 'post m1');
  });

  test(`${name}: putMessage with a known id replaces that record`, async () => {
    const backend = await makeBackend();
    await backend.putMessage(message('m1', 'alice'));
    await backend.putMessage({ id: 'm1', msg: { author: 'alice', seq: 1, text: 'edited' } });
    const loaded = await backend.loadMessages();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].msg.text, 'edited');
  });

  test(`${name}: deleteAuthor removes one author's messages and leaves the rest`, async () => {
    const backend = await makeBackend();
    for (let i = 0; i < 20; i++) await backend.putMessage(message(`a${i}`, 'alice', i + 1));
    for (let i = 0; i < 20; i++) await backend.putMessage(message(`b${i}`, 'bob', i + 1));

    await backend.deleteAuthor('alice');
    const left = await backend.loadMessages();
    assert.equal(left.length, 20);
    assert.ok(left.every((e) => e.msg.author === 'bob'));
  });

  test(`${name}: deleteAuthor for an author with nothing stored is harmless`, async () => {
    const backend = await makeBackend();
    await backend.putMessage(message('m1', 'alice'));
    await backend.deleteAuthor('nobody');
    assert.equal((await backend.loadMessages()).length, 1);
  });

  test(`${name}: meta holds values by key, and an unknown key reads as undefined`, async () => {
    const backend = await makeBackend();
    assert.equal(await backend.getMeta('nothing'), undefined);
    await backend.setMeta('settings', { images: 'always', nested: { deep: [1, 2, 3] } });
    assert.deepEqual(await backend.getMeta('settings'), { images: 'always', nested: { deep: [1, 2, 3] } });
    await backend.setMeta('settings', { images: 'never' });
    assert.deepEqual(await backend.getMeta('settings'), { images: 'never' });
  });

  test(`${name}: blob bytes and metadata are kept together and read back whole`, async () => {
    const backend = await makeBackend();
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    await backend.putBlob({ hash: 'h1', bytes: 5, lastUsed: 100 }, bytes);

    assert.deepEqual([...(await backend.getBlob('h1'))], [1, 2, 3, 4, 5]);
    assert.deepEqual(await backend.loadBlobMeta(), [{ hash: 'h1', bytes: 5, lastUsed: 100 }]);
    assert.equal(await backend.getBlob('missing'), undefined);
  });

  test(`${name}: putBlobMeta updates a blob that is here and ignores one that is not`, async () => {
    const backend = await makeBackend();
    await backend.putBlob({ hash: 'h1', bytes: 1, lastUsed: 1 }, new Uint8Array([9]));
    await backend.putBlobMeta({ hash: 'h1', bytes: 1, lastUsed: 500 });
    await backend.putBlobMeta({ hash: 'ghost', bytes: 1, lastUsed: 500 });

    const meta = await backend.loadBlobMeta();
    assert.equal(meta.length, 1);
    assert.equal(meta[0].lastUsed, 500);
  });

  test(`${name}: deleteBlobs takes the bytes and the metadata`, async () => {
    const backend = await makeBackend();
    await backend.putBlob({ hash: 'h1', bytes: 1, lastUsed: 1 }, new Uint8Array([1]));
    await backend.putBlob({ hash: 'h2', bytes: 1, lastUsed: 1 }, new Uint8Array([2]));
    await backend.deleteBlobs(['h1']);

    assert.equal(await backend.getBlob('h1'), undefined);
    assert.deepEqual((await backend.loadBlobMeta()).map((m) => m.hash), ['h2']);
  });

  for (const [table, put, load, remove] of [
    ['chatMessages', 'putChatMessages', 'loadChatMessages', 'deleteChatMessages'],
    ['chatSessions', 'putChatSessions', 'loadChatSessions', 'deleteChatSessions'],
    ['groups', 'putGroups', 'loadGroups', 'deleteGroups'],
    ['groupChains', 'putGroupChains', 'loadGroupChains', 'deleteGroupChains'],
  ]) {
    test(`${name}: ${table} takes records in batches, replaces by id, and deletes by id`, async () => {
      const backend = await makeBackend();
      await backend[put]([
        { id: 'r1', value: 'one' },
        { id: 'r2', value: 'two' },
      ]);
      await backend[put]([{ id: 'r1', value: 'one, again' }]);

      const loaded = (await backend[load]()).sort((a, b) => a.id.localeCompare(b.id));
      assert.deepEqual(loaded, [
        { id: 'r1', value: 'one, again' },
        { id: 'r2', value: 'two' },
      ]);

      await backend[remove](['r2', 'never-stored']);
      assert.deepEqual((await backend[load]()).map((r) => r.id), ['r1']);
    });
  }

  test(`${name}: strands are stored apart from messages and read back per author, in seq order`, async () => {
    const backend = await makeBackend();
    await backend.putMessage(message('m1', 'alice'));
    await backend.putStrandMessage({ id: 's3', msg: { author: 'alice', seq: 3 } });
    await backend.putStrandMessage({ id: 's1', msg: { author: 'alice', seq: 1 } });
    await backend.putStrandMessage({ id: 's2', msg: { author: 'bob', seq: 1 } });

    assert.equal((await backend.loadStrands()).length, 3);
    assert.deepEqual((await backend.loadStrand('alice')).map((e) => e.msg.seq), [1, 3]);
    // A strand is not a message: neither store may show the other's records.
    assert.deepEqual((await backend.loadMessages()).map((e) => e.id), ['m1']);

    await backend.deleteStrand('alice');
    assert.deepEqual((await backend.loadStrands()).map((e) => e.id), ['s2']);
  });

  test(`${name}: an empty batch changes nothing`, async () => {
    const backend = await makeBackend();
    await backend.putChatMessages([]);
    await backend.deleteChatMessages([]);
    await backend.deleteBlobs([]);
    assert.deepEqual(await backend.loadChatMessages(), []);
  });
}

conformance('memory', async () => {
  const backend = new MemoryBackend();
  await backend.open();
  return backend;
});

conformance('freenet', async () => {
  const backend = new FreenetBackend({ kv: new FakeKv() });
  await backend.open();
  return backend;
});

// --- what only this backend does -----------------------------------------

test('what is written in one tick is written in one batch', async () => {
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();
  const before = kv.writes;

  // 300 records at once, as taking in a run of messages does. One write per
  // record would be 300 × 14 ms; one per touched segment is at most 16.
  await Promise.all(Array.from({ length: 300 }, (_, i) => backend.putMessage(message(`m${i}`, 'alice', i + 1))));

  const written = kv.writes - before;
  assert.ok(written <= 16, `expected at most one write per segment, got ${written}`);
  assert.equal((await backend.loadMessages()).length, 300);
});

test('awaiting each write in turn still persists each one before the next', async () => {
  // The flip side of coalescing: a caller that waits is promised durability,
  // not batching. This is the property that keeps the DM ordering in
  // docs/MESSAGING.md §9 true — the plaintext is written before the ratchet
  // state, and the backend may not reorder them.
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();

  await backend.putChatMessages([{ id: 'plaintext', value: 'first' }]);
  const afterFirst = new FreenetBackend({ kv });
  await afterFirst.open();
  assert.deepEqual((await afterFirst.loadChatMessages()).map((r) => r.id), ['plaintext']);

  await backend.putChatSessions([{ id: 'ratchet', value: 'second' }]);
  const afterSecond = new FreenetBackend({ kv });
  await afterSecond.open();
  assert.deepEqual((await afterSecond.loadChatSessions()).map((r) => r.id), ['ratchet']);
});

test('a reload sees everything the last session stored', async () => {
  const kv = new FakeKv();
  const first = new FreenetBackend({ kv });
  await first.open();
  await first.putMessage(message('m1', 'alice'));
  await first.putBlob({ hash: 'h1', bytes: 3, lastUsed: 7 }, new Uint8Array([1, 2, 3]));
  await first.setMeta('settings', { images: 'always' });
  await first.putGroups([{ id: 'g1', name: 'a group' }]);
  first.close();

  const second = new FreenetBackend({ kv });
  await second.open();
  assert.deepEqual((await second.loadMessages()).map((e) => e.id), ['m1']);
  assert.deepEqual([...(await second.getBlob('h1'))], [1, 2, 3]);
  assert.deepEqual(await second.getMeta('settings'), { images: 'always' });
  assert.deepEqual((await second.loadGroups()).map((g) => g.id), ['g1']);
});

test('a segment with nothing left in it is removed rather than stored empty', async () => {
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();
  await backend.putMessage(message('only', 'alice'));
  assert.ok(kv.keys().some((k) => k.startsWith('t/msg/')));

  await backend.deleteAuthor('alice');
  assert.ok(!kv.keys().some((k) => k.startsWith('t/msg/')), `expected no message segments, got ${kv.keys()}`);
});

test('a record lands in the same segment every time, so it is never stored twice', async () => {
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();
  for (let i = 0; i < 50; i++) await backend.putMessage(message(`m${i}`, 'alice', i + 1));
  // Rewriting one record must not add a key.
  const keysBefore = kv.keys();
  await backend.putMessage({ id: 'm7', msg: { author: 'alice', seq: 8, text: 'edited' } });
  assert.deepEqual(kv.keys(), keysBefore);
  assert.equal((await backend.loadMessages()).length, 50);
});

test('records spread across the segments rather than piling into one', async () => {
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();
  await Promise.all(Array.from({ length: 200 }, (_, i) => backend.putMessage(message(`m${i}`, 'alice', i + 1))));
  const segments = kv.keys().filter((k) => k.startsWith('t/msg/')).length;
  // Not a distribution test — just that the hash is doing something. An
  // accidental constant would show up here as 1.
  assert.ok(segments >= 8, `expected the records to spread, got ${segments} segments`);
});

test('a CryptoKey survives being stored and read back', async () => {
  // The identity is kept in meta as CryptoKey objects, which IndexedDB stores
  // directly and a byte store cannot. If this round trip were lossy the app
  // would come back with no identity, which is the worst failure it has.
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();

  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  await backend.setMeta('identity', { signing: pair });

  const read = new FreenetBackend({ kv });
  await read.open();
  const back = await read.getMeta('identity');
  assert.ok(back.signing.privateKey instanceof CryptoKey);
  assert.equal(back.signing.privateKey.algorithm.name, 'Ed25519');
  assert.equal(back.signing.privateKey.type, 'private');
  assert.equal(back.signing.publicKey.type, 'public');

  // And it still signs: the bytes a restored key produces must verify under the
  // restored public half.
  const data = new TextEncoder().encode('a post');
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, back.signing.privateKey, data);
  assert.ok(await crypto.subtle.verify({ name: 'Ed25519' }, back.signing.publicKey, sig, data));
});

test('the other structured-clone types the app uses survive too', async () => {
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();
  await backend.setMeta('mixed', {
    bytes: new Uint8Array([1, 2, 3]),
    when: new Date(1700000000000),
    set: new Set(['a', 'b']),
    map: new Map([['k', 1]]),
  });
  const back = await backend.getMeta('mixed');
  assert.deepEqual([...back.bytes], [1, 2, 3]);
  assert.equal(back.when.getTime(), 1700000000000);
  assert.deepEqual([...back.set], ['a', 'b']);
  assert.deepEqual([...back.map], [['k', 1]]);
});

test('a value the store cannot hold is refused loudly, not flattened', async () => {
  const kv = new FakeKv();
  const backend = new FreenetBackend({ kv });
  await backend.open();
  await assert.rejects(() => backend.setMeta('bad', { n: 1n }), /BigInt/);
  const cycle = { self: null };
  cycle.self = cycle;
  await assert.rejects(() => backend.setMeta('bad', cycle), /cycle/);
});

test('a store written by a later format is refused rather than overwritten', async () => {
  const kv = new FakeKv();
  await kv.set('v', new TextEncoder().encode('99'));
  await assert.rejects(() => new FreenetBackend({ kv }).open(), /format 99/);
});

test('a segment belonging to a table this build does not know is left alone', async () => {
  // Forward compatibility in the direction that matters: an older build must
  // not delete a newer one's data just because it cannot read it.
  const kv = new FakeKv();
  await kv.set('t/future/0', new TextEncoder().encode('{}'));
  const backend = new FreenetBackend({ kv });
  await backend.open();
  await backend.putMessage(message('m1', 'alice'));
  assert.ok(kv.keys().includes('t/future/0'));
});

test('the container is recognised from the path the node serves it at', () => {
  const key = 'EoYYoW49HsRbYgrU74nn5H7aSdYkqfztSKoxenxZETGb'; // 32 bytes, base58
  assert.ok(inFreenetContainer(`/v1/contract/web/${key}/`));
  assert.equal(containerContractId(`/v1/contract/web/${key}/`)?.length, 32);
  assert.ok(!inFreenetContainer('/'));
  assert.ok(!inFreenetContainer('/index.html'));
  assert.ok(!inFreenetContainer('/v1/contract/web//'));
  assert.equal(containerContractId('/v1/contract/web/not-base58-0OIl/'), null);
});

test('two profiles in one store do not see each other', async () => {
  // A node serves one copy of the app, so `?profile=` cannot give a Freenet
  // build a separate database the way it does in a browser. Without the prefix
  // two profiles would share one identity, silently.
  const kv = new FakeKv();
  const alice = new FreenetBackend({ kv, prefix: 'alice/' });
  const bob = new FreenetBackend({ kv, prefix: 'bob/' });
  await alice.open();
  await bob.open();

  await alice.putMessage(message('m1', 'alice'));
  await alice.setMeta('identity', { who: 'alice' });
  await bob.putMessage(message('m2', 'bob'));
  await bob.setMeta('identity', { who: 'bob' });

  assert.deepEqual((await alice.loadMessages()).map((e) => e.id), ['m1']);
  assert.deepEqual((await bob.loadMessages()).map((e) => e.id), ['m2']);
  assert.deepEqual(await alice.getMeta('identity'), { who: 'alice' });
  assert.deepEqual(await bob.getMeta('identity'), { who: 'bob' });

  // And a reload of one does not pick up the other's segments.
  const again = new FreenetBackend({ kv, prefix: 'alice/' });
  await again.open();
  assert.deepEqual((await again.loadMessages()).map((e) => e.id), ['m1']);
});
