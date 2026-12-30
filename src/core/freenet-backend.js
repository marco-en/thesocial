// The storage backend for a Freenet build: the same interface IdbBackend and
// MemoryBackend implement, over a delegate's secret store (freenet-kv.js).
//
// # Why it is shaped like this
//
// The store's costs were measured, not guessed (docs/FREENET.md §9, and
// freenet/kvprobe re-runs the measurement):
//
//   a read                  ~0.3 ms
//   a write                 ~14 ms, almost regardless of size below 256 KiB
//   a 1 MiB write           ~65 ms      (≈ 14 ms + bytes ÷ 20 MB/s)
//   the value ceiling       16 MiB works, 32 MiB is refused
//   writes per delegate call 500 fit, 1,000 are killed mid-call
//
// So the thing to economise is the *number of secrets written*, which is the
// opposite of what IndexedDB wants. A record per secret would make posting cost
// 14 ms per record and a sync burst of 300 records cost four seconds; a single
// secret per table would make every small change rewrite the whole table.
//
// Hence: each table is cut into 16 segments by a hash of the record id, and a
// write marks a segment dirty rather than persisting immediately. Everything
// marked dirty in the same tick is written together, in one batch. A single
// post touches one segment and costs about one write; a burst touching
// everything costs sixteen, not three hundred.
//
// Durability is unchanged despite the batching: `await putMessage(...)` still
// resolves only once the bytes are in the store, because the promise it returns
// is the promise of the flush that carries it. What coalesces is concurrent
// writes, which the app already issues in groups.
//
// # What lives where
//
//   v                  the format version
//   m/<key>            one meta value per secret (identity, settings, marks)
//   b/<hash>           one blob's bytes; never loaded at startup
//   t/<table>/<n>      segment n of a table: a map from record id to record
//
// Blobs get a secret each because they are immutable and content-addressed, so
// a segment would be rewritten for nothing; and because they are the one thing
// here that is big. The app's own ceiling is a megabyte a blob (feed.js
// `LIMITS.manifestBytes`), comfortably inside the store's 16 MiB, so a blob is
// never split.
//
// Meta gets a secret each because those values are read individually and
// written rarely, and because the identity lives there: keeping it in its own
// secret means nothing else is rewritten when it changes, and a corrupted
// segment elsewhere cannot take it down.

import { MAX_VALUE_BYTES } from './freenet-kv.js';

/** Bumped only by a change that makes old bytes unreadable. */
const FORMAT = 1;

/**
 * Segments per table. Sixteen is a compromise between the two costs that pull
 * opposite ways: a write touching one record rewrites 1/16 of its table, and a
 * write touching every record costs 16 writes rather than one. At the measured
 * 14 ms a write, a burst is 224 ms and a single put about 16 ms.
 */
const SEGMENTS = 16;

/** Short codes, because every key is stored as bytes and read back on startup. */
const TABLES = Object.freeze({
  messages: 'msg',
  blobMeta: 'bmt',
  chatMessages: 'cms',
  chatSessions: 'css',
  groups: 'grp',
  groupChains: 'gch',
  strands: 'str',
});

/** FNV-1a over a key's UTF-16 code units: only needs to spread ids evenly. */
function segmentOf(id) {
  let h = 0x811c9dc5;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % SEGMENTS;
}

// --- values ---------------------------------------------------------------
//
// IndexedDB stores anything structured-cloneable, including the CryptoKey
// objects the identity is made of (identity.js keeps them as keys, not bytes,
// so that a non-extractable build would still work). A secret store holds only
// bytes, so values are JSON with the few non-JSON types the app actually uses
// tagged explicitly. Anything else throws rather than being silently flattened
// into `{}` — a backend that loses an identity quietly is worse than one that
// refuses to start.

const TAG = '__t';

async function encodeValue(value) {
  const seen = new WeakSet();
  const walk = async (v) => {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'bigint') throw new Error('the Freenet store cannot hold a BigInt');
      if (typeof v === 'function') throw new Error('the Freenet store cannot hold a function');
      return v;
    }
    if (seen.has(v)) throw new Error('the Freenet store cannot hold a cycle');
    seen.add(v);

    if (v instanceof Uint8Array) return { [TAG]: 'u8', b: [...v] };
    if (v instanceof ArrayBuffer) return { [TAG]: 'u8', b: [...new Uint8Array(v)] };
    if (v instanceof Date) return { [TAG]: 'date', t: v.getTime() };
    if (v instanceof Map) return { [TAG]: 'map', e: await Promise.all([...v].map(async ([k, x]) => [await walk(k), await walk(x)])) };
    if (v instanceof Set) return { [TAG]: 'set', e: await Promise.all([...v].map(walk)) };
    if (typeof CryptoKey !== 'undefined' && v instanceof CryptoKey) {
      // JWK carries the curve and which half this is, which is all that is
      // needed to import it again exactly as crypto.js would.
      return { [TAG]: 'key', jwk: await crypto.subtle.exportKey('jwk', v) };
    }
    // A CryptoKeyPair is a plain object with two CryptoKeys, so it falls
    // through to here and each half is tagged on its own.
    if (Array.isArray(v)) return Promise.all(v.map(walk));
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = await walk(x);
    return out;
  };
  return new TextEncoder().encode(JSON.stringify(await walk(value)));
}

async function decodeValue(bytes) {
  const walk = async (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return Promise.all(v.map(walk));
    switch (v[TAG]) {
      case 'u8':
        return Uint8Array.from(v.b);
      case 'date':
        return new Date(v.t);
      case 'map':
        return new Map(await Promise.all(v.e.map(async ([k, x]) => [await walk(k), await walk(x)])));
      case 'set':
        return new Set(await Promise.all(v.e.map(walk)));
      case 'key': {
        const { jwk } = v;
        const alg = { name: jwk.crv }; // Ed25519 and X25519 name themselves
        const usages = jwk.d ? (jwk.crv === 'Ed25519' ? ['sign'] : ['deriveBits']) : jwk.crv === 'Ed25519' ? ['verify'] : [];
        return crypto.subtle.importKey('jwk', jwk, alg, true, usages);
      }
      default: {
        const out = {};
        for (const [k, x] of Object.entries(v)) out[k] = await walk(x);
        return out;
      }
    }
  };
  return walk(JSON.parse(new TextDecoder().decode(bytes)));
}

export class FreenetBackend {
  /** @type {Map<string, Map<string, object>>} table name -> id -> record */
  #tables = new Map();
  #kv;
  #prefix;
  #dirty = new Set();
  #flushing = null;
  #queued = null;
  #open = false;

  /**
   * The store is injected rather than built here, for two reasons: the tests
   * drive this class against a fake one, and the real one
   * ([freenet-kv.js](freenet-kv.js)) pulls in Freenet's WebSocket SDK, which
   * the ordinary web build must not carry. bootstrap.js imports that module
   * dynamically, only inside a container.
   *
   * @param {object} options
   * @param {{ get, set, del, has, list, setMany, delMany, open?, close? }} options.kv
   * @param {string} [options.prefix] put in front of every key, to keep two
   *   profiles apart in the one store a node serves (bootstrap.js)
   */
  constructor({ kv, prefix = '' } = {}) {
    if (!kv) throw new Error('the Freenet backend needs a store to write to');
    this.#kv = kv;
    this.#prefix = prefix;
    for (const table of Object.keys(TABLES)) this.#tables.set(table, new Map());
  }

  get store() {
    return this.#kv;
  }

  /**
   * Connect, check the format, and load every table.
   *
   * Reads are cheap and writes are not, so startup reads all of the small
   * records at once and keeps them: that is what the interface asks for anyway
   * — every `load*` method returns a whole table — and it means the rest of the
   * session touches the store only to write. Blob bytes are the exception and
   * are never loaded here, as in IdbBackend.
   */
  async open() {
    if (this.#open) return;
    await this.#kv.open?.();

    const version = await this.#kv.get(`${this.#prefix}v`);
    if (version === null) {
      await this.#kv.set(`${this.#prefix}v`, new TextEncoder().encode(String(FORMAT)));
    } else {
      const found = Number(new TextDecoder().decode(version));
      if (found !== FORMAT) {
        // Refusing is right: this store holds an identity, and guessing at an
        // unknown layout risks writing over it.
        throw new Error(`this store was written in format ${found}, and this build reads format ${FORMAT}`);
      }
    }

    // Only the segments that exist, rather than 16 reads a table for tables
    // that were never written.
    const keys = await this.#kv.list(`${this.#prefix}t/`);
    const byTable = new Map(Object.entries(TABLES).map(([name, code]) => [code, name]));
    await Promise.all(
      keys.map(async (key) => {
        const parts = key.split('/');
        const code = parts[parts.length - 2];
        const table = byTable.get(code);
        if (!table) return; // a segment from a later format; left alone
        const bytes = await this.#kv.get(key);
        if (!bytes) return;
        const records = await decodeValue(bytes);
        const into = this.#tables.get(table);
        for (const [id, record] of Object.entries(records)) into.set(id, record);
      }),
    );

    this.#open = true;
  }

  // --- writing ------------------------------------------------------------

  /** The store key of the segment a record belongs to. */
  #segmentKey(table, id) {
    return `${this.#prefix}t/${TABLES[table]}/${segmentOf(id)}`;
  }

  /** Mark a record's segment dirty and return the promise of the write that carries it. */
  #touch(table, id) {
    this.#dirty.add(this.#segmentKey(table, id));
    return this.#flushSoon();
  }

  /**
   * Persist everything marked dirty, coalescing whatever is marked before the
   * next turn of the event loop into one batch.
   *
   * Awaiting puts one after another still costs a write each, which is correct:
   * the caller asked for each to be durable before the next. Issuing them
   * together — which is what the app does when it takes in a run of messages —
   * costs one batch.
   */
  #flushSoon() {
    return (this.#queued ??= (async () => {
      // Let an in-flight write finish first: a segment being written now may be
      // dirty again already, and the two writes must not interleave.
      await this.#flushing?.catch(() => {});
      // Give the rest of this tick a chance to mark more.
      await Promise.resolve();
      this.#queued = null;
      this.#flushing = this.#write();
      try {
        await this.#flushing;
      } finally {
        this.#flushing = null;
      }
    })());
  }

  async #write() {
    const segments = [...this.#dirty];
    this.#dirty.clear();
    if (segments.length === 0) return;

    const byTable = new Map(Object.entries(TABLES).map(([name, code]) => [code, name]));
    const writes = [];
    const deletes = [];

    for (const key of segments) {
      // From the end: a profile prefix contains a '/' of its own.
      const parts = key.split('/');
      const index = parts[parts.length - 1];
      const code = parts[parts.length - 2];
      const records = this.#tables.get(byTable.get(code));
      const slice = {};
      let count = 0;
      for (const [id, record] of records) {
        if (segmentOf(id) !== Number(index)) continue;
        slice[id] = record;
        count++;
      }
      if (count === 0) {
        // Everything in this segment was deleted. Removing the secret keeps the
        // key count down and makes `list` on startup cheaper.
        deletes.push(key);
        continue;
      }
      const bytes = await encodeValue(slice);
      if (bytes.length > MAX_VALUE_BYTES) {
        throw new Error(`${key} is ${bytes.length} bytes, past the store's ${MAX_VALUE_BYTES}-byte ceiling`);
      }
      writes.push([key, bytes]);
    }

    // Writes before deletes: an interrupted flush should leave data behind
    // rather than lose it.
    if (writes.length) await this.#kv.setMany(writes);
    if (deletes.length) await this.#kv.delMany(deletes);
  }

  // --- the interface ------------------------------------------------------

  async loadMessages() {
    return [...this.#tables.get('messages').values()].map((entry) => structuredClone(entry));
  }

  async putMessage(entry) {
    // Copy, as IndexedDB would, so later mutation of the caller's object cannot
    // leak into what is stored.
    this.#tables.get('messages').set(entry.id, structuredClone(entry));
    await this.#touch('messages', entry.id);
  }

  async deleteAuthor(author) {
    const messages = this.#tables.get('messages');
    const gone = [];
    for (const [id, entry] of messages) if (entry.msg.author === author) gone.push(id);
    if (!gone.length) return;
    for (const id of gone) messages.delete(id);
    for (const id of gone) this.#dirty.add(this.#segmentKey('messages', id));
    await this.#flushSoon();
  }

  async getMeta(key) {
    const bytes = await this.#kv.get(`${this.#prefix}m/${key}`);
    return bytes === null ? undefined : decodeValue(bytes);
  }

  async setMeta(key, value) {
    await this.#kv.set(`${this.#prefix}m/${key}`, await encodeValue(value));
  }

  async loadBlobMeta() {
    return [...this.#tables.get('blobMeta').values()].map((meta) => ({ ...meta }));
  }

  async getBlob(hash) {
    const bytes = await this.#kv.get(`${this.#prefix}b/${hash}`);
    return bytes === null ? undefined : bytes;
  }

  async putBlob(meta, bytes) {
    // The bytes first: metadata naming a blob that is not there is what the
    // eviction classes in blobs.js treat as a cache miss, while a blob with no
    // metadata is invisible and would never be evicted.
    await this.#kv.set(`${this.#prefix}b/${meta.hash}`, bytes);
    this.#tables.get('blobMeta').set(meta.hash, { ...meta });
    await this.#touch('blobMeta', meta.hash);
  }

  async putBlobMeta(meta) {
    // Only for a blob that is actually here, as IdbBackend and MemoryBackend
    // both have it: this is the "touch its last use" path, not an insert.
    const table = this.#tables.get('blobMeta');
    if (!table.has(meta.hash)) {
      if (!(await this.#kv.has(`${this.#prefix}b/${meta.hash}`))) return;
    }
    table.set(meta.hash, { ...meta });
    await this.#touch('blobMeta', meta.hash);
  }

  async deleteBlobs(hashes) {
    const list = [...hashes];
    if (!list.length) return;
    const table = this.#tables.get('blobMeta');
    for (const hash of list) {
      table.delete(hash);
      this.#dirty.add(this.#segmentKey('blobMeta', hash));
    }
    await this.#flushSoon();
    await this.#kv.delMany(list.map((hash) => `${this.#prefix}b/${hash}`));
  }

  async loadChatMessages() {
    return [...this.#tables.get('chatMessages').values()].map((record) => structuredClone(record));
  }

  async putChatMessages(records) {
    const table = this.#tables.get('chatMessages');
    for (const record of records) {
      table.set(record.id, structuredClone(record));
      this.#dirty.add(this.#segmentKey('chatMessages', record.id));
    }
    await this.#flushSoon();
  }

  async deleteChatMessages(ids) {
    await this.#deleteFrom('chatMessages', ids);
  }

  async loadChatSessions() {
    return [...this.#tables.get('chatSessions').values()].map((record) => structuredClone(record));
  }

  async putChatSessions(records) {
    await this.#putInto('chatSessions', records);
  }

  async deleteChatSessions(ids) {
    await this.#deleteFrom('chatSessions', ids);
  }

  async loadGroups() {
    return [...this.#tables.get('groups').values()].map((record) => structuredClone(record));
  }

  async putGroups(records) {
    await this.#putInto('groups', records);
  }

  async deleteGroups(ids) {
    await this.#deleteFrom('groups', ids);
  }

  async loadGroupChains() {
    return [...this.#tables.get('groupChains').values()].map((record) => structuredClone(record));
  }

  async putGroupChains(records) {
    await this.#putInto('groupChains', records);
  }

  async deleteGroupChains(ids) {
    await this.#deleteFrom('groupChains', ids);
  }

  async loadStrands() {
    return [...this.#tables.get('strands').values()].map((entry) => structuredClone(entry));
  }

  async loadStrand(author) {
    return (await this.loadStrands()).filter((entry) => entry.msg.author === author).sort((a, b) => a.msg.seq - b.msg.seq);
  }

  async putStrandMessage(entry) {
    this.#tables.get('strands').set(entry.id, structuredClone(entry));
    await this.#touch('strands', entry.id);
  }

  async deleteStrand(author) {
    const strands = this.#tables.get('strands');
    const gone = [];
    for (const [id, entry] of strands) if (entry.msg.author === author) gone.push(id);
    if (!gone.length) return;
    for (const id of gone) strands.delete(id);
    for (const id of gone) this.#dirty.add(this.#segmentKey('strands', id));
    await this.#flushSoon();
  }

  async #putInto(table, records) {
    const into = this.#tables.get(table);
    let any = false;
    for (const record of records) {
      into.set(record.id, structuredClone(record));
      this.#dirty.add(this.#segmentKey(table, record.id));
      any = true;
    }
    if (any) await this.#flushSoon();
  }

  async #deleteFrom(table, ids) {
    const from = this.#tables.get(table);
    let any = false;
    for (const id of ids) {
      if (!from.delete(id)) continue;
      this.#dirty.add(this.#segmentKey(table, id));
      any = true;
    }
    if (any) await this.#flushSoon();
  }

  close() {
    this.#open = false;
    this.#kv.close?.();
  }
}
