// Letters, drawn rather than set.
//
// The link preview card (scripts/make-social-image.js) needs type, and the one
// thing a generator with no dependencies cannot do is load a font: a system
// font would make the committed image depend on whoever ran the script, and
// shipping a font file would be a binary asset to trust and a licence to track.
//
// So this is a small geometric monoline alphabet — circles and strokes of one
// width, the same vocabulary the mark is drawn in (scripts/lib/mark.js), which
// is why the wordmark and the mark look like each other. It is not a text
// engine: there is no kerning, no hinting and no shaping, and only the glyphs
// below exist. Anything else throws, so a change to the card's wording fails
// here rather than silently dropping a letter.
//
// Glyphs live in em coordinates with y pointing **up** from the baseline, which
// is how type is normally described; `layout` flips them into the rasteriser's
// y-down pixel space.

import { arc, disc, path, ring, union } from './raster.js';

/** Proportions, as fractions of the em. */
export const METRICS = {
  xHeight: 0.5,
  cap: 0.7,
  ascender: 0.74,
  descender: -0.19,
  stroke: 0.092, // full width of every stroke
  tracking: 0.035, // added between glyphs
};

const BOWL = METRICS.xHeight / 2; // 0.25: a bowl spans baseline to x-height
const XH = METRICS.xHeight;
const CAP = METRICS.cap;
const ASC = METRICS.ascender;
const DESC = METRICS.descender;

/**
 * An `s` of any height: two overlapping bowls, open on opposite sides, joined
 * by a short diagonal spine. Two circles stacked without overlap would give a
 * glyph half as wide as the `o`; overlapping them keeps it in proportion.
 *
 * `top` is where the letter ends, `left` the left edge of its ink — the
 * stroke's own width included, so that the sidebearings come out even and the
 * letter does not sit against the one before it.
 */
function ess(top, left) {
  const r = top * 0.34;
  const cx = left + METRICS.stroke / 2 + r;
  const upper = top - r;
  const lower = r;
  const point = (cy, angle) => [
    cx + r * Math.cos((angle * Math.PI) / 180),
    cy + r * Math.sin((angle * Math.PI) / 180),
  ];
  return [
    { arc: [cx, upper, r, 15, 195] },
    { seg: [point(upper, 195), point(lower, 15)] },
    { arc: [cx, lower, r, 195, 15] },
  ];
}

/**
 * A `c` of any height: one bowl, open to the right. `left` is the left of the
 * bowl itself, so that it lines up with the `o`'s; the ink reaches half a
 * stroke further, as the `o`'s does.
 */
function cee(top, left) {
  const r = top / 2;
  return [{ arc: [left + r, r, r, 40, 320] }];
}

/**
 * The alphabet. Each entry is its advance width and the primitives it is drawn
 * from; `arc` sweeps anticlockwise from the first angle to the second.
 */
const GLYPHS = {
  ' ': { advance: 0.3, parts: [] },
  // A bowl's centre sits at x 0.325 so that the ink, the stroke's own width
  // included, is inset from both sides of the advance by the same amount.
  o: { advance: 0.65, parts: [{ ring: [0.325, BOWL, BOWL] }] },
  c: { advance: 0.63, parts: cee(XH, 0.075) },
  e: {
    advance: 0.63,
    // The crossbar meets the bowl where the bowl stops, at 10°.
    parts: [{ arc: [0.325, BOWL, BOWL, 10, 315] }, { seg: [[0.08, 0.293], [0.571, 0.293]] }],
  },
  a: { advance: 0.63, parts: [{ ring: [0.305, BOWL, BOWL] }, { seg: [[0.555, 0], [0.555, XH]] }] },
  s: { advance: 0.52, parts: ess(XH, 0.044) },
  i: { advance: 0.28, parts: [{ seg: [[0.14, 0], [0.14, XH]] }, { dot: [0.14, 0.675, 0.055] }] },
  j: {
    advance: 0.28,
    parts: [
      { seg: [[0.19, XH], [0.19, -0.02]] },
      { arc: [0.02, -0.02, 0.17, 270, 360] },
      { dot: [0.19, 0.675, 0.055] },
    ],
  },
  l: { advance: 0.28, parts: [{ seg: [[0.14, 0], [0.14, ASC]] }] },
  t: { advance: 0.42, parts: [{ seg: [[0.2, 0], [0.2, 0.66]] }, { seg: [[0.02, XH], [0.38, XH]] }] },
  f: {
    advance: 0.42,
    parts: [{ arc: [0.37, 0.57, 0.17, 90, 180] }, { seg: [[0.2, 0], [0.2, 0.57]] }, { seg: [[0.02, XH], [0.4, XH]] }],
  },
  // The arch springs from the stem at x-height's halfway point, which is the
  // bowl's centre line: the same curve as the top half of an `o`.
  n: {
    advance: 0.65,
    parts: [{ seg: [[0.075, 0], [0.075, XH]] }, { arc: [0.325, BOWL, BOWL, 0, 180] }, { seg: [[0.575, 0], [0.575, BOWL]] }],
  },
  m: {
    advance: 1.0,
    parts: [
      { seg: [[0.075, 0], [0.075, XH]] },
      { arc: [0.25, 0.325, 0.175, 0, 180] },
      { seg: [[0.425, 0], [0.425, 0.325]] },
      { arc: [0.6, 0.325, 0.175, 0, 180] },
      { seg: [[0.775, 0], [0.775, 0.325]] },
    ],
  },
  h: {
    advance: 0.65,
    parts: [{ seg: [[0.075, 0], [0.075, ASC]] }, { arc: [0.325, BOWL, BOWL, 0, 180] }, { seg: [[0.575, 0], [0.575, BOWL]] }],
  },
  u: {
    advance: 0.65,
    parts: [{ seg: [[0.075, XH], [0.075, BOWL]] }, { arc: [0.325, BOWL, BOWL, 180, 360] }, { seg: [[0.575, XH], [0.575, 0]] }],
  },
  r: { advance: 0.44, parts: [{ seg: [[0.075, 0], [0.075, XH]] }, { arc: [0.325, BOWL, BOWL, 55, 180] }] },
  b: { advance: 0.65, parts: [{ ring: [0.325, BOWL, BOWL] }, { seg: [[0.075, 0], [0.075, ASC]] }] },
  d: { advance: 0.65, parts: [{ ring: [0.325, BOWL, BOWL] }, { seg: [[0.575, 0], [0.575, ASC]] }] },
  p: { advance: 0.65, parts: [{ ring: [0.325, BOWL, BOWL] }, { seg: [[0.075, DESC], [0.075, XH]] }] },
  q: { advance: 0.65, parts: [{ ring: [0.325, BOWL, BOWL] }, { seg: [[0.575, DESC], [0.575, XH]] }] },
  // The tail hangs from the right stem and hooks left under the bowl.
  g: {
    advance: 0.65,
    parts: [{ ring: [0.325, BOWL, BOWL] }, { seg: [[0.575, -0.09], [0.575, XH]] }, { arc: [0.395, -0.09, 0.18, 180, 360] }],
  },
  k: {
    advance: 0.6,
    parts: [
      { seg: [[0.075, 0], [0.075, ASC]] },
      { seg: [[0.53, XH], [0.11, 0.16]] },
      { seg: [[0.25, 0.27], [0.55, 0]] },
    ],
  },
  v: { advance: 0.58, parts: [{ seg: [[0.02, XH], [0.29, 0], [0.56, XH]] }] },
  w: { advance: 0.86, parts: [{ seg: [[0.02, XH], [0.23, 0], [0.42, 0.38], [0.61, 0], [0.82, XH]] }] },
  x: { advance: 0.58, parts: [{ seg: [[0.04, 0], [0.54, XH]] }, { seg: [[0.04, XH], [0.54, 0]] }] },
  y: { advance: 0.58, parts: [{ seg: [[0.02, XH], [0.3, 0.04]] }, { seg: [[0.56, XH], [0.17, DESC]] }] },
  z: { advance: 0.56, parts: [{ seg: [[0.05, XH], [0.51, XH], [0.05, 0], [0.51, 0]] }] },

  // Capitals: the same shapes at cap height.
  T: { advance: 0.64, parts: [{ seg: [[0.02, CAP], [0.62, CAP]] }, { seg: [[0.32, 0], [0.32, CAP]] }] },
  S: { advance: 0.67, parts: ess(CAP, 0.05) },
  C: { advance: 0.78, parts: cee(CAP, 0.05) },
  O: { advance: 0.82, parts: [{ ring: [0.41, CAP / 2, CAP / 2] }] },
  A: {
    advance: 0.74,
    parts: [{ seg: [[0.03, 0], [0.37, CAP], [0.71, 0]] }, { seg: [[0.155, 0.25], [0.585, 0.25]] }],
  },
  N: {
    advance: 0.76,
    parts: [{ seg: [[0.075, 0], [0.075, CAP]] }, { seg: [[0.075, CAP], [0.685, 0]] }, { seg: [[0.685, 0], [0.685, CAP]] }],
  },
  I: { advance: 0.28, parts: [{ seg: [[0.14, 0], [0.14, CAP]] }] },
  H: {
    advance: 0.76,
    parts: [
      { seg: [[0.075, 0], [0.075, CAP]] },
      { seg: [[0.685, 0], [0.685, CAP]] },
      { seg: [[0.075, CAP / 2], [0.685, CAP / 2]] },
    ],
  },
  E: {
    advance: 0.66,
    parts: [
      { seg: [[0.075, 0], [0.075, CAP]] },
      { seg: [[0.075, CAP], [0.59, CAP]] },
      { seg: [[0.075, CAP / 2], [0.52, CAP / 2]] },
      { seg: [[0.075, 0], [0.59, 0]] },
    ],
  },
  L: { advance: 0.6, parts: [{ seg: [[0.075, CAP], [0.075, 0], [0.55, 0]] }] },
  P: {
    advance: 0.7,
    parts: [{ seg: [[0.075, 0], [0.075, CAP]] }, { arc: [0.075, CAP - 0.19, 0.19, 270, 90] }],
  },
  M: {
    advance: 0.94,
    parts: [
      { seg: [[0.075, 0], [0.075, CAP]] },
      { seg: [[0.075, CAP], [0.445, 0.1], [0.815, CAP]] },
      { seg: [[0.815, 0], [0.815, CAP]] },
    ],
  },
  W: { advance: 1.0, parts: [{ seg: [[0.03, CAP], [0.27, 0], [0.5, 0.46], [0.73, 0], [0.97, CAP]] }] },

  // Punctuation.
  '.': { advance: 0.3, parts: [{ dot: [0.15, 0.05, 0.055] }] },
  ',': { advance: 0.3, parts: [{ dot: [0.15, 0.05, 0.055] }, { seg: [[0.15, 0.05], [0.08, -0.11]] }] },
  '·': { advance: 0.38, parts: [{ dot: [0.19, BOWL, 0.055] }] },
  ':': { advance: 0.3, parts: [{ dot: [0.15, 0.05, 0.055] }, { dot: [0.15, XH - 0.05, 0.055] }] },
  '-': { advance: 0.42, parts: [{ seg: [[0.06, BOWL], [0.36, BOWL]] }] },
  '’': { advance: 0.28, parts: [{ seg: [[0.14, ASC], [0.08, ASC - 0.16]] }] },
};

const glyph = (character) => {
  const found = GLYPHS[character];
  if (!found) throw new Error(`scripts/lib/letters.js has no glyph for ${JSON.stringify(character)}`);
  return found;
};

/** How wide `text` is at `size` pixels an em, with the tracking applied. */
export function measure(text, size, tracking = METRICS.tracking) {
  const characters = [...text];
  const advances = characters.reduce((total, character) => total + glyph(character).advance, 0);
  return (advances + tracking * Math.max(0, characters.length - 1)) * size;
}

/**
 * `text` as one shape, with its baseline at `baseline` and its left edge at `x`,
 * both in pixels. `weight` scales the stroke width — 1 is the alphabet's own.
 *
 * The em's y-up coordinates are flipped here, which also reverses the direction
 * an angle turns in: an arc swept anticlockwise in the glyph is swept
 * clockwise on the canvas, so its two angles are negated and exchanged.
 */
export function letters(text, { x, baseline, size, weight = 1, tracking = METRICS.tracking }) {
  const width = METRICS.stroke * size * weight;
  const shapes = [];
  let pen = x;
  for (const character of [...text]) {
    const { advance, parts } = glyph(character);
    const at = ([ex, ey]) => [pen + ex * size, baseline - ey * size];
    for (const part of parts) {
      if (part.seg) shapes.push(path(part.seg.map(at), width));
      else if (part.ring) shapes.push(ring(at([part.ring[0], part.ring[1]]), part.ring[2] * size, width));
      else if (part.dot) shapes.push(disc(at([part.dot[0], part.dot[1]]), part.dot[2] * size + width / 2));
      else if (part.arc) {
        const [cx, cy, r, from, to] = part.arc;
        shapes.push(arc(at([cx, cy]), r * size, -to, -from, width));
      }
    }
    pen += (advance + tracking) * size;
  }
  return union(shapes);
}
