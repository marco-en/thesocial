// Does a new build actually reach a running app?
//
// This is the failure the whole arrangement exists to prevent, and it is the
// one no amount of looking can rule out: a service worker that only ever waits
// serves the old build out of the old cache, forever, while every reload looks
// like it worked. The browser only activates a waiting worker when the
// registration has no controlled client left, and a reload never is that
// moment — the replacement page exists before the old one is gone.
//
// So this test deploys. It serves a copy of dist/ as "build a", lets the worker
// install and take control, edits that copy into "build b" behind the running
// app, and then does the only thing anybody does: presses reload. The app must
// come back on build b.
//
// It also checks the restraint that makes taking a build early safe at all —
// a page somebody has already typed into is not reloaded under them — and that
// the build held back that way is taken by the next load rather than lost.
//
// A copy rather than dist/ itself, and a server of its own, because the point
// is to change the files under a browser that has them cached: doing that to
// the directory the other tests are reading, on the origin they are using,
// would be changing the app out from under them too.

import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from '../../scripts/serve.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Make the served copy be build `name`.
 *
 * Two files, because a real build changes both and the worker only notices one
 * of them: `dist/sw.js` carries the cache name, and nothing about a new
 * `index.html` would reach a browser that is answering from the old cache. In
 * an ordinary build the names in assets/ change, which changes the file list,
 * which changes the hash — here the file list is deliberately identical so that
 * the precache still succeeds, and only the hash is rewritten.
 *
 * The marker in the document is how the page says which build is running: the
 * app renders the same either way, and that is exactly the problem.
 */
async function publish(dir, name) {
  const indexPath = path.join(dir, 'index.html');
  const index = await readFile(indexPath, 'utf8');
  const marked = index.replace(
    /(\s*<meta name="build"[^>]*>)?\n(\s*)<meta charset="utf-8" \/>/,
    `\n$2<meta name="build" content="${name}" />\n$2<meta charset="utf-8" />`,
  );
  // A silent miss here would make every assertion below read the wrong thing,
  // so it is an error rather than a build that looks identical to the last.
  assert.notEqual(marked, index, 'could not mark index.html with a build name');
  await writeFile(indexPath, marked);

  const swPath = path.join(dir, 'sw.js');
  const sw = await readFile(swPath, 'utf8');
  // The build writes it with JSON.stringify, so it is double-quoted in dist/
  // and single-quoted in the src/sw.js template; match either.
  const renamed = sw.replace(/const BUILD = (['"])[^'"]*\1;/, `const BUILD = 'test-${name}';`);
  assert.notEqual(renamed, sw, 'could not rename the build in sw.js');
  await writeFile(swPath, renamed);
}

/** Which build the page is showing, read from the document it was served. */
// Parenthesised as a whole: it is compared against in the expressions below,
// and `||` binds looser than `===`, so without them `x || null === 'b'` reads
// as `x || (null === 'b')` and is always the build the page started on.
const BUILD_IN_PAGE = `(((document.querySelector('meta[name=build]') || {}).content) || null)`;

/**
 * @param chrome  the launched browser
 */
export async function runUpdate({ chrome }) {
  const results = [];
  const step = async (name, fn) => {
    const started = Date.now();
    try {
      await fn();
      results.push({ name, ok: true, ms: Date.now() - started });
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
    }
  };

  const dir = await mkdtemp(path.join(os.tmpdir(), 'the-social-deploy-'));
  await cp(path.join(ROOT, 'dist'), dir, { recursive: true });
  await publish(dir, 'a');

  const server = await startServer({ port: 0, root: dir });
  const url = `http://127.0.0.1:${server.address().port}/?profile=update&lang=en&node=off`;
  let page;

  try {
    await step('the first visit installs the worker, and is not reloaded under', async () => {
      page = await chrome.openPage(url);
      await page.waitFor(`navigator.serviceWorker.ready.then(() => true)`, {
        timeout: 30_000,
        message: 'the worker to activate',
      });
      // Nothing was controlling this page, so nothing was holding it on an old
      // build: a first install must not reload anybody.
      assert.equal(await page.evaluate(BUILD_IN_PAGE), 'a');
    });

    if (!page) return results;

    await step('the second visit is served by the worker', async () => {
      await page.reload();
      await page.waitFor(`Boolean(navigator.serviceWorker.controller)`, { message: 'a controlling worker' });
      assert.equal(await page.evaluate(BUILD_IN_PAGE), 'a');
    });

    await step('a reload after a deploy lands on the new build', async () => {
      await publish(dir, 'b');
      await page.reload();
      // Two loads, one press: the reload is served from the old cache, finds
      // the new worker, takes it and reloads itself. What matters is that the
      // person pressed reload once and ended up on the new build.
      const build = await page.waitFor(`${BUILD_IN_PAGE} === 'b' && 'b'`, {
        timeout: 30_000,
        message: 'the new build after one reload',
      });
      assert.equal(build, 'b');
    });

    await step('and the new build is the only one cached', async () => {
      const names = await page.waitFor(`caches.keys().then((names) => names.length === 1 && names.join(','))`, {
        message: 'exactly one cached build',
      });
      assert.equal(names, 'the-social/test-b');
    });

    await step('the app still runs after the swap', async () => {
      await page.waitFor(`document.querySelector('.welcome input[name=name]')`, {
        timeout: 30_000,
        message: 'the welcome form on the new build',
      });
    });

    await step('a page somebody has typed into is not reloaded under them', async () => {
      // A real key, through the browser's own input path, is what the page is
      // watching for: it means a draft may exist, and a draft lives only in the
      // page (src/ui/state/usePersistentState.js).
      await page.press('Tab');
      await publish(dir, 'c');
      await page.evaluate(`navigator.serviceWorker.getRegistration().then((r) => r.update())`);
      const waiting = await page.waitFor(
        `navigator.serviceWorker.getRegistration().then((r) => Boolean(r.waiting))`,
        { timeout: 30_000, message: 'build c to install and wait' },
      );
      assert.equal(waiting, true, 'the new build did not install');
      assert.equal(await page.evaluate(BUILD_IN_PAGE), 'b', 'the page did not stay on the build it was showing');
    });

    await step('the held-back build is taken by the next load', async () => {
      await page.reload();
      const build = await page.waitFor(`${BUILD_IN_PAGE} === 'c' && 'c'`, {
        timeout: 30_000,
        message: 'the waiting build after a reload',
      });
      assert.equal(build, 'c');
    });

    await step('nothing in the page failed except the network', async () => {
      // No tracker is reachable from this origin, which is the whole of what is
      // expected to fail here.
      const unexpected = page.errors.filter((error) => !/Failed to fetch|NetworkError|ERR_|WebSocket|tracker/i.test(error));
      assert.deepEqual(unexpected, [], unexpected.join('\n'));
    });
  } finally {
    if (page) await page.close().catch(() => {});
    server.close();
    server.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
  }

  return results;
}
