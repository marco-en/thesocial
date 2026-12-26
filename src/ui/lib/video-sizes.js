// Size and shape rules for video posted from this device (DESIGN.md §4.6).
// Pure functions: no DOM, so test/video-compose.test.js checks them in Node.
//
//   one rendition      1280 px on the long side, ~1.2 Mbps, audio 128 kbps —
//                      a ladder means encoding the same minute several times
//                      on a device that has better things to do
//   segments           a fragment every 2 s, each well under the 1 MB blob
//                      ceiling the manifest's entries are bounded by (§4.5)
//   longer than a cap  trimmed to the first `videoMs`, never refused: a
//                      composer that rejects the clip somebody just shot has
//                      spent their time for nothing

import { LIMITS } from '../../core/feed.js';
import { SEGMENT_BYTES } from '../../core/videos.js';

/**
 * A reason a video can't be posted. `code` says which reason, so the interface
 * can translate it (src/ui/i18n/errors.js); `message` is the English wording,
 * which is what shows if a language has no entry for the code — the same
 * contract as ImageError (src/ui/lib/image-sizes.js).
 */
export class VideoError extends Error {
  constructor(message, code = null, params = {}) {
    super(message);
    this.code = code;
    this.params = params;
  }
}

export const VIDEO_RULES = Object.freeze({
  // A source bigger than this is refused before it is opened: a phone can pick
  // a 4K file of several gigabytes, and reading one to transcode it is how a
  // tab gets killed.
  maxFileBytes: 512 * 1024 * 1024,
  long: 1280, // the rendition's long side
  bitrate: 1_200_000, // video, bits per second
  audioBitrate: 128_000,
  // The fragment duration, which is also the keyframe interval: set equal, the
  // fragment boundaries are the segment boundaries (§4.6).
  fragmentMs: 2000,
  // How often the recorder is asked for data (§4.6 tier 1). Finer than a
  // fragment on purpose: chunks are grouped into segments afterwards, so a
  // two-second clip still yields an init piece and a segment, and a segment can
  // be closed on bytes as well as on time.
  chunkMs: 500,
  // No segment may exceed the blob ceiling: one over it can be neither stored
  // nor transferred (§4.5).
  segmentBytes: SEGMENT_BYTES,
  // A clip shorter than this is a mis-tap, not a post. Low enough that nobody
  // is kept waiting for permission to stop recording.
  minMs: 1000,
  // What the camera is asked for: already compressed, already reduced, already
  // chunked, and encoded while filming (§4.6).
  capture: Object.freeze({ width: 1280, height: 720, frameRate: 30 }),
});

/** An even number at least 2: encoders reject odd dimensions in chroma-subsampled formats. */
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * `width` × `height` scaled down (never up) so the long side fits the
 * rendition, with both sides even.
 */
export function fitVideoSize(width, height) {
  const longSide = Math.max(width, height);
  const scale = Math.min(1, VIDEO_RULES.long / longSide, LIMITS.imageSide / longSide);
  return { width: even(width * scale), height: even(height * scale) };
}

/**
 * Why a source can't be used ({ size, ms, width, height }), as a VideoError
 * the interface can translate; null if it is fine.
 *
 * Being over `videoMs` is deliberately not here: that is planVideo's business,
 * and the answer is a trim rather than a refusal.
 */
export function sourceProblem({ size, ms, width, height }) {
  const mb = Math.round(VIDEO_RULES.maxFileBytes / (1024 * 1024));
  if (size > VIDEO_RULES.maxFileBytes) {
    return new VideoError(`This file is over ${mb} MB.`, 'video.tooManyBytes', { max: mb });
  }
  if (!(width >= 1 && height >= 1)) return new VideoError('This file has no video in it.', 'video.noVideoTrack');
  if (!(ms >= VIDEO_RULES.minMs)) {
    return new VideoError('This clip is too short to post.', 'video.tooShort', { seconds: VIDEO_RULES.minMs / 1000 });
  }
  return null;
}

/**
 * What to make of a source: the rendition's size, and how much of it is kept.
 * A clip over the length limit is trimmed to the limit — `trimmed` says so, so
 * the composer can tell the person before they post rather than after.
 */
export function planVideo({ ms, width, height }) {
  const kept = Math.min(ms, LIMITS.videoMs);
  return { ...fitVideoSize(width, height), ms: kept, trimmed: kept < ms };
}

/** One Uint8Array out of several. */
export function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Group the recorder's chunks into the segments a manifest names: a new one
 * starts when the current one has reached `targetMs`, or when the next chunk
 * would take it over `maxBytes`.
 *
 * A chunk already over `maxBytes` is its own group and stays over it — nothing
 * here can split one, since a WebM cluster or an MP4 fragment is only whole.
 * The caller checks for that and says so; a bitrate this composer chose makes
 * it about twenty times too small to happen.
 *
 * @param {{bytes: Uint8Array, ms: number}[]} chunks
 * @returns {{bytes: Uint8Array, ms: number}[]}
 */
export function groupChunks(chunks, { maxBytes = VIDEO_RULES.segmentBytes, targetMs = VIDEO_RULES.fragmentMs } = {}) {
  const out = [];
  let parts = [];
  let bytes = 0;
  let ms = 0;
  const close = () => {
    if (!parts.length) return;
    out.push({ bytes: parts.length === 1 ? parts[0] : concat(parts), ms });
    parts = [];
    bytes = 0;
    ms = 0;
  };
  for (const chunk of chunks) {
    if (parts.length && (ms >= targetMs || bytes + chunk.bytes.length > maxBytes)) close();
    parts.push(chunk.bytes);
    bytes += chunk.bytes.length;
    ms += chunk.ms;
  }
  close();
  return out;
}

/**
 * `count` durations that add up to exactly `totalMs`, for segments whose own
 * timing the muxer did not report (the import path: fragments are cut at a
 * fixed duration, so they are all but the last one equal anyway).
 *
 * Exactly, because `videoProgress` sums these against the length the post
 * signed (src/core/videos.js): durations that fell short would leave a clip
 * that is entirely here reading "0:46 of 0:47 ready" for good.
 */
export function spreadDurations(count, totalMs) {
  const each = Math.max(1, Math.floor(totalMs / count));
  const out = new Array(count).fill(each);
  let left = totalMs - each * count;
  for (let i = 0; i < count && left > 0; i += 1) {
    out[i] += 1;
    left -= 1;
  }
  return out;
}
