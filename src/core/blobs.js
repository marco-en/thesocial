// Content-addressed storage for image blobs (docs/DESIGN.md §9).
//
// A blob's id is the base64url SHA-256 of its bytes, checked on every put, so
// whatever a peer sends either matches a hash some signed post committed to or
// is refused.
//
// Two ceilings, because one was not enough. `cacheBytes` bounds the blobs
// `keep(hash)` does not protect — a cache of what strangers posted. But the
// kept ones (your own images and those of the people you follow) used to be
// filtered out before the cache was measured, so nothing bounded them at all:
// follow two hundred people who post pictures and this store grows without
// limit. IndexedDB's quota is per origin and shared with `messages`,
// `chatSessions` and `groupChains`, so that growth does not stop at missing
// images — it eventually fails the writes that forward secrecy depends on
// (DESIGN.md §9). `totalBytes` is therefore a ceiling on *everything* here.
//
// Eviction order, least recently used first within each step:
//   1. unprotected blobs, down to `cacheBytes` — and further if that is what
//      it takes to fit `totalBytes`. A peer can always serve these again.
//   2. kept blobs, only once step 1 has run out and only those `mine(hash)`
//      does not claim: a followed author's image can be fetched again, so it
//      is spendable; one of your own may have no other holder anywhere, and a
//      DM attachment definitely has none. Those are never evicted, and are the
//      one thing here that can still outgrow the ceiling.
//
// `keepRoom()` reports what is left under `totalBytes` for new kept blobs, so
// background prefetching can stop before it fills the store rather than
// racing eviction for the same bytes (src/net/media.js).
//
// Events: 'blob' (hash) when a blob is added.

import { Emitter } from './emitter.js';
import { hashB64url } from './crypto.js';

export const DEFAULT_CACHE_BYTES = 100 * 1024 * 1024;
// Room for roughly four times the cache in images we keep for good, and still
// clear of the ~1 GB a persisted origin gets in the stingiest browser, so the
// stores that carry messages and ratchet state always have somewhere to go.
export const DEFAULT_TOTAL_BYTES = 512 * 1024 * 1024;
const TOUCH_PERSIST_MS = 10 * 60_000; // lastUsed is written back at most this often per blob
const PRUNE_DELAY_MS = 2_000;

export class BlobStore extends Emitter {
  #backend;
  #cacheBytes;
  #totalBytes;
  #keep;
  #mine;
  #pinned = new Set(); // hashes kept for this session whatever keep() says
  #meta = new Map(); // hash -> { hash, bytes, lastUsed, stored }  (stored: lastUsed as persisted)
  #pruneTimer = null;
  #pruning = null;

  /**
   * @param {object}   backend
   * @param {object}   [options]
   * @param {number}   [options.cacheBytes]  room for blobs that keep() doesn't protect
   * @param {number}   [options.totalBytes]  ceiling on every blob held, kept ones included
   * @param {Function} [options.keep]        (hash) => true for blobs evicted only as a last resort
   * @param {Function} [options.mine]        (hash) => true for blobs nothing may evict
   */
  constructor(backend, {
    cacheBytes = DEFAULT_CACHE_BYTES,
    totalBytes = DEFAULT_TOTAL_BYTES,
    keep = () => false,
    mine = () => false,
  } = {}) {
    super();
    this.#backend = backend;
    this.#cacheBytes = cacheBytes;
    this.#totalBytes = totalBytes;
    this.#keep = keep;
    this.#mine = mine;
  }

  async open() {
    for (const meta of await this.#backend.loadBlobMeta()) {
      this.#meta.set(meta.hash, { ...meta, stored: meta.lastUsed });
    }
    return this;
  }

  /**
   * @param {Function} keep   (hash) => true for blobs evicted only as a last resort
   * @param {Function} [mine] (hash) => true for blobs nothing may evict
   */
  setKeep(keep, mine = null) {
    this.#keep = keep;
    if (mine) this.#mine = mine;
  }

  /**
   * Never evict these blobs during this session, whatever keep() says. A
   * restore pins the images it brings: they become "your own" only once the
   * page reloads with the restored identity.
   */
  pin(hashes) {
    for (const hash of hashes) this.#pinned.add(hash);
  }

  /**
   * Delete these blobs now, whatever keep() says: the posts that referenced
   * them are gone (a blocked person's purged log, DESIGN.md §7.3). Returns the
   * hashes that were actually held.
   */
  async forget(hashes) {
    const held = hashes.filter((hash) => this.#meta.has(hash));
    if (!held.length) return [];
    await this.#backend.deleteBlobs(held);
    for (const hash of held) {
      this.#meta.delete(hash);
      this.#pinned.delete(hash);
    }
    return held;
  }

  #kept(hash) {
    return this.#pinned.has(hash) || this.#keep(hash);
  }

  /** Pinned blobs are this session's own: a restore's images have no other holder either. */
  #own(hash) {
    return this.#pinned.has(hash) || this.#mine(hash);
  }

  has(hash) {
    return this.#meta.has(hash);
  }

  /** Bytes held: { total, cached } (cached = not protected by keep()). */
  usage() {
    let total = 0;
    let cached = 0;
    for (const meta of this.#meta.values()) {
      total += meta.bytes;
      if (!this.#kept(meta.hash)) cached += meta.bytes;
    }
    return { total, cached };
  }

  /**
   * Bytes still available under `totalBytes` for blobs we would keep, counting
   * the cache as reclaimable because eviction spends it first. Never negative.
   * Background prefetching asks before queueing, so that it stops at the
   * ceiling instead of downloading what prune would immediately throw away.
   */
  keepRoom() {
    let kept = 0;
    for (const meta of this.#meta.values()) if (this.#kept(meta.hash)) kept += meta.bytes;
    return Math.max(0, this.#totalBytes - kept);
  }

  /** The blob's bytes (Uint8Array), or null. Marks it as used unless touch is false. */
  async get(hash, { touch = true } = {}) {
    const meta = this.#meta.get(hash);
    if (!meta) return null;
    const bytes = await this.#backend.getBlob(hash);
    if (!bytes) {
      this.#meta.delete(hash); // lost behind our back (e.g. storage cleared)
      return null;
    }
    if (touch) {
      meta.lastUsed = Date.now();
      if (meta.lastUsed - meta.stored > TOUCH_PERSIST_MS) {
        meta.stored = meta.lastUsed;
        this.#backend.putBlobMeta(this.#record(meta)).catch(() => {});
      }
    }
    return bytes;
  }

  /**
   * Store `bytes` under `hash` if they hash to it. Returns true if stored (or
   * already held), false if the bytes don't match the hash.
   */
  async put(hash, bytes) {
    if (this.#meta.has(hash)) return true;
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if ((await hashB64url(data)) !== hash) return false;
    if (this.#meta.has(hash)) return true;
    const now = Date.now();
    const meta = { hash, bytes: data.length, lastUsed: now, stored: now };
    await this.#backend.putBlob(this.#record(meta), data);
    this.#meta.set(hash, meta);
    this.emit('blob', hash);
    this.#schedulePrune();
    return true;
  }

  /**
   * Evict until the cache fits `cacheBytes` and everything fits `totalBytes`,
   * least recently used first, unprotected blobs before kept ones and never
   * our own. Returns the hashes removed.
   */
  prune() {
    this.#pruning ??= this.#prune().finally(() => (this.#pruning = null));
    return this.#pruning;
  }

  async #prune() {
    clearTimeout(this.#pruneTimer);
    this.#pruneTimer = null;
    const oldestFirst = (a, b) => a.lastUsed - b.lastUsed;
    const metas = [...this.#meta.values()];
    let total = metas.reduce((n, meta) => n + meta.bytes, 0);
    const cached = metas.filter((meta) => !this.#kept(meta.hash)).sort(oldestFirst);
    let cacheSize = cached.reduce((n, meta) => n + meta.bytes, 0);
    const removed = [];

    // Step 1: the cache, which peers can serve again. Past `cacheBytes`, and
    // past that again if the whole store is over its ceiling.
    for (const meta of cached) {
      if (cacheSize <= this.#cacheBytes && total <= this.#totalBytes) break;
      cacheSize -= meta.bytes;
      total -= meta.bytes;
      removed.push(meta.hash);
    }

    // Step 2: kept blobs, last and only to fit the ceiling. Ours are exempt,
    // so a store made only of those stays over it — nothing here can fix that
    // without losing a picture that exists nowhere else.
    if (total > this.#totalBytes) {
      const spendable = metas
        .filter((meta) => this.#kept(meta.hash) && !this.#own(meta.hash))
        .sort(oldestFirst);
      for (const meta of spendable) {
        if (total <= this.#totalBytes) break;
        total -= meta.bytes;
        removed.push(meta.hash);
      }
    }

    if (!removed.length) return [];
    await this.#backend.deleteBlobs(removed);
    for (const hash of removed) this.#meta.delete(hash);
    return removed;
  }

  #schedulePrune() {
    if (this.#pruneTimer) return;
    this.#pruneTimer = setTimeout(() => this.prune().catch(() => {}), PRUNE_DELAY_MS);
    this.#pruneTimer.unref?.(); // Node: don't keep a test run alive
  }

  #record({ hash, bytes, lastUsed }) {
    return { hash, bytes, lastUsed };
  }

  close() {
    clearTimeout(this.#pruneTimer);
  }
}
