// The app's icons, drawn from scratch — no dependencies, no binary assets to
// trust. Writes public/icons/*.png.
//
//   npm run icons
//
// The output is committed: the CI build (.github/workflows/cloudflare.yml) only
// runs `npm run build`, which copies public/ verbatim, so nothing regenerates
// these at deploy time. Run this when the mark or the brand colour changes, and
// commit what it writes.
//
// The mark is three peers joined to each other and to nothing else: no hub,
// because there is no server in the middle of this network (DESIGN.md §1). It
// is drawn as signed distance fields and sampled once per pixel, which is both
// the whole of the "rasteriser" below and the reason the edges are smooth.

import { deflateSync } from 'node:zlib';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

// theme.js: the light theme's primary. The glyph is white on it at any size.
const BACKGROUND = [0x4f, 0x46, 0xe5];
const FOREGROUND = [0xff, 0xff, 0xff];

/**
 * What to draw, per file.
 *
 * `span` is how much of the canvas width the triangle of node *centres*
 * crosses. A maskable icon is cropped by the launcher to a shape of its
 * choosing, and only the inner 80% of the width — a circle of radius 0.4 around
 * the centre — is guaranteed to survive; the small span keeps the whole mark
 * inside it with room to spare. The others are shown as given (iOS rounds the
 * corners itself), so they can fill more of the square.
 */
const ICONS = [
  { file: 'icon-32.png', size: 32, span: 0.6 },
  { file: 'apple-touch-icon.png', size: 180, span: 0.56 },
  { file: 'icon-192.png', size: 192, span: 0.56 },
  { file: 'icon-512.png', size: 512, span: 0.56 },
  { file: 'icon-maskable-512.png', size: 512, span: 0.46 },
];

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);

/** Distance from point p to the segment ab, all in unit coordinates. */
function distanceToSegment(p, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const lengthSquared = abx * abx + aby * aby;
  const t = lengthSquared === 0 ? 0 : clamp((apx * abx + apy * aby) / lengthSquared, 0, 1);
  const dx = apx - t * abx;
  const dy = apy - t * aby;
  return Math.hypot(dx, dy);
}

/**
 * The mark as a list of shapes in unit coordinates (0..1 across the canvas),
 * each a function giving its signed distance from a point: negative inside.
 */
function shapes(span) {
  const radius = span / 2; // circumradius of the triangle of node centres
  const node = radius * 0.42; // a node's own radius
  const link = radius * 0.13; // half the width of a link
  // Point up, then shift down by a quarter of the radius so that the shape's
  // bounding box — taller above the centroid than below it — sits centred in
  // the square rather than riding high in it.
  const centre = [0.5, 0.5 + radius * 0.25];
  const vertices = [-90, 30, 150].map((degrees) => {
    const radians = (degrees * Math.PI) / 180;
    return [centre[0] + radius * Math.cos(radians), centre[1] + radius * Math.sin(radians)];
  });

  const out = vertices.map((vertex) => (p) => Math.hypot(p[0] - vertex[0], p[1] - vertex[1]) - node);
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    out.push((p) => distanceToSegment(p, a, b) - link);
  }
  return out;
}

/** The icon as raw RGBA pixels, opaque everywhere. */
function render(size, span) {
  const field = shapes(span);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = [(x + 0.5) / size, (y + 0.5) / size];
      let distance = Infinity;
      for (const shape of field) distance = Math.min(distance, shape(p));
      // One pixel of feather, centred on the edge: the coverage of a pixel
      // whose centre is half a pixel inside the shape is 1, and half a pixel
      // outside it, 0. This is what antialiases the mark.
      const alpha = clamp(0.5 - distance * size, 0, 1);
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        pixels[offset + channel] = Math.round(BACKGROUND[channel] * (1 - alpha) + FOREGROUND[channel] * alpha);
      }
      pixels[offset + 3] = 0xff;
    }
  }
  return pixels;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One PNG chunk: length, type, data, CRC over type and data. */
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

/** Raw RGBA pixels to a PNG file: 8 bits a channel, no interlace, no filtering. */
function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: truecolour with alpha
  // 10, 11, 12: deflate, adaptive filtering, no interlace — all zero.

  // Each scanline is preceded by its filter type. Flat colour compresses well
  // enough unfiltered that choosing per line would not earn its complexity.
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

await mkdir(OUT, { recursive: true });
for (const { file, size, span } of ICONS) {
  const bytes = png(size, render(size, span));
  await writeFile(path.join(OUT, file), bytes);
  console.log(`${file}  ${size}×${size}  ${bytes.length} B`);
}
