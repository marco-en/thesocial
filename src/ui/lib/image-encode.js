// Turns a picked file into the versions a post stores (DESIGN.md §4.2):
// decode with its EXIF orientation applied, scale down, re-encode as WebP
// (JPEG where the browser can't encode WebP) within each version's byte
// budget, and make the blurred placeholder.
//
// Re-encoding through a canvas drops all metadata, so GPS position, camera
// serial and capture time never leave the device.
//
// Uses only OffscreenCanvas and createImageBitmap: runs in a Worker (see
// image-worker.js) or, where workers can't, on the page.

import { IMAGE_RULES, ImageError, planImage, fitSize } from './image-sizes.js';

export { ImageError };

let webpEncodes = null; // learned on first use: can this browser's canvas write WebP?

/**
 * Draw `source` at w × h. Large reductions go in halving steps: one big
 * downscale skips pixels and looks jagged.
 */
function draw(source, w, h, opaque) {
  let current = source;
  while (current.width / 2 >= w && current.height / 2 >= h) {
    const half = new OffscreenCanvas(Math.round(current.width / 2), Math.round(current.height / 2));
    const ctx = half.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, half.width, half.height);
    current = half;
  }
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (opaque) {
    ctx.fillStyle = '#fff'; // JPEG has no transparency
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(current, 0, 0, w, h);
  return canvas;
}

/**
 * Encode `source` at w × h: a WebP Blob, or JPEG where WebP isn't supported.
 *
 * A browser can also refuse an encode it usually manages — Chromium's WebP
 * encoder merges colour and alpha on a thread of its own, and reports
 * "Color/alpha merge worker error" when it cannot have one, which a page that
 * has encoded a great many images can provoke. That is a reason to write a
 * JPEG, not to lose the picture, so a throw is the same answer here as an
 * unsupported type. It is not learned from: the next image gets WebP again,
 * because the failure is about this moment rather than this browser.
 */
async function encode(source, w, h, quality) {
  if (webpEncodes !== false) {
    let blob = null;
    try {
      blob = await draw(source, w, h, false).convertToBlob({ type: 'image/webp', quality });
    } catch {
      blob = null;
    }
    if (blob?.type === 'image/webp') {
      webpEncodes = true;
      return blob;
    }
    if (blob) webpEncodes = false; // e.g. older Safari: silently gives PNG
  }
  return draw(source, w, h, true).convertToBlob({ type: 'image/jpeg', quality });
}

/**
 * Encode one version within its budget: the first attempt under `target`,
 * else the smallest under `cap`, else null.
 */
async function fitBudget(source, size, { target, cap }) {
  let best = null;
  for (const [scale, quality] of IMAGE_RULES.attempts) {
    const width = Math.max(1, Math.round(size.width * scale));
    const height = Math.max(1, Math.round(size.height * scale));
    const blob = await encode(source, width, height, quality);
    const candidate = { blob, width, height };
    if (blob.size <= target) return candidate;
    if (blob.size <= cap && (!best || blob.size < best.blob.size)) best = candidate;
  }
  return best;
}

/** Screenshots and drawings stay sharp as lossless WebP when that fits the target. */
async function tryLossless(source, size, { target }) {
  if (webpEncodes === false) return null;
  let blob = null;
  try {
    blob = await draw(source, size.width, size.height, false).convertToBlob({ type: 'image/webp', quality: 1 });
  } catch {
    return null; // as above: an encoder that would not, this time
  }
  return blob.type === 'image/webp' && blob.size <= target ? { blob, width: size.width, height: size.height } : null;
}

/** The blurred placeholder: a tiny WebP (or JPEG) that fits in the post. */
async function placeholder(source) {
  const maxBytes = Math.floor((IMAGE_RULES.thumb.maxChars * 3) / 4);
  for (const [long, quality] of [
    [IMAGE_RULES.thumb.long, 0.5],
    [IMAGE_RULES.thumb.long, 0.3],
    [16, 0.3],
  ]) {
    const { width, height } = fitSize(source.width, source.height, { long });
    const blob = await encode(source, width, height, quality);
    if (blob.size <= maxBytes) return blob;
  }
  throw new ImageError('Could not make a preview of this image.', 'image.noPreview');
}

const result = async ({ blob, width, height }) => ({ bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type, width, height });

/**
 * File or Blob → { display, zoom | null, thumb }, where display and zoom are
 * { bytes: Uint8Array, type, width, height } and thumb is Uint8Array.
 * Throws ImageError with a message for the person.
 */
export async function encodeImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ImageError("This browser can't open this image format.", 'image.unreadable');
  }
  try {
    if (bitmap.width * bitmap.height > IMAGE_RULES.maxPixels) {
      const megapixels = IMAGE_RULES.maxPixels / 1_000_000;
      throw new ImageError(`This image is over ${megapixels} megapixels.`, 'image.tooManyPixels', { max: megapixels });
    }
    const plan = planImage(bitmap.width, bitmap.height);
    const lossless = file.type === 'image/png' ? await tryLossless(bitmap, plan.display, IMAGE_RULES.display) : null;
    const display = lossless ?? (await fitBudget(bitmap, plan.display, IMAGE_RULES.display));
    if (!display) throw new ImageError('This image stays too large even at a smaller size.', 'image.stillTooLarge');
    let zoom = plan.zoom ? await fitBudget(bitmap, plan.zoom, IMAGE_RULES.zoom) : null;
    if (zoom && zoom.width <= display.width) zoom = null; // shrunk to no gain: the display version will do
    const thumb = new Uint8Array(await (await placeholder(bitmap)).arrayBuffer());
    return { display: await result(display), zoom: zoom && (await result(zoom)), thumb };
  } finally {
    bitmap.close();
  }
}
