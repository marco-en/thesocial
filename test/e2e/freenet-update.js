// Does a new version of the app reach a tab that is already open inside a
// Freenet container?
//
// On the web a service worker answers that (test/e2e/update.js). There is no
// service worker here — the sandbox refuses to register one — so the page
// watches its own contract instead: a web container's state *is* the published
// app, and the node pushes it to every subscriber the moment `fdev website
// update` lands (src/freenet-update.js, docs/FREENET.md §7.3).
//
// So this test deploys. It publishes a marked build, runs it, publishes a
// second one behind the running app, and waits. Nobody presses anything: if
// the watch works the tab is already on the new build, and if it does not this
// scenario is the only thing that would ever say so — the app renders
// identically either way, which is exactly the problem.
//
// It also checks the restraint that makes taking a build unasked safe at all,
// the same one the worker obeys (src/new-build.js): a page somebody has
// touched is not reloaded under them, and the build held back that way is
// taken by the next load rather than lost.
//
// Skipped with a line saying why, rather than failing, when the tools or the
// Freenet build are missing.

import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { sleep } from '../../scripts/lib/chrome.js';
import { COLLECT_ERRORS, ROOT, freenetUnavailable, run, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7531;
const KEY_NAME = 'the-social-e2e-update';
/**
 * Long enough for a publish to be noticed, short enough to fail a run that is
 * stuck. The node serves the new archive about half a minute after the state
 * says so (docs/FREENET.md §7.2), and the page asks every three seconds, so
 * the floor here is tens of seconds rather than anything instant.
 */
const NOTICE_MS = 150_000;
/** And how long a page that must *not* reload is watched: past the lag above. */
const STAY_MS = 75_000;

/**
 * Mark the copy about to be published, so the page can say which build it is
 * running. Every build of the app renders the same; the version lives in the
 * contract's metadata, where nothing in the document can read it.
 */
async function mark(dir, name) {
  const file = path.join(dir, 'index.html');
  const html = await readFile(file, 'utf8');
  const marked = html
    .replace(/\s*<meta name="build" content="[^"]*" \/>/, '')
    .replace(/(\s*)<meta charset="utf-8" \/>/, `$1<meta name="build" content="${name}" />$1<meta charset="utf-8" />`);
  assert.notEqual(marked, html, 'could not mark index.html with a build name');
  await writeFile(file, marked);
}

/** Which build the app in this frame came from. */
const buildIn = (app) => app.evaluate(`document.querySelector('meta[name=build]')?.content ?? null`);

/** The app, up and running, in whatever frame the tab is showing now. */
async function appIn(page) {
  const app = await page.frame({ timeout: 60_000 });
  await app.waitFor(`document.querySelector('.fatal, .welcome input[name=name], .composer textarea')`, {
    timeout: 90_000,
    message: 'the app, or its failure page',
  });
  const fatal = await app.evaluate(`document.querySelector('.fatal')?.innerText ?? null`);
  if (fatal) throw new Error(`the app could not start inside the container: ${fatal}`);
  return app;
}

/**
 * @param chrome  the launched browser
 * @param note    called with a line when the scenario is skipped
 */
export async function runFreenetUpdate({ chrome, note = console.log }) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped the Freenet update: ${why}`);
    return results;
  }

  // A copy of the build, because publishing is editing: marking dist-freenet/
  // itself would leave the other scenarios reading a build this one wrote.
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'the-social-publish-'));
  const dist = path.join(tmp, 'dist');
  await cp(path.join(ROOT, 'dist-freenet'), dist, { recursive: true });
  await mark(dist, 'a');
  const env = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };
  const publish = async (name) => {
    await mark(dist, name);
    await run('fdev', ['-p', String(WS_PORT), 'website', 'update', dist, '--key', KEY_NAME], { env });
  };

  let page;
  try {
    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME, dist }, async ({ url }) => {
      page = await chrome.openPage(`${url}?profile=upd&lang=en`, { frames: true, before: COLLECT_ERRORS });
      let app = await appIn(page);

      await step('the app runs the version that was published', async () => {
        assert.equal(await buildIn(app), 'a');
      });

      await step('a version published under an open tab is taken without anybody asking', async () => {
        await publish('b');
        // The tab reloads itself, which destroys the frame and attaches a new
        // one: the old session is gone, so the frame is taken again rather
        // than reused.
        const deadline = Date.now() + NOTICE_MS;
        for (;;) {
          try {
            app = await appIn(page);
            if ((await buildIn(app)) === 'b') break;
          } catch {
            /* mid-reload: the frame is between targets */
          }
          if (Date.now() > deadline) throw new Error('the open tab never took the new version');
          await sleep(500);
        }
      });

      await step('a page somebody is using is not reloaded under them', async () => {
        // One keystroke is the whole rule: from here a reload would throw away
        // a draft the app keeps only in memory (src/new-build.js).
        await app.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))`);
        await publish('c');
        await sleep(STAY_MS);
        assert.equal(await buildIn(app), 'b', 'a touched page must stay on the build it is showing');
      });

      await step('the build it held back is there on the next load', async () => {
        await app.evaluate('location.reload()');
        const deadline = Date.now() + NOTICE_MS;
        for (;;) {
          try {
            app = await appIn(page);
            if ((await buildIn(app)) === 'c') break;
          } catch {
            /* mid-reload */
          }
          if (Date.now() > deadline) throw new Error('a reload did not get the current version');
          await sleep(500);
        }
      });

      await step('nothing was thrown on the way', async () => {
        const errors = await app.evaluate('window.__errors ?? []');
        assert.deepEqual(errors, [], `the page reported ${JSON.stringify(errors)}`);
      });
    });
  } catch (err) {
    results.push({ name: 'the Freenet update scenario', ok: false, error: err.message });
  } finally {
    await page?.close?.().catch?.(() => {});
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  return results;
}
