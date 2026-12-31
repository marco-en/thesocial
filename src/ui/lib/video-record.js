// Recording a clip in the app (DESIGN.md §4.6, tier 1 — and the one that
// should ship first).
//
// This needs no encoder of ours and no dependency. `MediaRecorder` over a
// constrained `getUserMedia` stream is already compressed, already reduced,
// already chunked, and encodes while filming, so there is no transcode to wait
// for — which on a phone is the difference between a composer somebody uses and
// a hot battery. It is also, probably, the common case.
//
// **The chunks are the segments.** Asked for data every `chunkMs`, the recorder
// hands back pieces whose concatenation is byte-for-byte the file it would have
// written in one go: the first carries the header every later one needs, which
// is exactly an initialisation segment, and the rest are media segments
// (§4.5). Nothing has to parse or re-split anything. The chunks are asked for
// finer than a segment wants to be and grouped afterwards (video-sizes.js), so
// that a segment can be closed on bytes as well as on time and so that a
// two-second clip still has an init piece and a segment to its name.
//
// WebM with VP8 or VP9 and Opus where the browser records it, MP4 with H.264
// and AAC where that is all there is (Safari). §14 leaves "which codecs" open;
// preferring the royalty-free pair where the device offers both is the position
// taken here, and it costs a reader nothing either way — release 1's player
// hands the joined file to <video>, which decodes what the same browser family
// just wrote.

import { inFreenetContainer } from '../../core/freenet-container.js';
import { LIMITS, VIDEO_TYPES } from '../../core/feed.js';
import { VideoError, VIDEO_RULES, groupChunks } from './video-sizes.js';

// Tried in order. Each names its codecs so that what goes in the manifest is
// known rather than guessed; the bare containers are last, for a browser that
// supports none of the explicit strings, and there `recorder.mimeType` is read
// back instead.
const CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/webm',
  'video/mp4',
];

/** The container a MIME type names, as a post may declare it. */
const containerOf = (mimeType) => VIDEO_TYPES.find((type) => mimeType.startsWith(type)) ?? null;

/**
 * The `codecs=` parameter of a MIME type, in the narrow form a manifest may
 * carry (src/core/videos.js): no quotes, no spaces.
 */
export function codecsOf(mimeType) {
  const found = /codecs\s*=\s*"?([^";]+)"?/i.exec(mimeType ?? '');
  if (!found) return null;
  const codecs = found[1].replace(/\s+/g, '');
  return /^[A-Za-z0-9][A-Za-z0-9.,_-]*$/.test(codecs) ? codecs : null;
}

/**
 * Whether this browser can record, and as what:
 * `{ ok, mimeType, type, codecs }`.
 */
export function recordingSupport() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { ok: false, mimeType: null, type: null, codecs: null };
  }
  for (const mimeType of CANDIDATES) {
    if (!MediaRecorder.isTypeSupported(mimeType)) continue;
    const type = containerOf(mimeType);
    if (type) return { ok: true, mimeType, type, codecs: codecsOf(mimeType) };
  }
  return { ok: false, mimeType: null, type: null, codecs: null };
}

/**
 * Whether the document's permissions policy lets this page use a feature.
 *
 * A `Permissions-Policy` header that names an empty allowlist — `camera=()` —
 * denies the feature to the page's *own* origin, not only to frames it embeds.
 * `getUserMedia` then rejects with the same `NotAllowedError` a person's
 * refusal gives, except that no prompt was ever shown: the app would tell
 * somebody the camera was refused by somebody who was never asked. Asking the
 * policy first is the only way to tell those two apart from in here.
 *
 * A browser that does not expose its policy is taken at its word and the
 * request is made as before.
 */
function allowedByPolicy(feature) {
  if (typeof document === 'undefined') return true;
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  return typeof policy?.allowsFeature === 'function' ? policy.allowsFeature(feature) : true;
}

/**
 * Whether a camera can be asked for at all. The composer offers the recorder
 * only where this is true, so a site whose headers forbid the camera is simply
 * a site without that button, rather than one with a button that can only
 * produce an error (§5.2 — the feature that is missing is the one missing).
 *
 * Inside a Freenet container the answer is no, and it is asked here rather
 * than left to the policy: the frame has an opaque origin, where
 * `getUserMedia` rejects with "SecurityError: Invalid security origin"
 * (measured). Chromium's own policy does say no there —
 * `allowsFeature('camera')` is false — but a browser that exposes no policy
 * API is taken at its word by the line above, and would then show a button
 * whose only possible outcome is that error.
 */
export const canUseCamera = () =>
  typeof navigator !== 'undefined' &&
  !inFreenetContainer() &&
  Boolean(navigator.mediaDevices?.getUserMedia) &&
  allowedByPolicy('camera');

/**
 * The camera and microphone, at the size §4.6 asks for.
 *
 * A refused microphone does not cost the recording: the stream is asked for
 * again without it and the clip is silent, which the composer says. Sending
 * somebody back to a permission dialog for a clip they can still post is the
 * kind of waiting this app does not do.
 */
export async function openCamera({ facing = 'user' } = {}) {
  if (!canUseCamera()) throw new VideoError('This browser has no camera this app can use.', 'video.noCamera');
  const video = { ...VIDEO_RULES.capture, facingMode: facing };
  // Where the policy forbids the microphone, the silent clip is the only
  // outcome available: ask for it directly rather than spend a round trip
  // being refused first.
  if (!allowedByPolicy('microphone')) {
    return { stream: await navigator.mediaDevices.getUserMedia({ video, audio: false }), silent: true };
  }
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ video, audio: true }), silent: false };
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'NotFoundError') {
      try {
        return { stream: await navigator.mediaDevices.getUserMedia({ video, audio: false }), silent: true };
      } catch {
        /* fall through to the error the camera itself gave */
      }
    }
    if (err?.name === 'NotAllowedError') throw new VideoError('The camera was not allowed.', 'video.cameraRefused');
    if (err?.name === 'NotFoundError') throw new VideoError('No camera was found.', 'video.noCamera');
    throw new VideoError(err?.message ?? 'The camera could not be opened.', 'video.cameraFailed');
  }
}

/** Every track of a stream, stopped: the light goes out when the dialog closes. */
export const closeCamera = (stream) => stream?.getTracks().forEach((track) => track.stop());

/**
 * Record `stream` until `stop()`, the length limit, or the byte limit.
 *
 * Returns `{ stop, cancel, done }`, `done` resolving to the `produced` shape
 * src/ui/lib/videos.js takes. `onTick(ms, bytes)` is called as data arrives, so
 * the dialog can show the clip growing against both ceilings.
 */
export function startRecording(stream, { onTick, silent = false } = {}) {
  const support = recordingSupport();
  if (!support.ok) throw new VideoError('This browser cannot record video.', 'video.noRecorder');

  const recorder = new MediaRecorder(stream, {
    mimeType: support.mimeType,
    videoBitsPerSecond: VIDEO_RULES.bitrate,
    audioBitsPerSecond: VIDEO_RULES.audioBitrate,
  });
  // Nearly the whole budget: a clip stopped at the ceiling is a clip, where one
  // refused for being a hundred kilobytes over is a minute of somebody's time.
  const byteCeiling = Math.floor(LIMITS.videoBytes * 0.97);

  const chunks = [];
  let bytes = 0;
  let at = 0; // wall clock of the last piece, so each chunk gets its own length
  let started = 0;
  let cancelled = false;
  let settle = null;
  let fail = null;
  let reading = Promise.resolve();
  const done = new Promise((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });

  const elapsed = () => Math.max(0, Math.round(performance.now() - started));
  const halt = () => {
    if (recorder.state !== 'inactive') recorder.stop();
  };
  const limit = setTimeout(halt, LIMITS.videoMs);

  recorder.ondataavailable = (event) => {
    if (!event.data?.size) return;
    const now = performance.now();
    const ms = Math.max(1, Math.round(now - at));
    at = now;
    bytes += event.data.size;
    // One at a time and in order: a Blob is read asynchronously, and the order
    // of these pieces is the video.
    reading = reading.then(async () => {
      chunks.push({ bytes: new Uint8Array(await event.data.arrayBuffer()), ms });
    });
    onTick?.(elapsed(), bytes);
    if (bytes >= byteCeiling) halt();
  };

  recorder.onerror = (event) => {
    clearTimeout(limit);
    fail(new VideoError(event?.error?.message ?? 'The recording stopped.', 'video.recordingFailed'));
  };

  recorder.onstop = async () => {
    clearTimeout(limit);
    const ms = Math.min(elapsed(), LIMITS.videoMs);
    await reading;
    if (cancelled) {
      settle(null);
      return;
    }
    try {
      settle(produce(chunks, { ms, support, recorder, stream, silent }));
    } catch (err) {
      fail(err);
    }
  };

  started = performance.now();
  at = started;
  recorder.start(VIDEO_RULES.chunkMs);

  return {
    stop: halt,
    cancel: () => {
      cancelled = true;
      halt();
    },
    done,
  };
}

/** The recorded chunks as the `produced` shape, grouped into segments. */
function produce(chunks, { ms, support, recorder, stream, silent }) {
  if (chunks.length < 2 || ms < VIDEO_RULES.minMs) {
    throw new VideoError('This clip is too short to post.', 'video.tooShort', { seconds: VIDEO_RULES.minMs / 1000 });
  }
  // Grouped to the fragment duration; but a clip of a couple of seconds is one
  // group, and a manifest needs an init piece *and* a segment — so where
  // grouping leaves too little, the chunks are the segments, which is what they
  // already were.
  let pieces = groupChunks(chunks);
  if (pieces.length < 2) pieces = chunks;
  // The init piece carries the header and the first moments of the clip, and
  // `videoProgress` reads durations off the media segments alone (§7.4). Its
  // time therefore goes to the first segment, so that a clip entirely here
  // reads as entirely here rather than stopping half a second short.
  pieces[1] = { ...pieces[1], ms: pieces[1].ms + pieces[0].ms };

  const settings = stream.getVideoTracks()[0]?.getSettings() ?? {};
  const mimeType = recorder.mimeType || support.mimeType;
  const type = containerOf(mimeType) ?? support.type;
  const codecs = codecsOf(mimeType) ?? support.codecs;
  if (!type || !codecs) {
    // Without a container and a codec string there is nothing truthful to put
    // in the manifest, and a manifest that lies is a video nobody can play.
    throw new VideoError('This browser recorded a format this app cannot describe.', 'video.unknownFormat');
  }
  const notes = silent ? ['silent'] : [];
  return {
    mime: type,
    codecs,
    width: settings.width ?? VIDEO_RULES.capture.width,
    height: settings.height ?? VIDEO_RULES.capture.height,
    ms,
    pieces,
    notes,
  };
}
