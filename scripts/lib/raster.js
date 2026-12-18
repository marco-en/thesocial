// A tiny rasteriser and PNG writer, shared by the brand assets
// (scripts/make-icons.js, scripts/make-social-image.js). No dependencies and no
// binary assets to trust: every pixel either comes from a signed distance field
// evaluated here or from a background function.
//
// Coordinates are pixels with y pointing *down*, like a canvas, and angles are
// the usual atan2 ones in that space: -90° is up, 90° is down.
//
// A shape is a function from a point to its signed distance from the shape's
// edge, negative inside. That is all a layer needs: sampling it once per pixel
// and feathering the result over one pixel is the whole of the antialiasing.

import { deflateSync } from 'node:zlib';

export const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);

const radians = (degrees) => (degrees * Math.PI) / 180;

/** Distance from point p to the segment ab. */
export function distanceToSegment(p, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const lengthSquared = abx * abx + aby * aby;
  const t = lengthSquared === 0 ? 0 : clamp((apx * abx + apy * aby) / lengthSquared, 0, 1);
  return Math.hypot(apx - t * abx, apy - t * aby);
}

/** A disc: filled, radius r about centre c. */
export const disc = (c, r) => (p) => Math.hypot(p[0] - c[0], p[1] - c[1]) - r;

/** A stroked line from a to b, `width` thick, with round caps. */
export const stroke = (a, b, width) => (p) => distanceToSegment(p, a, b) - width / 2;

/** A stroked open path through the given points. */
export const path = (points, width) => {
  const segments = [];
  for (let i = 0; i + 1 < points.length; i++) segments.push(stroke(points[i], points[i + 1], width));
  return union(segments);
};

/** A stroked full circle of radius r about c. */
export const ring = (c, r, width) => (p) => Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r) - width / 2;

/**
 * A stroked arc of radius r about c, swept from `from` to `to` degrees in the
 * direction of increasing angle, with round caps. Points off either end measure
 * to the nearer cap, which is what gives the caps their shape.
 */
export function arc(c, r, from, to, width) {
  const sweep = ((((to - from) % 360) + 360) % 360) || 360;
  const ends = [from, from + sweep].map((angle) => [
    c[0] + r * Math.cos(radians(angle)),
    c[1] + r * Math.sin(radians(angle)),
  ]);
  return (p) => {
    const dx = p[0] - c[0];
    const dy = p[1] - c[1];
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const offset = (((angle - from) % 360) + 360) % 360;
    const distance =
      offset <= sweep
        ? Math.abs(Math.hypot(dx, dy) - r)
        : Math.min(Math.hypot(p[0] - ends[0][0], p[1] - ends[0][1]), Math.hypot(p[0] - ends[1][0], p[1] - ends[1][1]));
    return distance - width / 2;
  };
}

/** One shape covering all of them: the nearest edge wins. */
export const union = (shapes) => (p) => {
  let distance = Infinity;
  for (const shape of shapes) {
    const d = shape(p);
    if (d < distance) distance = d;
  }
  return distance;
};

/**
 * Paint `layers` over `background` and return the image as raw RGBA pixels,
 * opaque everywhere.
 *
 * `background` is a function from a point to an [r, g, b] triple, so a flat
 * colour and a gradient cost the same. Each layer is `{ shape, colour, alpha }`
 * and is composited in order; `alpha` defaults to 1.
 *
 * The feather is one pixel wide and centred on the edge: a pixel whose centre
 * lies half a pixel inside the shape is fully covered, half a pixel outside it,
 * not at all.
 */
export function paint(width, height, background, layers) {
  const pixels = Buffer.alloc(width * height * 4);
  const colour = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = [x + 0.5, y + 0.5];
      const under = background(p);
      colour[0] = under[0];
      colour[1] = under[1];
      colour[2] = under[2];
      for (const layer of layers) {
        const coverage = clamp(0.5 - layer.shape(p), 0, 1) * (layer.alpha ?? 1);
        if (coverage <= 0) continue;
        for (let channel = 0; channel < 3; channel++) {
          colour[channel] = colour[channel] * (1 - coverage) + layer.colour[channel] * coverage;
        }
      }
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) pixels[offset + channel] = Math.round(colour[channel]);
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

/**
 * Each scanline of a PNG carries a filter type, and the choice is the
 * difference between a gradient costing 300 kB and costing 30 kB: a smooth run
 * of pixels is nearly free once each is stored as its difference from its
 * neighbour. These are the five filters PNG defines, over one line of RGBA.
 */
const FILTERS = [
  (raw, prior, i, bpp) => raw[i],
  (raw, prior, i, bpp) => raw[i] - (i >= bpp ? raw[i - bpp] : 0),
  (raw, prior, i) => raw[i] - (prior ? prior[i] : 0),
  (raw, prior, i, bpp) => raw[i] - (((i >= bpp ? raw[i - bpp] : 0) + (prior ? prior[i] : 0)) >> 1),
  (raw, prior, i, bpp) => {
    const a = i >= bpp ? raw[i - bpp] : 0;
    const b = prior ? prior[i] : 0;
    const c = prior && i >= bpp ? prior[i - bpp] : 0;
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return raw[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
  },
];

/**
 * The filtered image data under one strategy: either a fixed filter for every
 * line, or `adaptive`, which chooses per line by the usual heuristic — the
 * filter whose output has the smallest sum of absolute signed values.
 */
function filtered(width, height, pixels, strategy) {
  const bpp = 4;
  const lineLength = width * bpp;
  const raw = Buffer.alloc(height * (lineLength + 1));
  const candidate = Buffer.alloc(lineLength);
  let prior = null;
  for (let y = 0; y < height; y++) {
    const line = pixels.subarray(y * lineLength, (y + 1) * lineLength);
    let chosen = strategy;
    let score = Infinity;
    if (strategy === 'adaptive') {
      for (let type = 0; type < FILTERS.length; type++) {
        let sum = 0;
        for (let i = 0; i < lineLength; i++) {
          const value = FILTERS[type](line, prior, i, bpp) & 0xff;
          sum += value < 128 ? value : 256 - value;
        }
        if (sum < score) {
          score = sum;
          chosen = type;
        }
      }
    }
    for (let i = 0; i < lineLength; i++) candidate[i] = FILTERS[chosen](line, prior, i, bpp) & 0xff;
    raw[y * (lineLength + 1)] = chosen;
    candidate.copy(raw, y * (lineLength + 1) + 1);
    prior = line;
  }
  return raw;
}

/**
 * Raw RGBA pixels to a PNG file: 8 bits a channel, no interlace.
 *
 * Which filter compresses best depends on what was drawn — flat colour deflates
 * to almost nothing unfiltered, a gradient only once each pixel is stored as a
 * difference — and guessing is both unnecessary and unreliable at these sizes:
 * every strategy is compressed and the smallest result wins. Leaving it to the
 * usual per-line heuristic alone made the flat icons a third larger.
 */
export function png(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: truecolour with alpha
  // 10, 11, 12: deflate, adaptive filtering, no interlace — all zero.

  let best = null;
  for (const strategy of [0, 1, 2, 3, 4, 'adaptive']) {
    const data = deflateSync(filtered(width, height, pixels, strategy), { level: 9 });
    if (!best || data.length < best.length) best = data;
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', best),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
