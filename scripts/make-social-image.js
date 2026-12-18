// The picture a link to The Social shows when it is pasted somewhere: the card
// in a chat app, a post, or GitHub's repository preview. Writes
// public/social-preview.png.
//
//   npm run social-image
//
// Like the icons (scripts/make-icons.js) it is drawn from scratch — the mark
// from scripts/lib/mark.js, the type from scripts/lib/letters.js — so the
// repository holds no binary asset nobody here can regenerate, and no font
// file. The output is committed: the build copies public/ verbatim and nothing
// regenerates it at deploy time. Run this when the mark, the brand colour or
// the wording changes, and commit what it writes.
//
// What it deliberately does *not* contain is anything about a particular post.
// A link to a post can never preview the post (DESIGN.md §4.4): chat apps run
// no JavaScript, the fragment that names the post is never sent to the host,
// and no server holds the post anyway. Every link therefore shows this same
// card, and it says what the app is rather than pretending to know more.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { paint, png } from './lib/raster.js';
import { mark } from './lib/mark.js';
import { letters, measure } from './lib/letters.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// 1200×630 is the size link previews are specified in, and comfortably over
// GitHub's minimum for a repository's social preview. Everything drawn stays
// well inside it, so the small differences in how each place crops the card
// never cut into the mark or the words.
const WIDTH = 1200;
const HEIGHT = 630;

// theme.js: the light theme's primary, and a darker indigo to fall away to.
// White on either end of that gradient is far past the contrast a reader needs.
const BRAND = [0x4f, 0x46, 0xe5];
const DEEP = [0x33, 0x2b, 0xa8];
const WHITE = [0xff, 0xff, 0xff];

const WORDMARK = 'The Social';
const TAGLINE = 'no servers · no owner · peer-to-peer';

/** A diagonal ramp from the brand colour to the deeper one. */
const background = (p) => {
  const t = (p[0] / WIDTH) * 0.55 + (p[1] / HEIGHT) * 0.45;
  return [0, 1, 2].map((channel) => BRAND[channel] + (DEEP[channel] - BRAND[channel]) * t);
};

const wordmarkSize = 116;
const taglineSize = 38;

const layers = [
  // The mark, centred above the words.
  { shape: mark([WIDTH / 2, 196], 100), colour: WHITE },
  {
    shape: letters(WORDMARK, {
      x: (WIDTH - measure(WORDMARK, wordmarkSize)) / 2,
      baseline: 446,
      size: wordmarkSize,
    }),
    colour: WHITE,
  },
  // Quieter than the wordmark, but it is still white on indigo: the alpha only
  // puts it second in the reading order.
  {
    shape: letters(TAGLINE, {
      x: (WIDTH - measure(TAGLINE, taglineSize)) / 2,
      baseline: 540,
      size: taglineSize,
      tracking: 0.07,
    }),
    colour: WHITE,
    alpha: 0.82,
  },
];

await mkdir(OUT, { recursive: true });
const file = 'social-preview.png';
const bytes = png(WIDTH, HEIGHT, paint(WIDTH, HEIGHT, background, layers));
await writeFile(path.join(OUT, file), bytes);
console.log(`${file}  ${WIDTH}×${HEIGHT}  ${(bytes.length / 1024).toFixed(1)} kB`);
