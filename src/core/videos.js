// Which blobs a video refers to (docs/DESIGN.md §4.5, §7.4).
//
// A post names exactly one blob: a small manifest. The manifest names the rest
// — an initialisation segment and the media segments, each under the same 1 MB
// ceiling every other blob obeys. So a video's hashes arrive in two stages, and
// the chain of trust has to close at both:
//
//   post signature -> manifest hash + bytes -> init and segment hashes + bytes
//
// Until the manifest is here a video is a poster and a duration; after it, a
// list of ordinary blobs. `VideoIndex` holds both halves and sits behind
// `Media.addSource()`, for the same reason DM attachments do
// (docs/MESSAGING.md §8): these hashes are not in the logs, so the blob layer
// cannot find them by reading messages, and §7.2's rule is that a hash nothing
// declares a size for is never requested at all.
//
// The manifest is not a signed message. It does not have to be: the post signs
// its hash, so the bytes cannot be swapped. What the post signs *as well* is
// `total` and `ms` — the cost a reader was shown before agreeing to spend
// anything — and that is what the checks here are really about. A manifest that
// disagrees with the post it hangs from is refused, however well its hash
// matches: the author promised 12 MB in a message they signed, and a manifest
// listing 80 MB is that promise broken, not a transfer that went wrong.

import { fromUtf8, isB64url } from './encoding.js';
import { HASH_LENGTH } from './crypto.js';
import { LIMITS, VIDEO_TYPES, hasExactKeys } from './feed.js';

/**
 * The one blob ceiling (DESIGN.md §7.2), shared by the manifest and every
 * segment. The core keeps its own copy of the number rather than importing the
 * network layer, exactly as `LIMITS.manifestBytes` does.
 */
export const SEGMENT_BYTES = LIMITS.manifestBytes;

/** The only manifest version this build understands. */
export const MANIFEST_VERSION = 1;

// The codec string a player hands to `MediaSource.isTypeSupported`, e.g.
// 'avc1.640028,mp4a.40.2' (RFC 6381). Bounded and held to a narrow charset
// because it ends up concatenated into a MIME type: the author writes it, and
// an author is not to be trusted with a string that becomes an argument.
const MAX_CODECS_LENGTH = 120;
const CODECS = /^[A-Za-z0-9][A-Za-z0-9.,_-]*$/;

const isCodecs = (v) => typeof v === 'string' && v.length <= MAX_CODECS_LENGTH && CODECS.test(v);
const isBlobSize = (v) => Number.isInteger(v) && v >= 1 && v <= SEGMENT_BYTES;
const first = (set) => set.values().next().value ?? null;

/** The video of a message (null for anything but a post carrying one). */
export const videoOf = (msg) => (msg?.type === 'post' && msg.body?.video ? msg.body.video : null);

/** What `parseManifest` and `VideoIndex` compare a manifest against. */
const declarationOf = ({ bytes, type, width, height, ms, total }) => ({ bytes, type, width, height, ms, total });

/** Whether two posts naming the same manifest describe it the same way. */
const sameDeclaration = (a, b) => Object.keys(a).every((key) => a[key] === b[key]);

/**
 * Read a manifest blob against the declaration of the post that names it
 * (DESIGN.md §4.5). Returns the manifest, or null if it cannot be used.
 *
 * `bytes` has already been checked against that hash by `BlobStore.put`, so
 * this is not defence against a peer — a peer cannot produce these bytes at
 * all. It is defence against the author, and against a composer bug, which is
 * the same work from here.
 *
 * **Null is final.** The bytes match the hash the signed post committed to, so
 * no other copy of this blob exists anywhere and asking another peer would
 * fetch the identical thing. A manifest that fails here fails for good; the
 * video is unplayable rather than unavailable, and nothing should retry it.
 */
export function parseManifest(bytes, video) {
  const declared = declarationOf(video);
  let m;
  try {
    m = JSON.parse(fromUtf8(bytes));
  } catch {
    return null;
  }
  if (!hasExactKeys(m, ['v', 'mime', 'codecs', 'width', 'height', 'ms', 'init', 'seg'])) return null;
  // A later version is a video this build cannot play rather than a broken one.
  // Both end here, and neither is worth asking anybody for again.
  if (m.v !== MANIFEST_VERSION) return null;
  if (!VIDEO_TYPES.includes(m.mime) || !isCodecs(m.codecs)) return null;
  // The card reserved a box, named a format and said a length before any of
  // this arrived, all from numbers the post signed. The manifest does not get
  // to contradict them.
  if (m.mime !== declared.type || m.width !== declared.width || m.height !== declared.height || m.ms !== declared.ms) return null;
  if (!hasExactKeys(m.init, ['h', 'b']) || !isB64url(m.init.h, HASH_LENGTH) || !isBlobSize(m.init.b)) return null;
  if (!Array.isArray(m.seg) || m.seg.length < 1) return null; // a video with no media segments is not one

  // Two entries may name the same segment — a second of silence or of black
  // encodes to the same bytes, and the same bytes are one blob — but they
  // cannot then disagree about how big it is.
  const sizes = new Map([[m.init.h, m.init.b]]);
  let total = m.init.b;
  for (const seg of m.seg) {
    if (!hasExactKeys(seg, ['h', 'b', 'ms'])) return null;
    if (!isB64url(seg.h, HASH_LENGTH) || !isBlobSize(seg.b)) return null;
    // Per-segment durations drive the readahead window and "0:28 of 0:47
    // ready" (§7.4); they are bounded by the signed duration and not summed
    // against it, since the sum comes off a different timebase and rounding
    // there would cost an incompatibility rather than buy a protection.
    if (!Number.isInteger(seg.ms) || seg.ms < 1 || seg.ms > declared.ms) return null;
    const known = sizes.get(seg.h);
    if (known !== undefined && known !== seg.b) return null;
    sizes.set(seg.h, seg.b);
    total += seg.b;
  }

  // The check this whole function exists for: a post that says 12 MB and a
  // manifest that lists 80. `total` is the only number the reader saw before
  // agreeing to spend anything, so it bounds what the manifest may ask them
  // for. Repeated segments count once per entry, which is how a composer must
  // count them too — fetching one twice is a saving, not a budget.
  if (total > declared.total) return null;

  return Object.freeze({
    v: m.v,
    mime: m.mime,
    codecs: m.codecs,
    width: m.width,
    height: m.height,
    ms: m.ms,
    init: Object.freeze({ ...m.init }),
    seg: Object.freeze(m.seg.map((seg) => Object.freeze({ h: seg.h, b: seg.b, ms: seg.ms }))),
  });
}

export class VideoIndex {
  // manifest hash -> { declared, authors: Set, manifest: object|null, unplayable: boolean }
  #manifests = new Map();
  // init or media segment hash -> { bytes, authors: Set }
  #segments = new Map();

  /** Index every post already in `store`. */
  constructor(store) {
    for (const author of store.authors()) {
      for (const entry of store.entries(author)) this.add(entry);
    }
  }

  /** Index one entry (call for every message the store appends). */
  add(entry) {
    const { msg } = entry;
    const video = videoOf(msg);
    if (!video) return;
    const declared = declarationOf(video);
    let ref = this.#manifests.get(video.hash);
    if (!ref) {
      ref = { declared, authors: new Set(), manifest: null, unplayable: false };
      this.#manifests.set(video.hash, ref);
    }
    // Two posts can name one manifest, and then they must describe it
    // identically. If they do not, one of them is lying about what it costs,
    // and the first declaration wins: a later post that disagrees adds no
    // author here, so its segments are never fetched on its behalf and its
    // video simply does not resolve. Refusing the manifest outright instead
    // would let anyone un-publish a video by posting a false copy of it.
    if (!sameDeclaration(ref.declared, declared)) return;
    ref.authors.add(msg.author);
    // The manifest may already be here from the other post: its segments are
    // then askable from this log too.
    if (ref.manifest) this.#addSegments(ref.manifest, msg.author);
  }

  /** True while `hash` is a manifest this device wants and has not read yet. */
  needsManifest(hash) {
    const ref = this.#manifests.get(hash);
    return Boolean(ref) && ref.manifest === null && !ref.unplayable;
  }

  /**
   * Read a manifest blob the store has accepted. True means it checked out,
   * which is the moment that video's segments become blobs this device is
   * allowed to ask for. False is final (see `parseManifest`) and is remembered,
   * so nothing fetches or re-reads it again.
   */
  addManifest(hash, bytes) {
    const ref = this.#manifests.get(hash);
    if (!ref || ref.manifest || ref.unplayable) return false;
    // The exchange already refuses a blob whose length is not the one the post
    // declared, but a blob can also come from a restored backup, and the size
    // is the cheapest thing to check.
    const manifest = bytes?.length === ref.declared.bytes ? parseManifest(bytes, ref.declared) : null;
    if (!manifest) {
      ref.unplayable = true;
      return false;
    }
    ref.manifest = manifest;
    for (const author of ref.authors) this.#addSegments(manifest, author);
    return true;
  }

  /** The verified manifest of `hash`, or null while it is not here. */
  manifest(hash) {
    return this.#manifests.get(hash)?.manifest ?? null;
  }

  /** True for a manifest that arrived and cannot be used: the video is broken, not missing. */
  unplayable(hash) {
    return this.#manifests.get(hash)?.unplayable === true;
  }

  /**
   * What this device knows about one video blob, in the shape
   * `Media.addSource()` asks for, or null for a hash that is not part of a
   * video any stored post references.
   *
   * `keep` is false for all of them, manifests included. Video gets a class of
   * its own in the eviction order (§7.4) and that class does not exist yet;
   * until it does, the honest answer is the one that protects nothing. It is
   * also a safe answer today: a segment a peer served can be served again, and
   * nothing writes a video of our own yet, so there is as yet no video here
   * that only this device holds.
   */
  blobRef(hash) {
    const ref = this.#manifests.get(hash);
    if (ref) return { bytes: ref.declared.bytes, author: first(ref.authors), keep: false, kind: 'manifest' };
    const segment = this.#segments.get(hash);
    if (segment) return { bytes: segment.bytes, author: first(segment.authors), keep: false, kind: 'segment' };
    return null;
  }

  /**
   * Forget a purged log's references (DESIGN.md §7.3), as `ImageIndex.drop`
   * does: a hash no remaining log reaches stops being fetchable at all.
   * Returns the hashes that went.
   */
  drop(author) {
    const gone = [];
    for (const refs of [this.#manifests, this.#segments]) {
      for (const [hash, ref] of refs) {
        if (!ref.authors.delete(author)) continue;
        if (ref.authors.size === 0) {
          refs.delete(hash);
          gone.push(hash);
        }
      }
    }
    return gone;
  }

  // ------------------------------------------------------------ internals

  #addSegments(manifest, author) {
    for (const { h, b } of [manifest.init, ...manifest.seg]) {
      // Across two manifests the first declaration of a size wins, as it does
      // for a DM attachment (`ChatService.blobRef`): one hash is one sequence
      // of bytes, so a second manifest naming it at another size is wrong about
      // it, and the hash check on `put` is what settles the argument either way.
      let segment = this.#segments.get(h);
      if (!segment) {
        segment = { bytes: b, authors: new Set() };
        this.#segments.set(h, segment);
      }
      segment.authors.add(author);
    }
  }
}
