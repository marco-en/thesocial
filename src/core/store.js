// The store holds every replicated log: validated messages persisted through a
// backend (IndexedDB in browsers, memory in tests), plus an in-memory index.
//
// Writes are serialized through one queue so a log never gets two messages
// with the same seq (which would fork it).
//
// Entries are { id, msg, receivedAt }. receivedAt is local (unsigned): when this
// store first saw the message. Views cap the author-claimed ts with it, so a
// future-dated message can't pin itself to the top of a feed.
//
// Events:
//   'message' (entry, { local })  a message was appended; local = published here
//   'purged'  (author, count)     a whole log was dropped (blocking, §7.3)

import { Emitter } from './emitter.js';
import { createMessage, verifyMessage } from './feed.js';

/**
 * Result of ingesting one message:
 *   added      validated and appended                 { entry }
 *   duplicate  already have it
 *   conflict   same author and seq (or prev) as a message we hold, different
 *              content: a forked log, or a forgery
 *   gap        seq is ahead of what we hold           { have }  (our latest seq)
 *   invalid    failed validation                      { reason }
 *   refused    a log this device will not carry (blocking, DESIGN.md §7.3):
 *              nothing is stored, nothing is asked for, nothing is forwarded
 */
export class Store extends Emitter {
  #backend;
  #feeds = new Map(); // author -> entries, index = seq - 1
  #byId = new Map(); // id -> entry
  #queue = Promise.resolve();
  #refuse = () => false;
  #version = 0;

  constructor(backend) {
    super();
    this.#backend = backend;
  }

  async open() {
    const rows = await this.#backend.loadMessages();
    rows.sort((a, b) => (a.msg.author < b.msg.author ? -1 : a.msg.author > b.msg.author ? 1 : a.msg.seq - b.msg.seq));
    for (const entry of rows) {
      // Rows were validated before they were written; only check continuity.
      const feed = this.#feeds.get(entry.msg.author);
      if (entry.msg.seq === (feed?.length ?? 0) + 1) this.#index(entry);
    }
  }

  // ------------------------------------------------------------ reads

  get size() {
    return this.#byId.size;
  }

  /**
   * Counts every change to what is indexed, purges included. `size` alone used
   * to stand for the store's content because a store only ever grew; purging
   * (§7.3) ended that, and a shrunk store can reach a size it held before, so
   * anything memoizing on the content keys off this instead.
   */
  get version() {
    return this.#version;
  }

  get(id) {
    return this.#byId.get(id);
  }

  authors() {
    return [...this.#feeds.keys()];
  }

  /** { seq, id } of an author's last message, or null. */
  latest(author) {
    const feed = this.#feeds.get(author);
    if (!feed?.length) return null;
    const last = feed[feed.length - 1];
    return { seq: last.msg.seq, id: last.id };
  }

  /** { author: latestSeq } for every log held. */
  clock() {
    const clock = {};
    for (const [author, feed] of this.#feeds) clock[author] = feed.length;
    return clock;
  }

  /** An author's entries in order, optionally only those with seq > afterSeq. */
  entries(author, afterSeq = 0) {
    return (this.#feeds.get(author) ?? []).slice(Math.max(0, afterSeq));
  }

  // ------------------------------------------------------------ writes

  /** Create, sign and append a message to the log `identity` writes (identity.author). */
  publish(identity, type, body, options) {
    return this.#serial(async () => {
      const entry = { ...(await createMessage(identity, this.latest(identity.author), type, body, options)), receivedAt: Date.now() };
      await this.#backend.putMessage(entry);
      this.#index(entry);
      this.emit('message', entry, { local: true });
      return entry;
    });
  }

  /**
   * Logs this device will not carry: `(author) => boolean`, asked before
   * anything else about an incoming message (DESIGN.md §7.3). A refused
   * message is not stored, not answered with a `want`, and not forwarded, so
   * `have` stays true to what we will serve.
   */
  setRefuse(predicate) {
    this.#refuse = typeof predicate === 'function' ? predicate : () => false;
  }

  /**
   * Forget a whole log, here and in the backend: what blocking does (§7.3).
   * Resolves to how many messages went. The log is left as if this device had
   * never held it, so unblocking re-fetches it from seq 1 rather than resuming.
   */
  purge(author) {
    return this.#serial(async () => {
      const feed = this.#feeds.get(author);
      if (!feed) return 0;
      this.#feeds.delete(author);
      for (const entry of feed) this.#byId.delete(entry.id);
      this.#version++;
      await this.#backend.deleteAuthor(author);
      this.emit('purged', author, feed.length);
      return feed.length;
    });
  }

  /** Validate and append a message received from a peer. */
  ingest(msg) {
    return this.#serial(() => this.#ingest(msg));
  }

  /** Ingest many messages, ordered by author and seq so logs grow in order. */
  ingestMany(msgs) {
    const sorted = [...msgs].sort((a, b) => {
      const aa = String(a?.author);
      const ba = String(b?.author);
      return aa < ba ? -1 : aa > ba ? 1 : (Number(a?.seq) || 0) - (Number(b?.seq) || 0);
    });
    return this.#serial(async () => {
      const results = [];
      for (const msg of sorted) results.push(await this.#ingest(msg));
      return results;
    });
  }

  // ------------------------------------------------------------ internals

  async #ingest(msg) {
    const author = msg?.author;
    if (typeof author !== 'string' || !Number.isInteger(msg.seq) || msg.seq < 1) {
      return { status: 'invalid', author, reason: 'malformed' };
    }
    // Before anything else, so a purged log is not mistaken for a gap and
    // asked for again (§7.3).
    if (this.#refuse(author)) return { status: 'refused', author };
    const feed = this.#feeds.get(author) ?? [];
    if (msg.seq <= feed.length) {
      // Ed25519 signatures are deterministic, so equal content means an equal sig.
      const status = feed[msg.seq - 1].msg.sig === msg.sig ? 'duplicate' : 'conflict';
      return { status, author };
    }
    if (msg.seq > feed.length + 1) return { status: 'gap', author, have: feed.length };

    const result = await verifyMessage(msg);
    if (!result.ok) return { status: 'invalid', author, reason: result.reason };
    const prev = feed.length ? feed[feed.length - 1].id : null;
    if (msg.prev !== prev) return { status: 'conflict', author };

    const entry = { id: result.id, msg, receivedAt: Date.now() };
    await this.#backend.putMessage(entry);
    this.#index(entry);
    this.emit('message', entry, { local: false });
    return { status: 'added', author, entry };
  }

  #index(entry) {
    let feed = this.#feeds.get(entry.msg.author);
    if (!feed) this.#feeds.set(entry.msg.author, (feed = []));
    feed.push(entry);
    this.#byId.set(entry.id, entry);
    this.#version++;
  }

  #serial(task) {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => {});
    return run;
  }
}
