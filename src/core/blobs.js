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
// Within each of those two steps, **video goes before images** (`video(hash)`,
// DESIGN.md §9), which makes four classes out of two: unprotected video,
// unprotected images, others' kept video, others' kept images, and never one's
// own. A minute of 720p is about 10 MB against an image's 200 KB, so left in one
// class video does not compete with images for the ceiling, it takes it — fifty
// clips crowd out some 2 500 pictures, and the pictures are what the feed is
// mostly made of. Video is also the cheaper thing to lose: its segments are
// fetched when somebody presses play, not scrolled past, so one evicted costs a
// wait that was going to happen anyway, where an evicted image costs a hole in a
// card that was already on screen.
//
// `keepRoom()` reports what is left under `totalBytes` for new kept blobs, so
// background prefetching can stop before it fills the store rather than
// racing eviction for the same bytes (src/net/media.js).
//
// Both ceilings are a share of what the browser actually granted, read from
// `navigator.storage.estimate()` at open and refreshed occasionally
// (`ceilingsFor`). They used to be fixed constants, which was wrong in both
// directions: an origin granted 20 GB held 512 MB of images for no reason,
// and one granted 600 MB — which a browser low on disk will do — kept a
// ceiling it could not honour, so the stores carrying messages and ratchet
// state were squeezed by exactly the growth the ceiling exists to stop. The
// constants remain as the fallback for a browser that reports no quota, and
// `RESERVE_BYTES` is what is never spent on blobs whatever the quota says.
//
// `pressure()` is what the interface shows: 'ok', 'evicting' (kept images are
// being spent to stay under the ceiling — recoverable, since peers can serve
// them again) or 'full' (blobs nothing may evict are over it by themselves,
// which nothing here can fix without losing a picture that exists nowhere
// else). DESIGN.md §9.
//
// Events: 'blob' (hash) when a blob is added; 'pressure' (level) when
// `pressure()` changes.

import { Emitter } from './emitter.js';
import { hashB64url } from './crypto.js';

export const DEFAULT_CACHE_BYTES = 100 * 1024 * 1024;
// Room for roughly four times the cache in images we keep for good, and still
// clear of the ~1 GB a persisted origin gets in the stingiest browser, so the
// stores that carry messages and ratchet state always have somewhere to go.
export const DEFAULT_TOTAL_BYTES = 512 * 1024 * 1024;

// How the ceilings follow the granted quota.
export const QUOTA_SHARE = 0.5; // blobs may take half of it, no more
export const RESERVE_BYTES = 64 * 1024 * 1024; // never spent on blobs: messages, ratchet state, the build
export const MIN_TOTAL_BYTES = 64 * 1024 * 1024; // below this images barely work; asked for even on a small quota
export const MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024; // above this, startup and eviction cost more than the images are worth
// Keeps the proportion the two constants above were chosen with, so a cache of
// strangers' images stays about a fifth of everything held.
export const CACHE_SHARE = DEFAULT_CACHE_BYTES / DEFAULT_TOTAL_BYTES;

const TOUCH_PERSIST_MS = 10 * 60_000; // lastUsed is written back at most this often per blob
const PRUNE_DELAY_MS = 2_000;
const QUOTA_REFRESH_MS = 10 * 60_000; // the quota moves as the disk fills; re-read it at most this often

/** `navigator.storage.estimate()` where there is one, and nothing in Node. */
const defaultEstimate = () => globalThis.navigator?.storage?.estimate?.() ?? null;

/**
 * The ceilings for a granted `quota`, in bytes: half of it for blobs, never
 * less than `MIN_TOTAL_BYTES`, never more than `MAX_TOTAL_BYTES`, and never so
 * much that `RESERVE_BYTES` is not left for everything else. A quota too small
 * to leave the reserve gives 0 — hold nothing but what cannot be evicted,
 * which is the honest answer rather than a ceiling that cannot be met.
 *
 * With the ~1 GB a persisted origin gets in the stingiest browser this returns
 * the two constants above, which is where they came from.
 */
export function ceilingsFor(quota) {
  if (!Number.isFinite(quota) || quota <= 0) {
    return { cacheBytes: DEFAULT_CACHE_BYTES, totalBytes: DEFAULT_TOTAL_BYTES };
  }
  const totalBytes = Math.max(
    0,
    Math.min(Math.max(Math.round(quota * QUOTA_SHARE), MIN_TOTAL_BYTES), MAX_TOTAL_BYTES, quota - RESERVE_BYTES),
  );
  return { totalBytes, cacheBytes: Math.round(totalBytes * CACHE_SHARE) };
}

export class BlobStore extends Emitter {
  #backend;
  #cacheBytes;
  #totalBytes;
  #keep;
  #mine;
  #video;
  #pinned = new Set(); // hashes kept for this session whatever keep() says
  #meta = new Map(); // hash -> { hash, bytes, lastUsed, stored }  (stored: lastUsed as persisted)
  #pruneTimer = null;
  #pruning = null;
  #estimate;
  #fromQuota; // false when the caller fixed the ceilings itself (tests, and anything that must not move)
  #quota = null; // what the browser granted the origin, as last read
  #originUsage = null; // what the origin holds in all, blobs and everything else
  #quotaReadAt = 0;
  #pressure = 'ok';
  #bytesHeld = 0; // the sum of #meta's bytes, kept current so pressure costs nothing to check

  /**
   * @param {object}   backend
   * @param {object}   [options]
   * @param {number}   [options.cacheBytes]  room for blobs that keep() doesn't protect; omit to follow the quota
   * @param {number}   [options.totalBytes]  ceiling on every blob held, kept ones included; omit to follow the quota
   * @param {Function} [options.keep]        (hash) => true for blobs evicted only as a last resort
   * @param {Function} [options.mine]        (hash) => true for blobs nothing may evict
   * @param {Function} [options.video]       (hash) => true for part of a video: evicted before an image
   * @param {Function} [options.estimate]    () => Promise<{ quota, usage }>, for tests
   */
  constructor(backend, {
    cacheBytes = null,
    totalBytes = null,
    keep = () => false,
    mine = () => false,
    video = () => false,
    estimate = defaultEstimate,
  } = {}) {
    super();
    this.#backend = backend;
    this.#cacheBytes = cacheBytes ?? DEFAULT_CACHE_BYTES;
    this.#totalBytes = totalBytes ?? DEFAULT_TOTAL_BYTES;
    // Giving either one pins both: a caller that says how much room there is
    // means it, and a test that fixes a ceiling must not have it moved by
    // whatever the machine running the test happens to have granted.
    this.#fromQuota = cacheBytes == null && totalBytes == null;
    this.#keep = keep;
    this.#mine = mine;
    this.#video = video;
    this.#estimate = estimate;
  }

  async open() {
    for (const meta of await this.#backend.loadBlobMeta()) {
      this.#meta.set(meta.hash, { ...meta, stored: meta.lastUsed });
      this.#bytesHeld += meta.bytes;
    }
    await this.refreshQuota();
    return this;
  }

  /**
   * Re-read the granted quota and move the ceilings with it. Called at open
   * and, at most every `QUOTA_REFRESH_MS`, before a prune — the quota shrinks
   * as the disk fills, and a ceiling set once at startup would then be one the
   * browser no longer honours. Never throws: a browser that refuses to
   * estimate leaves the constants in place.
   */
  async refreshQuota() {
    this.#quotaReadAt = Date.now();
    let estimate = null;
    try {
      estimate = await this.#estimate();
    } catch {
      estimate = null; // asked and refused: keep whatever we had
    }
    if (estimate && Number.isFinite(estimate.quota)) this.#quota = estimate.quota;
    this.#originUsage = estimate && Number.isFinite(estimate.usage) ? estimate.usage : null;
    if (this.#fromQuota && this.#quota !== null) {
      const { cacheBytes, totalBytes } = ceilingsFor(this.#quota);
      const moved = cacheBytes !== this.#cacheBytes || totalBytes !== this.#totalBytes;
      this.#cacheBytes = cacheBytes;
      this.#totalBytes = totalBytes;
      // So that anything showing the ceiling is told when it moves, which
      // 'pressure' does not cover: the quota can change without the level
      // changing with it.
      if (moved) this.emit('limits', this.limits());
    }
    this.#checkPressure();
  }

  /**
   * The ceilings in force and what the browser said about the origin:
   * { cacheBytes, totalBytes, quota, originUsage, fromQuota }. `quota` and
   * `originUsage` are null where the browser does not report them.
   */
  limits() {
    return {
      cacheBytes: this.#cacheBytes,
      totalBytes: this.#totalBytes,
      quota: this.#quota,
      originUsage: this.#originUsage,
      fromQuota: this.#fromQuota,
    };
  }

  /**
   * 'ok' | 'evicting' | 'full' — what the interface tells the reader (§9).
   *
   *   evicting  kept images are at the ceiling, so the oldest of a followed
   *             author's are being spent to make room. Normal operation, and
   *             recoverable: a peer can serve them again.
   *   full      blobs nothing may evict — your own images, DM attachments —
   *             are over the ceiling by themselves. Eviction has nothing left
   *             to take, so this is the one state the store cannot leave on
   *             its own.
   */
  pressure() {
    const { kept, own } = this.usage();
    if (own >= this.#totalBytes) return 'full';
    if (kept >= this.#totalBytes) return 'evicting';
    return 'ok';
  }

  #checkPressure() {
    // `pressure()` asks keep() and mine() about every blob held, and this runs
    // on every put — so the running total settles the common case first:
    // own ≤ kept ≤ total, so nothing can be at the ceiling while the whole
    // store is under it.
    const level = this.#bytesHeld < this.#totalBytes ? 'ok' : this.pressure();
    if (level === this.#pressure) return;
    this.#pressure = level;
    this.emit('pressure', level);
  }

  /**
   * @param {Function} keep    (hash) => true for blobs evicted only as a last resort
   * @param {Function} [mine]  (hash) => true for blobs nothing may evict
   * @param {Function} [video] (hash) => true for part of a video: evicted before an image
   */
  setKeep(keep, mine = null, video = null) {
    this.#keep = keep;
    if (mine) this.#mine = mine;
    if (video) this.#video = video;
    this.#checkPressure(); // what counts as kept, and as ours, just changed
  }

  /**
   * Never evict these blobs during this session, whatever keep() says. A
   * restore pins the images it brings: they become "your own" only once the
   * page reloads with the restored identity.
   */
  pin(hashes) {
    for (const hash of hashes) this.#pinned.add(hash);
    this.#checkPressure(); // pinned blobs are ours, and ours are what can fill the store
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
      this.#bytesHeld -= this.#meta.get(hash).bytes;
      this.#meta.delete(hash);
      this.#pinned.delete(hash);
    }
    this.#checkPressure();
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

  /**
   * Bytes held: { total, cached, kept, own } — `cached` is what keep() does
   * not protect, `kept` the rest, and `own` the part of `kept` that nothing
   * may evict. `cached + kept === total`.
   */
  usage() {
    let cached = 0;
    let own = 0;
    for (const meta of this.#meta.values()) {
      if (!this.#kept(meta.hash)) cached += meta.bytes;
      else if (this.#own(meta.hash)) own += meta.bytes;
    }
    // One source of truth for the total, so the cheap gate in #checkPressure
    // and the breakdown here can never disagree.
    const total = this.#bytesHeld;
    return { total, cached, kept: total - cached, own };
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

  /**
   * Bytes still available under `cacheBytes` for blobs nothing keeps, as
   * `keepRoom()` is for the ones it does. Prefetching the body of a video
   * spends the cache rather than the kept space — only its opening is kept
   * (§7.4) — so this is the bound that stops that setting from queueing every
   * clip of everyone followed.
   */
  cacheRoom() {
    let cached = 0;
    for (const meta of this.#meta.values()) if (!this.#kept(meta.hash)) cached += meta.bytes;
    return Math.max(0, this.#cacheBytes - cached);
  }

  /** The blob's bytes (Uint8Array), or null. Marks it as used unless touch is false. */
  async get(hash, { touch = true } = {}) {
    const meta = this.#meta.get(hash);
    if (!meta) return null;
    const bytes = await this.#backend.getBlob(hash);
    if (!bytes) {
      // Lost behind our back (e.g. storage cleared): forget it here too, or
      // the running total would count bytes that are not there.
      this.#bytesHeld -= meta.bytes;
      this.#meta.delete(hash);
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
    this.#bytesHeld += meta.bytes;
    this.emit('blob', hash);
    this.#checkPressure();
    this.#schedulePrune();
    return true;
  }

  /**
   * Evict until the cache fits `cacheBytes` and everything fits `totalBytes`,
   * least recently used first, unprotected blobs before kept ones, video before
   * images and never our own. Returns the hashes removed.
   */
  prune() {
    this.#pruning ??= this.#prune().finally(() => (this.#pruning = null));
    return this.#pruning;
  }

  async #prune() {
    clearTimeout(this.#pruneTimer);
    this.#pruneTimer = null;
    // The quota moves with the free disk, so the ceiling this prune enforces
    // is re-read before it is enforced — but not on every prune, since a put
    // schedules one and estimating is not free.
    if (this.#fromQuota && Date.now() - this.#quotaReadAt > QUOTA_REFRESH_MS) await this.refreshQuota();
    const metas = [...this.#meta.values()];
    let total = metas.reduce((n, meta) => n + meta.bytes, 0);
    const cached = this.#spendOrder(metas.filter((meta) => !this.#kept(meta.hash)));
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
      const spendable = this.#spendOrder(metas.filter((meta) => this.#kept(meta.hash) && !this.#own(meta.hash)));
      for (const meta of spendable) {
        if (total <= this.#totalBytes) break;
        total -= meta.bytes;
        removed.push(meta.hash);
      }
    }

    if (!removed.length) {
      this.#checkPressure();
      return [];
    }
    await this.#backend.deleteBlobs(removed);
    for (const hash of removed) {
      this.#bytesHeld -= this.#meta.get(hash).bytes;
      this.#meta.delete(hash);
    }
    this.#checkPressure();
    return removed;
  }

  /**
   * The order one class of blobs is spent in: video before images, least
   * recently used first within each. Applied to the cache and to the spendable
   * kept blobs alike, which is what turns the two steps above into the four
   * classes of DESIGN.md §9.
   */
  #spendOrder(metas) {
    const video = [];
    const images = [];
    for (const meta of metas) (this.#video(meta.hash) ? video : images).push(meta);
    const oldestFirst = (a, b) => a.lastUsed - b.lastUsed;
    return [...video.sort(oldestFirst), ...images.sort(oldestFirst)];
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
