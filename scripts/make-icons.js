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
// The mark itself is scripts/lib/mark.js — three peers joined to each other and
// to nothing else — and the rasteriser is scripts/lib/raster.js, both shared
// with the link preview card (scripts/make-social-image.js). Everything here is
// a sampled signed distance field, which is why the edges are smooth at any
// size.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { paint, png } from './lib/raster.js';
import { mark } from './lib/mark.js';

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

await mkdir(OUT, { recursive: true });
for (const { file, size, span } of ICONS) {
  // The mark is drawn in pixels here, as the card draws it: a span given as a
  // fraction of the width is a circumradius of span/2 × size.
  const shape = mark([size / 2, size / 2], (span / 2) * size);
  const bytes = png(size, size, paint(size, size, () => BACKGROUND, [{ shape, colour: FOREGROUND }]));
  await writeFile(path.join(OUT, file), bytes);
  console.log(`${file}  ${size}×${size}  ${bytes.length} B`);
}
