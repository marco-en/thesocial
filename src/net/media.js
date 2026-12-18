// Image policy (DESIGN.md §7.2): which blobs to fetch, when, and which to keep.
//
//   - Your own images, and those of people you follow, are kept for good
//     (both versions, once held), so followers can serve them while the
//     author is offline. So are the images of posts you rewisped or quoted
//     (DESIGN.md §4.3): your followers see those posts because of you.
//   - Display versions of followed authors' posts are prefetched in the
//     background, newest first, unless prefetching is off or the connection
//     is metered, and so are the posts they passed on. Sensitive posts are
//     never prefetched. Prefetching stops at the room the blob store has left
//     for kept images (`keepRoom()`): without that bound it would queue every
//     image of everyone followed, and once the store is full it would spend
//     the night re-downloading what eviction had just removed.
//   - Everything else is fetched when the UI asks (a post near the screen,
//     the viewer zooming in) and lives in the cache.
//
// Video (DESIGN.md §4.5, §7.4) is half here. A video's poster is an ordinary
// image and goes through everything above unchanged; its manifest and segments
// are references no log spells out, so they come from a `VideoIndex` behind
// `addSource()`, which this reads a manifest into as soon as the blob arrives.
// The policy that belongs with them — a class of its own in the eviction order,
// a `playing` priority with a readahead window, keeping the opening rather than
// the whole — is not written yet, so a video's bytes are cache class for
// everyone, including their author, and nothing prefetches them.
//
// Two of those are kept with different force (src/core/blobs.js): a followed
// author's image can be fetched from the network again, so the ceiling may
// spend it, while your own images and DM attachments have no other holder and
// nothing evicts them. `keeps()` answers the first, `keepsOwn()` the second.
//
// Events: 'change' (hash) when a blob's status changes.

import { Emitter } from '../core/emitter.js';
import { ImageIndex, imageVariantsOf, imagesOf } from '../core/images.js';
import { VideoIndex } from '../core/videos.js';
import { quoteOf, rewispOf } from '../core/refs.js';
import { linkDevices } from '../core/devices.js';
import { followsOf } from '../core/views.js';
import { PRIORITY } from './blob-exchange.js';

export const PREFETCH_MODES = Object.freeze(['always', 'unmetered', 'never']);
const PREFETCH_DELAY_MS = 1_000;

export class Media extends Emitter {
  #store;
  #blobs;
  #exchange;
  #me;
  #prefetch;
  #isMetered;
  #index;
  #videos;
  #sources = []; // where blob references come from besides signed posts (addSource)
  // Rebuilt together whenever what we keep may have changed.
  #keepers = null; // Set(every log of me and of the people I follow)
  #ownLogs = null; // Set(my logs only): the subset of #keepers nothing may evict
  #passedOn = null; // Set(hash): the images of posts I rewisped or quoted
  #targets = null; // [message id]: posts me and my follows passed on, newest first
  #targetIds = null; // the same ids, for lookups
  #prefetchTimer = null;
  #unsubscribe = [];

  /**
   * @param {object}       options
   * @param {Store}        options.store
   * @param {BlobStore}    options.blobs
   * @param {BlobExchange} options.exchange
   * @param {string}       options.me
   * @param {string}       [options.prefetch]   'always' | 'unmetered' | 'never'
   * @param {Function}     [options.isMetered]  () => true on a metered connection
   */
  constructor({ store, blobs, exchange, me, prefetch = 'unmetered', isMetered = () => false }) {
    super();
    this.#store = store;
    this.#blobs = blobs;
    this.#exchange = exchange;
    this.#me = me;
    this.#prefetch = PREFETCH_MODES.includes(prefetch) ? prefetch : 'unmetered';
    this.#isMetered = isMetered;
    this.#index = new ImageIndex(store);
    // A video's manifest and segments are references the logs do not spell
    // out, so they come in the way DM attachments do (DESIGN.md §4.5).
    this.#videos = new VideoIndex(store);
    this.addSource((hash) => this.#videos.blobRef(hash));
  }

  start() {
    this.#blobs.setKeep(
      (hash) => this.keeps(hash),
      (hash) => this.keepsOwn(hash),
    );
    this.#unsubscribe.push(
      this.#store.on('message', (entry) => this.#onMessage(entry)),
      this.#store.on('purged', (author) => this.#onPurged(author)),
      this.#exchange.on('change', (hash) => this.emit('change', hash)),
      this.#blobs.on('blob', (hash) => this.#onBlob(hash)),
    );
    this.#schedulePrefetch();
    return this;
  }

  stop() {
    for (const off of this.#unsubscribe) off();
    this.#unsubscribe = [];
    clearTimeout(this.#prefetchTimer);
  }

  get index() {
    return this.#index;
  }

  /** The manifests this device has verified, and the segments they name (§4.5). */
  get videos() {
    return this.#videos;
  }

  get prefetch() {
    return this.#prefetch;
  }

  /** 'ready' | 'fetching' | 'queued' | 'waiting' | 'idle' (see BlobExchange). */
  status(hash) {
    return this.#exchange.status(hash);
  }

  /**
   * Another place a blob reference can come from, beside the signed posts of
   * `ImageIndex`: (hash) => { bytes, author, keep } or null.
   *
   * DM attachments need it (docs/MESSAGING.md §8): their hashes live in a
   * sealed payload, which this layer cannot read, and the bytes are
   * ciphertext — so the size to expect and the log to ask for it come from the
   * conversation service instead. `keep: true` means never evict it.
   */
  addSource(source) {
    this.#sources.push(source);
  }

  /** Fetch a blob a signed post or a source references, ahead of background prefetching. */
  request(hash) {
    // It may be a manifest already in the store — from an earlier session, or
    // because the blob arrived before the post that names it did. Nothing
    // emitted a 'blob' event for it, so this is the other place it gets read.
    this.#readManifest(hash);
    this.#want(hash, PRIORITY.visible);
  }

  /** Ask again the peers that said they don't have `hash`. */
  retry(hash) {
    this.request(hash);
    this.#exchange.retry(hash);
  }

  /** The blob's bytes, or null if not held. */
  bytes(hash) {
    return this.#blobs.get(hash);
  }

  /**
   * True for blobs that are never evicted: referenced by your posts or those
   * of people you follow, or by a post you passed on (DESIGN.md §4.3).
   */
  keeps(hash) {
    if (!this.#keepers) this.#rebuild();
    if (this.#passedOn.has(hash) || this.#index.referencedBy(hash, this.#keepers)) return true;
    return this.#fromSources(hash)?.keep === true;
  }

  /**
   * True for the blobs that must survive even a full store: referenced by a
   * post of our own or one we passed on, or a DM attachment. Nobody else is
   * obliged to hold these — a followed author's images are on their own device
   * and their other followers', ours are only here — so the ceiling in
   * `BlobStore` spends the rest before it touches one of them.
   */
  keepsOwn(hash) {
    if (!this.#keepers) this.#rebuild();
    if (this.#passedOn.has(hash) || this.#index.referencedBy(hash, this.#ownLogs)) return true;
    return this.#fromSources(hash)?.keep === true;
  }

  setPrefetch(mode) {
    if (!PREFETCH_MODES.includes(mode) || mode === this.#prefetch) return;
    this.#prefetch = mode;
    this.refresh();
  }

  /** Re-apply the prefetch rule, e.g. after the connection type changed. */
  refresh() {
    if (!this.#prefetchAllowed()) this.#exchange.drop(PRIORITY.prefetch);
    this.#schedulePrefetch();
  }

  // ------------------------------------------------------------ internals

  #onMessage(entry) {
    const { author, type } = entry.msg;
    this.#index.add(entry);
    this.#videos.add(entry);
    // A follow of ours, or a device joining someone's logs: who we keep images of may change.
    if (type === 'device' || (type === 'follow' && this.#keepers?.has(author))) this.#invalidate();
    // A post we or a followed person passed on, or that post arriving at last.
    if (this.#keepers?.has(author) && (type === 'rewisp' || quoteOf(entry.msg))) this.#invalidate();
    if (type === 'post' && this.#targetIds?.has(entry.id)) this.#invalidate();
    if (imagesOf(entry.msg).length && this.keeps(entry.msg.body.images[0].hash)) this.#schedulePrefetch();
  }

  /**
   * A blob arrived. If it is a manifest, reading it is what turns one hash
   * into a list of them (DESIGN.md §4.5): until then a video's segments are
   * not blobs anybody here is allowed to ask for.
   */
  #onBlob(hash) {
    this.emit('change', hash);
    this.#readManifest(hash);
  }

  /**
   * Parse a manifest held by the blob store, if `hash` is one still wanted.
   * Safe to call for any hash and any number of times: a manifest is read once
   * and a bad one is remembered as bad (`VideoIndex.addManifest`).
   */
  #readManifest(hash) {
    if (!this.#videos.needsManifest(hash) || !this.#blobs.has(hash)) return;
    this.#blobs
      .get(hash)
      .then((bytes) => bytes && this.#videos.addManifest(hash, bytes) && this.emit('change', hash))
      .catch(() => {});
  }

  /**
   * A whole log was dropped: blocking (DESIGN.md §7.3). Its image and video
   * references go with it, so those blobs stop being kept and stop being
   * fetchable, and the bytes already here are deleted rather than left to age
   * out of the cache — somebody blocking a person does not mean to keep their
   * pictures.
   */
  #onPurged(author) {
    const gone = [...this.#index.drop(author), ...this.#videos.drop(author)];
    this.#invalidate();
    if (gone.length) {
      this.#exchange.forget?.(gone);
      this.#blobs.forget(gone).catch(() => {});
      for (const hash of gone) this.emit('change', hash);
    }
  }

  /** Forget what we keep; it is rebuilt on the next question and before prefetching. */
  #invalidate() {
    this.#keepers = null;
    this.#ownLogs = null;
    this.#passedOn = null;
    this.#schedulePrefetch();
  }

  #rebuild() {
    const links = linkDevices(this.#store);
    const follows = [...followsOf(this.#store, this.#me).keys()];
    this.#ownLogs = new Set(links.logsOf(this.#me));
    this.#keepers = new Set([...this.#ownLogs, ...follows.flatMap((person) => links.logsOf(person))]);
    this.#passedOn = new Set();
    this.#targets = [];
    for (const person of [this.#me, ...follows]) {
      for (const id of this.#passedOnBy(links, person)) {
        this.#targets.push(id);
        // Only our own: a post we passed on is ours to serve. What the people
        // we follow passed on is prefetched with the feed, not kept.
        if (person !== this.#me) continue;
        // Posters included: a post we passed on is ours to serve, and a video's
        // poster is an image like any other (§4.5). Its segments are not here,
        // because nothing keeps video bytes yet (§7.4).
        for (const variant of imageVariantsOf(this.#store.get(id)?.msg)) this.#passedOn.add(variant.hash);
      }
    }
    this.#targetIds = new Set(this.#targets);
  }

  /**
   * The posts a person passed on, newest reference first: the targets of their
   * rewisps that are on, and the posts they quoted (a quote can't be undone).
   */
  #passedOnBy(links, person) {
    const rewisped = new Map(); // message id -> whether the latest rewisp is on
    const quoted = new Set();
    const when = new Map(); // message id -> the newest time they pointed at it
    const events = [];
    for (const log of links.logsOf(person)) {
      for (const entry of this.#store.entries(log)) {
        if (!links.counts(entry)) break;
        const rewisp = rewispOf(entry.msg);
        const quote = quoteOf(entry.msg);
        if (rewisp) events.push({ id: rewisp.target.id, on: rewisp.value, ts: entry.msg.ts });
        if (quote) events.push({ id: quote.id, quote: true, ts: entry.msg.ts });
      }
    }
    for (const event of events.sort((a, b) => a.ts - b.ts)) {
      if (event.quote) quoted.add(event.id);
      else rewisped.set(event.id, event.on);
      when.set(event.id, event.ts);
    }
    const ids = [...quoted, ...[...rewisped].filter(([, on]) => on).map(([id]) => id)];
    return [...new Set(ids)].sort((a, b) => when.get(b) - when.get(a));
  }

  #fromSources(hash) {
    for (const source of this.#sources) {
      const ref = source(hash);
      if (ref) return ref;
    }
    return null;
  }

  #want(hash, priority) {
    const ref = this.#index.get(hash);
    if (ref) {
      this.#exchange.want(hash, { bytes: ref.bytes, author: ref.authors.values().next().value, priority });
      return;
    }
    // Not in a signed post: a DM attachment, or nothing we know of. A blob
    // nobody committed to a size for is never asked for (DESIGN.md §7.2).
    const extra = this.#fromSources(hash);
    if (extra) this.#exchange.want(hash, { bytes: extra.bytes, author: extra.author ?? null, priority });
  }

  #prefetchAllowed() {
    return this.#prefetch === 'always' || (this.#prefetch === 'unmetered' && !this.#isMetered());
  }

  #schedulePrefetch() {
    if (this.#prefetchTimer) return;
    this.#prefetchTimer = setTimeout(() => {
      this.#prefetchTimer = null;
      this.#runPrefetch();
    }, PREFETCH_DELAY_MS);
    this.#prefetchTimer.unref?.();
  }

  #runPrefetch() {
    if (!this.#prefetchAllowed()) return;
    this.#rebuild();
    const wanted = new Map(); // message id -> entry, so a post counts once
    const add = (entry) => {
      if (entry && imagesOf(entry.msg).length && !entry.msg.body.sensitive) wanted.set(entry.id, entry);
    };
    for (const author of this.#keepers) for (const entry of this.#store.entries(author)) add(entry);
    for (const id of this.#targets) add(this.#store.get(id)); // what we and our follows passed on
    const posts = [...wanted.values()].sort((a, b) => b.msg.ts - a.msg.ts); // newest first: the exchange serves equal priorities in order
    // What the store has left for images it would keep. Newest first and
    // oldest evicted first agree with each other, so the two settle on the
    // same set — the newest that fit — instead of fighting over the ceiling.
    let room = this.#blobs.keepRoom();
    for (const entry of posts) {
      for (const image of entry.msg.body.images) {
        if (this.#blobs.has(image.hash)) continue;
        // Stop at the first one that doesn't fit rather than packing smaller
        // older images in behind it: the set stays "the newest that fit",
        // which is what a reader scrolling down expects to find waiting.
        if (image.bytes > room) return;
        room -= image.bytes;
        this.#want(image.hash, PRIORITY.prefetch);
      }
    }
  }
}
