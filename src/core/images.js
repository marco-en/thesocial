// Which blobs the logs refer to (docs/DESIGN.md §4.1).
//
// A post with images references each image's display version and, for large
// sources, its zoom version, by SHA-256. The index maps every referenced hash to
// what the signed posts say about it, so the rest of the app can tell a wanted
// blob from junk, check a download against its declared size, and decide which
// blobs to keep.
//
// A video's poster is here too, and nowhere else (§4.5). It is an ordinary
// display-size image variant on the image budget, and putting it on the image
// path is what makes "a video nobody plays costs exactly one image" true of the
// code and not only of the design. The video's own blobs — the manifest and the
// segments — are a different problem with a different index
// (`src/core/videos.js`).

import { videoOf } from './videos.js';

/** The images of a message ([] for anything but a post with images). */
export const imagesOf = (msg) => (msg?.type === 'post' && Array.isArray(msg.body?.images) ? msg.body.images : []);

/** The poster of a message's video (null for anything else). */
export const posterOf = (msg) => videoOf(msg)?.poster ?? null;

/** Every blob version of an image: { hash, type, width, height, bytes, role: 'display' | 'zoom' }. */
export function variantsOf(image) {
  const { hash, type, width, height, bytes } = image;
  const out = [{ hash, type, width, height, bytes, role: 'display' }];
  if (image.zoom) out.push({ ...image.zoom, role: 'zoom' });
  return out;
}

/** Every image blob a message references: its images' versions, and a video's poster. */
export function imageVariantsOf(msg) {
  const variants = imagesOf(msg).flatMap(variantsOf);
  const poster = posterOf(msg);
  if (poster) variants.push({ ...poster, role: 'poster' });
  return variants;
}

export class ImageIndex {
  #refs = new Map(); // hash -> { bytes, type, role: 'display' | 'zoom' | 'poster', authors: Set, sensitive: boolean }

  /** Index every post already in `store`. */
  constructor(store) {
    for (const author of store.authors()) {
      for (const entry of store.entries(author)) this.add(entry);
    }
  }

  /** Index one entry (call for every message the store appends). */
  add(entry) {
    const { msg } = entry;
    for (const variant of imageVariantsOf(msg)) {
      let ref = this.#refs.get(variant.hash);
      if (!ref) {
        ref = { bytes: variant.bytes, type: variant.type, role: variant.role, authors: new Set(), sensitive: true };
        this.#refs.set(variant.hash, ref);
      }
      ref.authors.add(msg.author);
      // Sensitive only while every post using it says so.
      if (!msg.body.sensitive) ref.sensitive = false;
    }
  }

  /**
   * Forget a purged log's references (DESIGN.md §7.3). A hash no other log
   * references leaves the index entirely, which is what stops it being fetched
   * at all: nothing asks for a blob no stored post declares a size for.
   * Returns the hashes that went.
   */
  drop(author) {
    const gone = [];
    for (const [hash, ref] of this.#refs) {
      if (!ref.authors.delete(author)) continue;
      if (ref.authors.size === 0) {
        this.#refs.delete(hash);
        gone.push(hash);
      }
    }
    return gone;
  }

  /** What the posts say about `hash`, or undefined if no post references it. */
  get(hash) {
    return this.#refs.get(hash);
  }

  has(hash) {
    return this.#refs.has(hash);
  }

  /** True if a post by one of `authors` (a Set) references `hash`. */
  referencedBy(hash, authors) {
    const ref = this.#refs.get(hash);
    if (!ref) return false;
    for (const author of ref.authors) if (authors.has(author)) return true;
    return false;
  }
}
