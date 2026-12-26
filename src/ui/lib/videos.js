// Turning a produced clip into the blobs and the post body a video is
// (DESIGN.md §4.5, §4.6).
//
//   const prepared = await prepareVideo(produced)
//   → { video, poster, blobs, ms, total, notes }
//   videoEntry(prepared, alt) → the post's `video` field
//
// `produced` is what either composer path hands over — the recorder
// (video-record.js) or the encoder (video-import.js) — and the shape is
// deliberately the same from both:
//
//   { mime, codecs, width, height, ms, pieces: [{ bytes, ms }], notes }
//
// with `pieces[0]` the initialisation segment and the rest the media segments,
// in play order. Everything downstream of here is indifferent to which of the
// two made them, which is the point: the manifest format no encoder's
// capabilities bear on (§14).
//
// What this module is really for is the other side of §4.5's validator. A
// reader refuses a manifest that contradicts the post that names it, refuses
// segments that add up to past the signed `total`, and remembers that refusal
// for good, because the bytes match a hash the author signed and no peer has a
// better copy. A composer bug is therefore not a transfer that retries — it is
// a video nobody can ever play. So the numbers are built here once, in one
// place, and `test/video-compose.test.js` checks what comes out against the
// real `parseManifest` and `isValidBody` rather than against a copy of them.

import { canonicalize, utf8 } from '../../core/encoding.js';
import { hashB64url } from '../../core/crypto.js';
import { LIMITS } from '../../core/feed.js';
import { MANIFEST_VERSION, SEGMENT_BYTES } from '../../core/videos.js';
import { VideoError } from './video-sizes.js';
import { join } from './mp4.js';
import { prepareImage } from './images.js';
import { posterFrame } from './video-poster.js';

/**
 * Hash the pieces and write the manifest. No DOM: the poster is the only part
 * of preparing a video that needs one, so this half runs in Node tests.
 *
 * Throws a VideoError for anything a reader would refuse, which is the whole
 * reason it is a separate function.
 */
export async function buildManifest({ mime, codecs, width, height, ms, pieces }) {
  if (!Array.isArray(pieces) || pieces.length < 2) {
    // An initialisation segment and nothing else is not a video: `parseManifest`
    // requires at least one media segment, and it is right to.
    throw new VideoError('This clip is too short to post.', 'video.tooShort', { seconds: 1 });
  }
  const over = pieces.find((piece) => piece.bytes.length > SEGMENT_BYTES);
  if (over) {
    const kb = Math.round(SEGMENT_BYTES / 1024);
    throw new VideoError(`A piece of this video is over ${kb} KB.`, 'video.segmentTooLarge', { max: kb });
  }
  const total = pieces.reduce((sum, piece) => sum + piece.bytes.length, 0);
  if (total > LIMITS.videoBytes) {
    const mb = Math.round(LIMITS.videoBytes / (1024 * 1024));
    throw new VideoError(`This video is over ${mb} MB.`, 'video.tooLarge', { max: mb });
  }
  if (!(ms >= 1 && ms <= LIMITS.videoMs)) {
    throw new VideoError('This video is longer than a post may carry.', 'video.tooLong', { seconds: LIMITS.videoMs / 1000 });
  }

  const hashes = await Promise.all(pieces.map((piece) => hashB64url(piece.bytes)));
  const [init, ...media] = pieces;
  const manifest = {
    v: MANIFEST_VERSION,
    mime,
    codecs,
    width,
    height,
    ms,
    init: { h: hashes[0], b: init.bytes.length },
    // Each media segment's own duration, bounded by the signed length: these
    // drive the readahead window and "0:28 of 0:47 ready" (§7.4). A segment
    // the same bytes as another is the same blob and names it again, which is
    // a saving rather than a duplicate — so the entries stay as they are and
    // only the blob list below is made unique.
    seg: media.map((piece, i) => ({ h: hashes[i + 1], b: piece.bytes.length, ms: Math.min(Math.max(1, Math.round(piece.ms)), ms) })),
  };
  const bytes = utf8(canonicalize(manifest));
  if (bytes.length > LIMITS.manifestBytes) {
    throw new VideoError('This video is cut into too many pieces to describe.', 'video.manifestTooLarge');
  }
  const hash = await hashB64url(bytes);

  // One entry per blob, however many segments name it, and the manifest first:
  // a peer that has the post can ask for it the moment the post arrives, and
  // nothing else about the video can be found without it.
  const blobs = [{ hash, bytes }];
  const seen = new Set([hash]);
  for (let i = 0; i < pieces.length; i += 1) {
    if (seen.has(hashes[i])) continue;
    seen.add(hashes[i]);
    blobs.push({ hash: hashes[i], bytes: pieces[i].bytes });
  }
  return { manifest, bytes, hash, total, blobs };
}

const variantEntry = ({ hash, type, width, height, bytes }) => ({ hash, type, width, height, bytes: bytes.length });

/**
 * The signed description of a video: what a reader sees before spending a byte
 * (§4.5), and what `parseManifest` then holds the manifest to.
 *
 * Pure, and separate from `prepareVideo` for one reason — this is the object
 * `isValidBody` has to accept and `parseManifest` has to agree with, so
 * test/video-compose.test.js checks the real one rather than a copy of it.
 */
export function videoBody({ built, mime, width, height, ms, poster, thumb }) {
  return {
    hash: built.hash,
    bytes: built.bytes.length,
    type: mime,
    width,
    height,
    ms,
    total: built.total,
    // An ordinary display-size image variant, on the image path and nowhere
    // else (§4.5): same budget, same transfer, same keep rule, same eviction.
    // No zoom version — a poster is a still of something already on screen.
    poster: variantEntry(poster),
    thumb,
  };
}

/**
 * Everything a post needs in order to carry this clip: the manifest, the
 * segments, the poster, and the signed description of all three.
 *
 * The poster is taken from the clip's own bytes rather than from the source
 * file, which makes it the same step on both composer paths and gives it the
 * dimensions the card will reserve. It also decodes the exact file a reader
 * will join out of these blobs (§4.5), so a browser whose recorder or muxer
 * wrote something unplayable is found here, by this device, rather than by
 * everybody who follows it — and a refusal of that kind is final (§4.5).
 */
export async function prepareVideo(produced) {
  // The poster comes first because it is also the measurement: the size the
  // frames decode at is what the post and the manifest go on to declare, and
  // they have to agree with each other exactly (§4.5).
  const whole = join(
    produced.pieces[0].bytes,
    produced.pieces.slice(1).map((piece) => piece.bytes),
  );
  const frame = await posterFrame(whole, produced.mime);
  const width = frame.width || produced.width;
  const height = frame.height || produced.height;
  const built = await buildManifest({ ...produced, width, height });
  const poster = await prepareImage(frame.blob);

  return {
    video: videoBody({ built, mime: produced.mime, width, height, ms: produced.ms, poster: poster.display, thumb: poster.thumb }),
    poster: poster.display,
    blobs: [...built.blobs, { hash: poster.display.hash, bytes: poster.display.bytes }],
    ms: produced.ms,
    total: built.total,
    notes: produced.notes ?? [],
  };
}

/** The post's `video` field. */
export function videoEntry(prepared, alt = '') {
  const entry = { ...prepared.video };
  if (alt.trim()) entry.alt = alt.trim();
  return entry;
}

/** Bytes a prepared video adds to this device: manifest, segments and poster. */
export const preparedVideoBytes = (prepared) => prepared.blobs.reduce((n, blob) => n + blob.bytes.length, 0);
