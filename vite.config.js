// Vite builds the app (React + Material UI) into dist/.
//
//   npm start          dev server with hot reload on http://localhost:8080
//   npm run build      production build in dist/ (static files, any host)
//
// Only the UI needs the build: src/core and src/net are plain ES modules that
// Node tests and test/browser/ load directly.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

/**
 * The commit this build came from, shown in the page footer so that anyone
 * looking at a running copy can say which one it is. A `+` marks a working tree
 * with uncommitted changes, where the hash alone would be a half-truth.
 *
 * Empty when there is no git to ask — a tarball, a build host without the
 * history — and the footer then simply leaves the line out, because an empty or
 * invented version is worse than none.
 */
function commit() {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const hash = git('rev-parse', '--short', 'HEAD').trim();
    const dirty = git('status', '--porcelain').trim() !== '';
    return dirty ? `${hash}+` : hash;
  } catch {
    return '';
  }
}

/**
 * Scripts only from this origin, never inline; network access limited to
 * WebSocket trackers (plus local ones for development and tests). WebRTC
 * connections are not governed by CSP.
 *
 * Styles may be inline: Material UI (Emotion) injects <style> elements at run
 * time. A nonce would not help on static hosting, where it can't change per
 * request. User content still never becomes markup: React renders it as text.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // blob: object URLs of stored images; data: their inline placeholders.
  "img-src 'self' data: blob:",
  // A video is only ever an object URL for a file joined out of blobs this
  // device holds (DESIGN.md §4.5) — never a URL, never an origin. Without the
  // directive it falls back to default-src 'none' and every <video> is
  // refused: "Media load rejected by URL safety check".
  "media-src blob:",
  // A push is an ordinary cross-origin POST to the browser vendor's own push
  // service (docs/NOTIFICATIONS.md §5.2) — which means CSP governs it, and
  // without these four origins the whole of stage 5 is refused by our own
  // policy before it reaches anybody's network. The list is what
  // `npm run probe:push` reports as the endpoint origin on each browser;
  // a vendor that moves is a line here, and a browser whose origin is not
  // here is one person who never gets woken, never an error anybody reads.
  "connect-src 'self' wss: ws://localhost:* ws://127.0.0.1:* https://fcm.googleapis.com https://updates.push.services.mozilla.com https://web.push.apple.com https://*.notify.windows.com",
  // The image worker (src/ui/lib/images.js) and the service worker. Both would
  // otherwise fall back through child-src to script-src, which allows them —
  // but that fallback chain has differed between browsers, and a worker that
  // silently fails to register is a page that silently stops working offline.
  "worker-src 'self'",
  // Without this the manifest falls back to default-src 'none' and the browser
  // refuses to fetch it, which costs the app nothing visible and the ability to
  // be installed entirely.
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

/**
 * Add the CSP to the built page only: the dev server needs an inline script
 * (React Fast Refresh) that this policy would block.
 */
function contentSecurityPolicy() {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    ],
  };
}

/**
 * The chunk the video encoder lives in (DESIGN.md §4.6), named rather than
 * left to Rollup so that the service worker can recognise it.
 *
 * It is the one part of a build that is fetched when it is first needed
 * instead of at install: about 200 kB gzipped against an app of some 300,
 * which every installed copy would otherwise pay for whether or not anybody on
 * that device ever imports a video file. Recording one needs none of it
 * (src/ui/lib/video-record.js), and on a phone recording is the common case.
 */
const DEFERRED_PREFIX = 'assets/video-encoder-';

/** Files in dist/ that the service worker must not precache as part of a build. */
const NOT_PRECACHED = new Set([
  '_headers', // Cloudflare configuration; never served
  'sw.js', // the worker itself, which the browser fetches outside the cache
  'trackers.json', // deliberately live, not versioned (src/sw.js, public/_headers)
  // The link preview card: 57 kB that only a crawler ever asks for. Precaching
  // it would make every install pay for a picture the app itself never shows.
  'social-preview.png',
]);

/** Every file under `dir`, as paths relative to it, sorted. */
async function filesIn(dir, prefix = '') {
  const entries = await readdir(path.join(dir, prefix), { withFileTypes: true });
  const out = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await filesIn(dir, relative)));
    else out.push(relative);
  }
  return out;
}

/**
 * Write dist/sw.js from the src/sw.js template, with the list of files this
 * build consists of and a hash naming it.
 *
 * It runs at `closeBundle` — the last hook there is — and reads the finished
 * dist/ from disk rather than the Rollup bundle, because half of what has to be
 * precached (the icons, the manifest, about.html) never enters the bundle: Vite
 * copies public/ verbatim, and the order in which it does that relative to the
 * earlier hooks is not ours to rely on. Reading the directory when the build is
 * over cannot be wrong about what the build produced.
 *
 * Build-only, like the CSP above: in development there is no dist/ and
 * registerServiceWorker() does nothing (src/register-sw.js).
 */
function serviceWorker() {
  return {
    name: 'service-worker',
    apply: 'build',
    async closeBundle() {
      const dist = path.join(ROOT, 'dist');
      const files = (await filesIn(dist)).filter((file) => !NOT_PRECACHED.has(file));
      // Two lists out of one build: what an install fetches, and what it
      // learns the name of now and fetches if it is ever asked for.
      const precache = files.filter((file) => !file.startsWith(DEFERRED_PREFIX));
      const deferred = files.filter((file) => file.startsWith(DEFERRED_PREFIX));
      const source = await readFile(path.join(ROOT, 'src', 'sw.js'), 'utf8');
      // src/sw-notify.js, inlined rather than imported: a worker built from a
      // template is one file (src/sw.js), and the per-build cache name and the
      // precache list both rest on that. It is a module in the tree all the
      // same, so what it holds is unit-tested rather than only read — see the
      // note at the top of it. `export` is the only thing in its way, and
      // stripping the keyword is the whole of the transformation.
      const notify = (await readFile(path.join(ROOT, 'src', 'sw-notify.js'), 'utf8')).replace(/^export (?=const |function )/gm, '');
      // The names in assets/ are already content hashes, so hashing the list
      // gives a new build a new name and an unchanged one the same name — and
      // the worker's own source is in it, so editing src/sw.js also counts as a
      // new build. Equal bytes, equal cache: a rebuild of unchanged sources
      // does not make every client re-download the app.
      const build = createHash('sha256').update(files.join('\n')).update(source).update(notify).digest('hex').slice(0, 12);

      for (const token of ["'__BUILD__'", '__PRECACHE__', '__DEFERRED__', '__NOTIFY__']) {
        if (!source.includes(token)) this.error(`src/sw.js no longer contains ${token}`);
      }
      if (/\bexport\b/.test(notify)) this.error('src/sw-notify.js has an export the inliner did not strip');
      const filled = source
        .replace("'__BUILD__'", JSON.stringify(build))
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2))
        .replace('__DEFERRED__', JSON.stringify(deferred, null, 2))
        .replace('__NOTIFY__', notify);
      await writeFile(path.join(dist, 'sw.js'), filled);
      this.info(`sw.js: ${precache.length} files precached, ${deferred.length} deferred, build ${build}`);
    },
  };
}

export default defineConfig({
  // Relative asset URLs: dist/ works from any path (the browser tests serve it at /dist/).
  base: './',
  plugins: [react(), contentSecurityPolicy(), serviceWorker()],
  // Read once, when the config loads: the dev server keeps the hash it started
  // with until it is restarted, which is what a long dev session wants anyway.
  define: { __COMMIT__: JSON.stringify(commit()) },
  // React + Material UI make one ~200 kB (gzip) bundle; split routes with lazy() once sections grow.
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // The encoder in a chunk of its own, under a name the service worker
        // can match (DEFERRED_PREFIX). It is already behind a dynamic import
        // (src/ui/lib/video-import.js); this only fixes what it is called, so
        // that a build can say which of its files is the one not to precache.
        manualChunks: (id) => (id.includes('node_modules/mediabunny') ? 'video-encoder' : undefined),
      },
    },
  },
  server: { port: 8080, strictPort: true },
  preview: { port: 8080, strictPort: true },
});
