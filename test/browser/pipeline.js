// Browser tests for the image pipeline the composer uses (src/ui/lib/images.js):
// real decoding, resizing and encoding, in the real Web Worker.

import { test, assert, assertEqual } from './harness.js';
import { prepareImage, imageEntry, ImageError } from '../../src/ui/lib/images.js';
import { hashB64url } from '../../src/core/crypto.js';
import { concatBytes } from '../../src/core/encoding.js';
import { isValidBody, LIMITS } from '../../src/core/feed.js';

/** A File drawn on a canvas: a gradient with some texture, like a photo. */
async function photo(width, height, { type = 'image/jpeg', quality = 0.92, noise = 24, alpha = false, name = 'photo.jpg' } = {}) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!alpha) {
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#3b82f6');
    gradient.addColorStop(1, '#f97316');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.fillStyle = 'rgba(220, 38, 38, 0.6)';
    ctx.fillRect(width / 4, height / 4, width / 2, height / 2);
  }
  if (noise) {
    // Texture in tiles, so encoding has real detail to keep (a flat gradient compresses to nothing).
    const tile = ctx.getImageData(0, 0, 256, 256);
    for (let i = 0; i < tile.data.length; i += 4) {
      const n = (Math.random() - 0.5) * noise;
      tile.data[i] += n;
      tile.data[i + 1] += n;
      tile.data[i + 2] += n;
    }
    for (let y = 0; y < height; y += 256) for (let x = 0; x < width; x += 256) ctx.putImageData(tile, x, y);
  }
  ctx.fillStyle = '#fff';
  ctx.font = `700 ${Math.round(height / 8)}px sans-serif`;
  ctx.fillText('The Social', width / 10, height / 2);
  const blob = await canvas.convertToBlob({ type, quality });
  return new File([blob], name, { type });
}

/** Insert an EXIF block with this orientation right after the JPEG's start marker. */
async function withOrientation(file, orientation) {
  const jpeg = new Uint8Array(await file.arrayBuffer());
  const tiff = [0x49, 0x49, 0x2a, 0x00, 0x08, 0, 0, 0, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]; // "Exif\0\0" + TIFF
  const length = payload.length + 2;
  const app1 = new Uint8Array([0xff, 0xe1, length >> 8, length & 0xff, ...payload]);
  return new File([concatBytes(jpeg.subarray(0, 2), app1, jpeg.subarray(2))], 'rotated.jpg', { type: 'image/jpeg' });
}

const hasExif = (bytes) => {
  for (let i = 0; i < bytes.length - 5; i++) {
    if (bytes[i] === 0x45 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x69 && bytes[i + 3] === 0x66 && bytes[i + 4] === 0 && bytes[i + 5] === 0) return true;
  }
  return false;
};

async function rejects(promise, pattern) {
  try {
    await promise;
  } catch (err) {
    assert(err instanceof ImageError, `ImageError expected, got ${err}`);
    assert(pattern.test(err.message), `message "${err.message}" should match ${pattern}`);
    return;
  }
  throw new Error('expected a refusal');
}

test('Pipeline: a 12 MP photo becomes a 1280 px display and a 2560 px zoom version within budget', async () => {
  const prepared = await prepareImage(await photo(4000, 3000));
  assertEqual([prepared.display.width, prepared.display.height], [1280, 960], 'display size');
  assert(prepared.display.bytes.length <= LIMITS.imageBytes, `display ${prepared.display.bytes.length} bytes`);
  assert(prepared.zoom, 'zoom version made');
  assert(prepared.zoom.width > 1280 && prepared.zoom.width <= 2560, `zoom width ${prepared.zoom.width}`);
  assert(prepared.zoom.bytes.length <= LIMITS.zoomBytes, `zoom ${prepared.zoom.bytes.length} bytes`);
  assert(['image/webp', 'image/jpeg'].includes(prepared.display.type), prepared.display.type);
  assertEqual(prepared.display.hash, await hashB64url(prepared.display.bytes), 'display hash');
  assertEqual(prepared.zoom.hash, await hashB64url(prepared.zoom.bytes), 'zoom hash');
  assert(prepared.thumb.length >= 16 && prepared.thumb.length <= LIMITS.thumbLength, `thumb ${prepared.thumb.length} chars`);
  assert(isValidBody('post', { images: [imageEntry(prepared, 'A gradient')] }), 'a valid post entry');
});

test('Pipeline: EXIF orientation is applied, then all metadata is dropped', async () => {
  const source = await withOrientation(await photo(400, 200, { noise: 0 }), 6); // 6 = rotate 90° clockwise
  assert(hasExif(new Uint8Array(await source.arrayBuffer())), 'the source carries EXIF');
  const prepared = await prepareImage(source);
  assertEqual([prepared.display.width, prepared.display.height], [200, 400], 'turned upright');
  assertEqual(prepared.zoom, null, 'small source: no zoom version');
  assert(!hasExif(prepared.display.bytes), 'no EXIF in what is posted');
});

test('Pipeline: a small transparent PNG stays sharp (lossless WebP) and keeps its size', async () => {
  const prepared = await prepareImage(await photo(600, 400, { type: 'image/png', noise: 0, alpha: true, name: 'shot.png' }));
  assertEqual([prepared.display.width, prepared.display.height], [600, 400], 'size');
  assertEqual(prepared.zoom, null, 'no zoom version');
  assert(prepared.display.bytes.length <= 200 * 1024, 'within the target');
  if (prepared.display.type === 'image/webp') {
    // With transparency the file starts with an extended (VP8X) header and may carry
    // a colour profile (ICCP) before the image chunk: walk the RIFF chunks.
    const bytes = prepared.display.bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks = [];
    for (let at = 12; at + 8 <= bytes.length; at += 8 + view.getUint32(at + 4, true) + (view.getUint32(at + 4, true) & 1)) {
      chunks.push(String.fromCharCode(...bytes.subarray(at, at + 4)));
    }
    assert(chunks.includes('VP8L'), `lossless WebP expected, chunks: ${chunks.join(', ')}`);
  }
});

test('Pipeline: a GIF is accepted as a still image and flagged', async () => {
  const gif = Uint8Array.from(atob('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='), (c) => c.charCodeAt(0));
  const prepared = await prepareImage(new File([gif], 'dot.gif', { type: 'image/gif' }));
  assert(prepared.isGif, 'flagged as GIF');
  assertEqual([prepared.display.width, prepared.display.height], [1, 1], 'size');
});

test('Pipeline: a very tall image keeps a readable width', async () => {
  const prepared = await prepareImage(await photo(1000, 5000, { noise: 8 }));
  assertEqual([prepared.display.width, prepared.display.height], [960, 4800], 'short side capped at 960');
  assert(prepared.display.bytes.length <= LIMITS.imageBytes, 'within the cap');
});

test('Pipeline: non-images and unreadable files are refused with a reason', async () => {
  await rejects(prepareImage(new File(['hello'], 'notes.txt', { type: 'text/plain' })), /Only images/);
  await rejects(prepareImage(new File([new Uint8Array([1, 2, 3, 4])], 'broken.jpg', { type: 'image/jpeg' })), /can't open/);
});
