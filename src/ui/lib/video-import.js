// Importing a video file (DESIGN.md §4.6, tiers 1 and 2): re-encoded on this
// device to one rendition, cut into fragments as it is written.
//
// Why re-encode at all, for the two reasons an image is (§4.2): re-muxing
// rebuilds the container, so GPS position, device serial and capture time do
// not survive it, and re-encoding is the only way to bound the bitrate — a
// minute from a phone camera is 100–200 MB, against a ceiling of 25. The
// original file never leaves the device.
//
// **The encoder is WebCodecs**, through the platform's hardware encoder, and
// the library is only there for the part WebCodecs has no notion of: a
// container it can neither read nor write. That is mediabunny (MPL-2.0, no
// runtime dependencies) — the first dependency in the data path, which is why
// it lives here in src/ui/lib and never in src/core or src/net, and why it is
// behind a dynamic import: a device that only ever records (video-record.js)
// never downloads it.
//
// Three things it does that this design would otherwise have to:
//
//   - `fastStart: 'fragmented'` with `minimumFragmentDuration` equal to the
//     keyframe interval makes the fragment boundaries the segment boundaries of
//     §4.5. Nothing re-splits the encoder's output; mp4.js only has to find the
//     `moof` boxes it promised.
//   - a track is **copied, not re-encoded, unless something forces otherwise**,
//     so giving the `video` options and leaving `audio` alone passes the audio
//     through untouched. That is §4.6's way around Safari before 26, where
//     `VideoEncoder` exists and `AudioEncoder` does not, and it is documented
//     behaviour rather than a trick: at 128 kbps a minute of audio is a
//     megabyte and not worth re-encoding anyway.
//   - codec support is not asked about up front: with no `codec` set the
//     conversion picks one this device can encode, and if there is none the
//     track is discarded with a reason. So the support check is `isValid` and
//     `discardedTracks`, read below, and not a question asked in advance.
//
// What is *not* left to it: the metadata tags. Left alone, a conversion copies
// the source's tags to the output, which is most of what re-encoding was
// supposed to drop. `tags: {}` writes none.

// The library's own workers, from this origin rather than from a blob.
//
// Mediabunny builds a worker by making a blob: URL out of a function's source
// — which `worker-src 'self'` refuses (vite.config.js), and the refusal
// arrives as "Color/alpha merge worker error" in the middle of a conversion
// that was going fine. It ships a standalone worker bundle for exactly this,
// found through a well-known symbol, so the fix is to serve that file
// ourselves rather than to let blob: workers into the policy for everything.
// It is the classic-script bundle on purpose: mediabunny creates its workers
// without `type: 'module'`.
// Reached by path rather than by package name because the package's own
// `exports` field does not name it, so nothing can import it as
// `mediabunny/...`; Vite emits it as an ordinary asset of this build.
import mediabunnyWorkerUrl from '../../../node_modules/mediabunny/dist/bundles/mediabunny.worker.js?url';

import { LIMITS } from '../../core/feed.js';
import { VideoError, VIDEO_RULES, planVideo, sourceProblem, spreadDurations } from './video-sizes.js';
import { codecsOf } from './video-record.js';
import { segment } from './mp4.js';

/** Whether this device has the encoder at all (§4.6's table, as the device answers it). */
export const canEncode = () => typeof globalThis.VideoEncoder !== 'undefined';

/** Loaded on first import of a file, never on a device that only records. */
const mediabunny = async () => {
  globalThis[Symbol.for('mediabunny:workerUrl')] = new URL(mediabunnyWorkerUrl, import.meta.url).href;
  return import('mediabunny');
};

const discarded = (conversion, kind) =>
  (conversion.discardedTracks ?? []).filter((entry) => entry.track?.type === kind).map((entry) => entry.reason);

/**
 * Re-encode `file` into the pieces a post carries.
 *
 * @param {File|Blob} file
 * @param {object} [options]
 * @param {(fraction: number) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 * @returns the `produced` shape src/ui/lib/videos.js takes
 */
export async function importVideo(file, { onProgress, signal } = {}) {
  if (!canEncode()) {
    throw new VideoError('This browser cannot encode video. Record one here instead.', 'video.noEncoder');
  }
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality } = await mediabunny();

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  let track;
  let seconds;
  try {
    track = await input.getPrimaryVideoTrack();
    seconds = await input.computeDuration();
  } catch {
    throw new VideoError('This file could not be read as a video.', 'video.unreadable');
  }
  if (!track) throw new VideoError('This file has no video in it.', 'video.noVideoTrack');
  const source = {
    size: file.size,
    ms: Math.round((seconds ?? 0) * 1000),
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
  };
  const problem = sourceProblem(source);
  if (problem) throw problem;

  const hasAudio = Boolean(await input.getPrimaryAudioTrack());
  const plan = planVideo(source);
  const notes = [];
  if (plan.trimmed) notes.push('trimmed');

  /** One attempt. `reencodeAudio` is the whole AudioEncoder question (§4.6). */
  const attempt = async (reencodeAudio) => {
    const output = new Output({
      format: new Mp4OutputFormat({
        fastStart: 'fragmented',
        minimumFragmentDuration: VIDEO_RULES.fragmentMs / 1000,
      }),
      target: new BufferTarget(),
    });
    const options = {
      input,
      output,
      video: {
        width: plan.width,
        height: plan.height,
        fit: 'contain',
        quality: new Quality({ bitrate: VIDEO_RULES.bitrate }),
        // Equal to the fragment duration: this is what makes each segment
        // independently decodable and each one a seek point (§4.5).
        keyFrameInterval: VIDEO_RULES.fragmentMs / 1000,
        // Baked into the frames, not left in metadata: the post declares the
        // size the card reserves, and a rotation a player applies afterwards
        // would make that declaration a lie on half the clips a phone takes.
        allowTransformationMetadata: false,
      },
      // No `audio` key at all is the passthrough: the source's own AAC or Opus
      // frames are re-muxed untouched and no audio encoder is needed.
      ...(reencodeAudio ? { audio: { quality: new Quality({ bitrate: VIDEO_RULES.audioBitrate }) } } : {}),
      // Nothing of the source's own description travels with it.
      tags: {},
      showWarnings: false,
      ...(plan.trimmed ? { trim: { start: 0, end: plan.ms / 1000 } } : {}),
    };
    const conversion = await Conversion.init(options);
    if (!conversion.isValid || discarded(conversion, 'video').length) {
      const reason = discarded(conversion, 'video')[0] ?? 'the conversion is not valid';
      return { conversion, output, failed: new VideoError(`This video cannot be encoded here (${reason}).`, 'video.cannotEncode') };
    }
    return { conversion, output, failed: null };
  };

  // Audio passed through first. If the container will not take the source's
  // audio as it stands, re-encode it where there is an encoder for it; where
  // there is not — Safari before 26 — the clip is silent and the composer says
  // so, which is better than refusing a video somebody has waited for.
  let { conversion, output, failed } = await attempt(false);
  if (!failed && hasAudio && discarded(conversion, 'audio').length) {
    if (typeof globalThis.AudioEncoder !== 'undefined') {
      await conversion.cancel();
      ({ conversion, output, failed } = await attempt(true));
    }
    if (!failed && discarded(conversion, 'audio').length) notes.push('silent');
  }
  if (failed) throw failed;

  if (onProgress) conversion.onProgress = (fraction) => onProgress(Math.max(0, Math.min(1, fraction)));
  const abort = () => conversion.cancel();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await conversion.execute();
  } catch (err) {
    if (signal?.aborted) throw new VideoError('The encoding was stopped.', 'video.cancelled');
    throw new VideoError(err?.message ?? 'This video could not be encoded.', 'video.encodeFailed');
  } finally {
    signal?.removeEventListener('abort', abort);
  }
  if (signal?.aborted) throw new VideoError('The encoding was stopped.', 'video.cancelled');

  const bytes = new Uint8Array(output.target.buffer);
  if (bytes.length > LIMITS.videoBytes) {
    // The bitrate is chosen to land at about a tenth of this, so arriving here
    // means the encoder ignored it. Better said plainly than published as a
    // post every reader refuses before fetching a byte (§4.5).
    const mb = Math.round(LIMITS.videoBytes / (1024 * 1024));
    throw new VideoError(`This video came out over ${mb} MB.`, 'video.tooLarge', { max: mb });
  }

  let cut;
  try {
    cut = segment(bytes);
  } catch (err) {
    throw new VideoError(`This video was not written in fragments (${err.message}).`, 'video.notFragmented');
  }
  if (!cut.segments.length) throw new VideoError('This video was not written in fragments.', 'video.notFragmented');

  // Per-fragment durations the muxer does not report. They are cut at a fixed
  // duration, so all but the last are equal; spreading the signed length over
  // them is accurate to a frame and sums to it exactly, which is what
  // `videoProgress` needs (§7.4).
  const durations = spreadDurations(cut.segments.length, plan.ms);
  return {
    mime: 'video/mp4',
    codecs: codecsOf(await output.getMimeType()) ?? 'avc1.42E01E',
    width: plan.width,
    height: plan.height,
    ms: plan.ms,
    pieces: [{ bytes: cut.init, ms: 0 }, ...cut.segments.map((piece, i) => ({ bytes: piece, ms: durations[i] }))],
    notes,
  };
}
