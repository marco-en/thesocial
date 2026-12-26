// The still a video card shows before anybody presses play (DESIGN.md §4.5,
// §4.6): the clip's first frame, drawn out of the clip itself.
//
// Taken from the produced bytes rather than from the file the person picked,
// for three reasons. It is one step for both composer paths. It has the
// dimensions the rendition actually has, which are the ones the card reserves
// a box for. And loading those bytes in a <video> is the only check there is
// that they decode at all — the same object URL, out of the same concatenation,
// that every reader will play (§4.5). A browser whose recorder or muxer wrote
// something no player accepts is caught here, on the device that wrote it,
// instead of by everybody who follows it; a reader's refusal of a video is
// final, so this is the last place the mistake is cheap.
//
// The *first* frame, and no seek: a fragmented file without an index can
// refuse to seek (test/spike/video/README.md), and a poster is not worth
// depending on that. Choosing a frame is §4.6's "chosen by the author", which
// is a later addition.

import { VideoError } from './video-sizes.js';

const DECODE_TIMEOUT_MS = 15_000;

const attempt = (canvas, type, quality) =>
  new Promise((resolve) => {
    // A throw and a null are the same answer — this type did not work — and
    // both have been seen: encoding a decoded video frame has its own paths
    // through a browser's image encoders, and one of them failing is not a
    // reason to lose somebody's clip.
    try {
      canvas.toBlob((blob) => resolve(blob?.type === type ? blob : null), type, quality);
    } catch {
      resolve(null);
    }
  });

/**
 * A canvas as a Blob, in the first format this browser will write.
 *
 * WebP first because it is the smallest, JPEG next because a video frame is a
 * photograph and never transparent, PNG last because every browser writes it.
 * Whichever lands is thrown away minutes later anyway: it is the source
 * `prepareImage` re-encodes into the poster that is actually posted, so the
 * choice costs a generation of quality on a still and nothing else.
 */
async function canvasBlob(canvas) {
  for (const [type, quality] of [
    ['image/webp', 0.92],
    ['image/jpeg', 0.92],
    ['image/png', undefined],
  ]) {
    const blob = await attempt(canvas, type, quality);
    if (blob) return blob;
  }
  throw new VideoError('Could not make a still of this video.', 'video.noPoster');
}

/**
 * The first frame of `bytes`, with the size the frames actually decode at:
 * `{ blob, width, height }`.
 *
 * Those dimensions are what the post and the manifest then both declare, rather
 * than what the camera or the encoder was asked for. The two agree in the
 * ordinary case; where they don't, nothing downstream could catch it — a post
 * and a manifest that agree with each other but not with the frames is a card
 * reserving the wrong box, and no reader can tell.
 *
 * @param {Uint8Array} bytes  the whole clip, init segment and fragments joined
 * @param {string} mime       'video/mp4' or 'video/webm'
 */
export async function posterFrame(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  // Attached, because some browsers will not decode for a detached element —
  // and out of the way, because this is not something to be seen.
  video.setAttribute('aria-hidden', 'true');
  Object.assign(video.style, { position: 'fixed', left: '-9999px', top: '0', width: '1px', height: '1px', opacity: '0' });
  document.body.appendChild(video);

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new VideoError('This video could not be read back after encoding.', 'video.notPlayable')),
        DECODE_TIMEOUT_MS,
      );
      const done = (err) => {
        clearTimeout(timer);
        err ? reject(err) : resolve();
      };
      video.onerror = () =>
        done(
          new VideoError(
            video.error?.message
              ? `This video could not be read back after encoding: ${video.error.message}`
              : 'This video could not be read back after encoding.',
            'video.notPlayable',
          ),
        );
      // loadeddata is the first frame available, which is the frame wanted.
      video.onloadeddata = () => (video.videoWidth > 0 ? done() : done(new VideoError('This file has no video in it.', 'video.noVideoTrack')));
      video.src = url;
      video.load();
    });

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    // `alpha: false`: a video frame is opaque, and saying so keeps every
    // encoder below off the transparency paths it would otherwise analyse.
    canvas.getContext('2d', { alpha: false }).drawImage(video, 0, 0, canvas.width, canvas.height);
    return { blob: await canvasBlob(canvas), width: canvas.width, height: canvas.height };
  } finally {
    video.removeAttribute('src');
    video.load(); // let the decoder go before the URL does
    video.remove();
    URL.revokeObjectURL(url);
  }
}
