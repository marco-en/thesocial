// Installing the app to a home screen: the manifest, the icons, and the two
// copies of the Content-Security-Policy that have to allow them.
//
// None of this is exercised by running the app — a manifest the browser
// refuses to fetch costs nothing visible, and an icon referenced by the wrong
// name just quietly isn't there. The browser test (test/e2e) covers the
// service worker, which does have observable behaviour; these are the checks
// that no amount of looking at the page would make.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

const manifest = JSON.parse(await read('public/manifest.webmanifest'));
const indexHtml = await read('index.html');

/** A PNG's width and height, out of the IHDR chunk that has to come first. */
async function pngSize(file) {
  const bytes = await readFile(path.join(ROOT, file));
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('the manifest has what a browser needs to offer an install', () => {
  assert.equal(manifest.name, 'The Social');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/);
  // Chrome wants a 192 and a 512 before it will install anything.
  for (const size of ['192x192', '512x512']) {
    assert.ok(
      manifest.icons.some((icon) => icon.sizes === size && (icon.purpose ?? 'any').split(' ').includes('any')),
      `no ${size} icon of purpose "any"`,
    );
  }
  // Without one, Android crops the square icon into whatever shape the
  // launcher uses and takes the corners of the mark with it.
  assert.ok(
    manifest.icons.some((icon) => (icon.purpose ?? '').split(' ').includes('maskable')),
    'no maskable icon',
  );
});

test('nothing in the manifest ties the app to one path', () => {
  // dist/ is built with `base: './'` so it runs from any path — the browser
  // tests serve it at /dist/. A manifest field resolves against the manifest's
  // own URL, so relative keeps that true and absolute would quietly break it
  // everywhere but the live site. `id` is absent for the same reason: it
  // resolves against the *origin*, and defaults to start_url, which is right.
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(!('id' in manifest), 'id resolves against the origin; let it default to start_url');
  for (const icon of manifest.icons) assert.match(icon.src, /^\.\//, `${icon.src} is not relative`);
});

test('every icon the manifest promises exists, at the size it claims', async () => {
  for (const icon of manifest.icons) {
    const file = path.posix.join('public', icon.src.replace(/^\.\//, ''));
    const [width, height] = icon.sizes.split('x').map(Number);
    assert.deepEqual(await pngSize(file), { width, height }, `${file} is not ${icon.sizes}`);
  }
});

test('the page links the manifest and the icons iOS reads instead of it', async () => {
  assert.match(indexHtml, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
  // Safari takes none of the manifest's icons for the home screen, and
  // `display: standalone` is `apple-mobile-web-app-capable` to it.
  assert.match(indexHtml, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png" \/>/);
  assert.match(indexHtml, /<meta name="apple-mobile-web-app-capable" content="yes" \/>/);
  assert.deepEqual(await pngSize('public/icons/apple-touch-icon.png'), { width: 180, height: 180 });

  for (const href of indexHtml.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="(\/icons\/[^"]+)"/g)) {
    await pngSize(path.posix.join('public', href[1]));
  }
});

// The policy is written twice on purpose — a <meta> tag for anyone serving
// dist/ from a host that sends no headers, and a header for the live site,
// which can also say frame-ancestors. public/_headers says to keep them in
// step, and warns that tightening one alone breaks the live site while every
// local check passes. This is that check.
test('the two copies of the Content-Security-Policy agree', async () => {
  const config = (await read('vite.config.js'))
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  const literal = config.match(/const CSP = \[([\s\S]*?)\]\.join\('; '\);/);
  assert.ok(literal, 'could not find the CSP array in vite.config.js');
  const meta = [...literal[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(meta.length >= 8, `only found ${meta.length} directives in vite.config.js`);

  const headers = (await read('public/_headers')).match(/^\s*Content-Security-Policy:\s*(.+)$/m);
  assert.ok(headers, 'no Content-Security-Policy in public/_headers');
  const header = headers[1].split('; ').map((directive) => directive.trim());

  // The header carries one directive the <meta> form cannot express, and is
  // otherwise the same policy in the same order.
  assert.deepEqual(
    header.filter((directive) => !directive.startsWith('frame-ancestors')),
    meta,
  );
  assert.ok(header.includes("frame-ancestors 'none'"));
});

test('the policy allows the manifest, the workers and a played video', async () => {
  for (const source of ['vite.config.js', 'public/_headers']) {
    const text = await read(source);
    // manifest-src falls back to default-src 'none': without it the browser
    // refuses the manifest and the app simply cannot be installed.
    assert.match(text, /manifest-src 'self'/, `${source} does not allow the manifest`);
    // The service worker and the image worker. They would fall back through
    // child-src to script-src 'self', but that chain has differed between
    // browsers and a worker that fails to register fails silently.
    assert.match(text, /worker-src 'self'/, `${source} does not allow workers`);
    // A video is an object URL for a file joined out of stored blobs
    // (DESIGN.md §4.5). Without this it falls back to default-src 'none' and
    // the element refuses it — "Media load rejected by URL safety check" —
    // while every image on the page, which has img-src, carries on fine.
    assert.match(text, /media-src blob:/, `${source} does not allow a played video`);
    // A push is a cross-origin POST to the vendor's push service
    // (docs/NOTIFICATIONS.md §5.2), so connect-src decides whether stage 5
    // works at all — and it fails in the one place nothing local would catch
    // it: the built, deployed page, where the policy is enforced.
    for (const origin of ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']) {
      assert.ok(text.includes(`https://${origin}`), `${source} does not allow pushing to ${origin}`);
    }
  }
});

// The Permissions-Policy is the other header that can only fail in
// production. An empty allowlist (`camera=()`) denies the page its own origin,
// so getUserMedia rejects with NotAllowedError and no prompt is ever shown:
// the recorder reports a refusal by somebody who was never asked, and nothing
// local reproduces it, because the dev server and `npm run preview` send no
// such header at all.
test('the permissions policy allows this origin its own camera and microphone', async () => {
  const line = (await read('public/_headers')).match(/^\s*Permissions-Policy:\s*(.+)$/m);
  assert.ok(line, 'no Permissions-Policy in public/_headers');
  const policy = Object.fromEntries(
    line[1].split(',').map((entry) => {
      const [feature, ...rest] = entry.split('=');
      return [feature.trim(), rest.join('=').trim()];
    }),
  );
  // Recording a clip (DESIGN.md §4.6) needs both: the camera to film, and the
  // microphone because refusing it here would make every clip silent with no
  // way for anybody to change that.
  for (const feature of ['camera', 'microphone']) {
    assert.equal(policy[feature], '(self)', `_headers does not allow this origin its own ${feature}`);
  }
  // Nothing in the app asks for these, and this header is the only place that
  // says so.
  for (const feature of ['geolocation', 'payment', 'usb']) {
    assert.equal(policy[feature], '()', `_headers no longer denies ${feature}`);
  }
});
