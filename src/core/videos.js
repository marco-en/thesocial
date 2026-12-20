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
//
// A verified manifest is also the play order. Concatenating a fragmented
// MP4's initialisation segment with its fragments yields an ordinary playable
// file, so `joinVideo` is the whole of release 1's player: hold the segments,
// join them, hand the result to <video> through an object URL (§4.5). Media
// Source Extensions buy starting before the end has arrived, and that is an
// addition rather than a prerequisite.
//
// A verified manifest also says which of a video's blobs are its *opening*
// (`OPENING_MS`), which is the part of §7.4's storage policy that has to be
// derived from the format rather than decided per blob: a clip is ten megabytes
// a minute, so what is kept of somebody else's is enough to start it and no
// more. Whose video it is — and therefore whether that rule or "never evict"
// applies — is a question about the follow graph, which `Media` answers.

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

/**
 * What makes a video startable, and so what is kept of somebody else's
 * (DESIGN.md §7.4): the manifest, the initialisation segment, and the media
 * segments covering this much of the start. The rest of the clip lives in the
 * cache and ages out, because keeping a followed author's video the way their
 * images are kept fills the store with fifty clips.
 *
 * Both bounds, and the smaller wins. Time is what the rule is about — press
 * play and it begins — but bytes are what it costs, and the two part company:
 * a 2 s fragment is about 300 KB at 720p (§4.6) and six seconds of that is
 * under a megabyte, while the same six seconds of a clip encoded at the top of
 * `LIMITS.videoBytes` is four times as much. Bounding both makes the cost of
 * following somebody who posts video predictable rather than a function of
 * their encoder: about a megabyte a clip, so a hundred of them is a fifth of
 * the default ceiling — the share the image cache already has.
 *
 * The first media segment is kept whatever its size: an opening that keeps
 * nothing is not one. So the real worst case is a megabyte over, since the blob
 * ceiling bounds that segment, and another two for an initialisation segment
 * and a manifest at the same ceiling — the latter two being a kilobyte or two
 * in any video an encoder of ours would write.
 */
export const OPENING_MS = 6_000;
export const OPENING_BYTES = 1024 * 1024;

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

/**
 * The blobs a reader needs in order to start this video: the initialisation
 * segment, without which nothing decodes, and the media segments covering
 * `OPENING_MS` or `OPENING_BYTES`, whichever runs out first.
 */
function openingSegments(manifest) {
  const hashes = new Set([manifest.init.h]);
  let taken = 0;
  let ms = 0;
  let bytes = 0;
  for (const seg of manifest.seg) {
    if (taken > 0 && (ms >= OPENING_MS || bytes + seg.b > OPENING_BYTES)) break;
    hashes.add(seg.h);
    taken += 1;
    ms += seg.ms;
    bytes += seg.b;
  }
  return hashes;
}

/**
 * The blobs of a video, in the order a player needs them: the initialisation
 * segment, then the media segments. Each hash once — two entries can name one
 * blob, and fetching it twice is a saving rather than a duplicate — and in
 * order of first use, which is the order worth asking for them in.
 */
function videoBlobs(manifest) {
  const out = [manifest.init.h];
  const seen = new Set(out);
  for (const seg of manifest.seg) {
    if (seen.has(seg.h)) continue;
    seen.add(seg.h);
    out.push(seg.h);
  }
  return out;
}

/**
 * How far a video has got on this device, from `has(hash)`:
 *
 *   ms        how much of the clip's length is stored here
 *   complete  all of it, which is what release 1's player waits for
 *   missing   blobs not here yet, counted once each
 *
 * `ms` is a **proportion, not a prefix**. The moment a video is segments
 * spread over many peers, a holder of the middle of it is useful too (§7.4),
 * and the segments do not arrive in order; a reading that stopped at the first
 * hole would sit at "0:06 of 0:47" while the other forty seconds came down.
 * It is bounded by the length the post signed, since the per-segment
 * durations come off the encoder's timebase and may add up to a hair more.
 */
export function videoProgress(manifest, has) {
  const held = new Map(); // one question per blob, however many entries name it
  const holds = (hash) => {
    let answer = held.get(hash);
    if (answer === undefined) held.set(hash, (answer = Boolean(has(hash))));
    return answer;
  };
  let ms = 0;
  let missing = 0;
  for (const hash of videoBlobs(manifest)) if (!holds(hash)) missing += 1;
  for (const seg of manifest.seg) if (holds(seg.h)) ms += seg.ms;
  return { ms: Math.min(ms, manifest.ms), complete: missing === 0, missing };
}

/**
 * The one file release 1 plays (§4.5): the initialisation segment followed by
 * every media segment in order. Returns null if any part of it is not here,
 * which is the ordinary case until the last segment lands.
 *
 * `get` is `(hash) => Promise<Uint8Array|null>`. A blob two entries name is
 * read once and written twice — one blob, two fragments — and the sizes are
 * not re-checked here: a segment was hashed on arrival and refused unless it
 * was the length the manifest declared (§7.2).
 */
export async function joinVideo(manifest, get) {
  const parts = new Map();
  for (const hash of videoBlobs(manifest)) {
    const bytes = await get(hash);
    if (!bytes) return null;
    parts.set(hash, bytes);
  }
  const order = [manifest.init.h, ...manifest.seg.map((seg) => seg.h)];
  const out = new Uint8Array(order.reduce((sum, hash) => sum + parts.get(hash).length, 0));
  let at = 0;
  for (const hash of order) {
    const part = parts.get(hash);
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export class VideoIndex {
  // manifest hash -> { declared, authors: Set, manifest: object|null, unplayable: boolean }
  #manifests = new Map();
  // init or media segment hash -> { bytes, authors: Set, opening: boolean }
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
   * `keep` is false for all of them, manifests included — and that is not the
   * eviction policy, it is this source declining to have one. A source's `keep`
   * means *never evict, at any pressure*, which is right for a DM attachment
   * and wrong for every video blob: what video keeps depends on whose video it
   * is (§7.4), and who we follow is not something this index can see. `Media`
   * answers that question, from `referencedBy` and `isOpening` below.
   */
  blobRef(hash) {
    const ref = this.#manifests.get(hash);
    if (ref) return { bytes: ref.declared.bytes, author: first(ref.authors), keep: false, kind: 'manifest' };
    const segment = this.#segments.get(hash);
    if (segment) return { bytes: segment.bytes, author: first(segment.authors), keep: false, kind: 'segment' };
    return null;
  }

  /** True for a blob that is part of some video: a manifest or a segment. */
  has(hash) {
    return this.#manifests.has(hash) || this.#segments.has(hash);
  }

  /** True if a post by one of `authors` (a Set) reaches `hash`, as in `ImageIndex`. */
  referencedBy(hash, authors) {
    const ref = this.#manifests.get(hash) ?? this.#segments.get(hash);
    if (!ref) return false;
    for (const author of ref.authors) if (authors.has(author)) return true;
    return false;
  }

  /**
   * True for the blobs that make a video startable (§7.4): its manifest, its
   * initialisation segment, and the media segments that open it. A segment
   * shared between two videos opens them both if it opens either — one blob
   * cannot be half kept.
   *
   * A manifest counts until it is read, since nothing else can be fetched
   * before it, and then only if it checked out. One we know is unplayable is
   * worth no bytes at all: no later reading of it can come out differently,
   * here or on a peer we served it to.
   */
  isOpening(hash) {
    const ref = this.#manifests.get(hash);
    if (ref) return !ref.unplayable;
    return this.#segments.get(hash)?.opening === true;
  }

  /**
   * The opening blobs of one video, manifest included, or [] while its manifest
   * has not been read — a caller that holds the answer has to ask again once it
   * has (`Media` re-reads it when a manifest arrives).
   */
  openingOf(manifestHash) {
    const ref = this.#manifests.get(manifestHash);
    if (!ref?.manifest) return [];
    return [manifestHash, ...openingSegments(ref.manifest)];
  }

  /**
   * Every blob of one video in play order, or [] while its manifest has not
   * been read — before that a video is a poster and a duration, and a hash no
   * verified manifest names is never asked for (§7.2).
   */
  blobsOf(manifestHash) {
    const manifest = this.manifest(manifestHash);
    return manifest ? videoBlobs(manifest) : [];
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
    const opening = openingSegments(manifest);
    for (const { h, b } of [manifest.init, ...manifest.seg]) {
      // Across two manifests the first declaration of a size wins, as it does
      // for a DM attachment (`ChatService.blobRef`): one hash is one sequence
      // of bytes, so a second manifest naming it at another size is wrong about
      // it, and the hash check on `put` is what settles the argument either way.
      let segment = this.#segments.get(h);
      if (!segment) {
        segment = { bytes: b, authors: new Set(), opening: false };
        this.#segments.set(h, segment);
      }
      segment.authors.add(author);
      if (opening.has(h)) segment.opening = true;
    }
  }
}
