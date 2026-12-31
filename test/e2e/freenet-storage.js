// The Social, running inside Freenet, keeping its data in the node.
//
// What this proves that the unit tests cannot. test/freenet-backend.test.js
// drives the backend against a fake store and says its logic is right; this
// says the app *starts* on one — the real delegate, the real WebSocket, and the
// real sandbox, where there is no IndexedDB and no Web Locks and the app's own
// preflight would otherwise stop it at the door (src/core/support.js).
//
// The reload is the point of it. A store that works until the tab closes is a
// cache, and an identity in a cache is an identity you lose. So the scenario is
// the smallest one that cannot pass by accident: make a profile, post, reload,
// and find both still there — no welcome form, and the post still in the feed —
// which can only happen if the identity and the log came back out of the node.
//
// The app is driven inside the shell's frame. That frame is sandboxed without
// `allow-same-origin`, so its origin is opaque, Chrome isolates it as a target
// of its own, and nothing addressed to the tab can see into it — hence
// `openPage(url, { frames: true })` and `page.frame()` (scripts/lib/chrome.js).
// Opening the frame's URL directly instead is not a way round it: the shell
// redirects back to itself, so the app only ever runs in the sandbox.
//
// Skipped with a line saying why, rather than failing, when `freenet`/`fdev`
// are not on PATH or the delegate has not been built: not every checkout has
// the Rust toolchain, and a test that cannot run should say so.

import assert from 'node:assert/strict';

import { COLLECT_ERRORS, freenetUnavailable, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7526;
const KEY_NAME = 'the-social-e2e-storage';
const POST_TEXT = 'Posted inside Freenet, kept in the node.';

const postExpr = (inner = '') =>
  `[...document.querySelectorAll('.post')].find((p) => p.querySelector('.post-text')?.textContent === ${JSON.stringify(POST_TEXT)})${inner}`;

/**
 * Bring the app up in the frame and report what it found there.
 * @returns {Promise<{ fatal: string|null, onboarded: boolean, postWasAlreadyThere: boolean, errors: string[] }>}
 */
async function visit(page) {
  const app = await page.frame({ timeout: 60_000 });

  // Either the app comes up or it says why it did not. Waiting for both at once
  // turns "the page never finished" into a readable failure.
  await app.waitFor(`document.querySelector('.fatal, .welcome input[name=name], .composer textarea, main, nav')`, {
    timeout: 90_000,
    message: 'the app, or its failure page, inside the container',
  });

  const fatal = await app.evaluate(`document.querySelector('.fatal')?.innerText ?? null`);
  if (fatal) return { fatal, onboarded: false, postWasAlreadyThere: false, errors: await app.evaluate('window.__errors ?? []') };

  // A welcome form means there was no identity to find. On a first visit that
  // is right; after a reload it would mean the store forgot.
  await app.waitFor(`document.querySelector('.welcome input[name=name], .composer textarea')`, {
    timeout: 60_000,
    message: 'the welcome form or the composer',
  });
  const onboarded = Boolean(await app.evaluate(`!!document.querySelector('.welcome input[name=name]')`));
  if (onboarded) {
    await app.fill('.welcome input[name=name]', 'Freenet');
    await app.fill('.welcome textarea[name=bio]', 'Stored in a delegate, not in IndexedDB.');
    await app.click('.welcome button[type=submit]');
    await app.waitFor(`document.querySelector('.composer textarea')`, { timeout: 60_000, message: 'the composer after onboarding' });
  }

  const postWasAlreadyThere = Boolean(await app.evaluate(`!!(${postExpr()})`));
  if (!postWasAlreadyThere) {
    await app.waitFor(`document.querySelector('.composer textarea')`, { message: 'the composer' });
    await app.fill('.composer textarea', POST_TEXT);
    await app.click('.composer button[type=submit]');
    await app.waitFor(postExpr(), { timeout: 60_000, message: 'the new post in the feed' });
  }

  return { fatal: null, onboarded, postWasAlreadyThere, errors: await app.evaluate('window.__errors ?? []') };
}

/**
 * @param chrome  the launched browser
 * @param note    called with a line when the scenario is skipped
 */
export async function runFreenetStorage({ chrome, note = console.log }) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped the Freenet store: ${why}`);
    return results;
  }

  let page;
  try {
    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME }, async ({ url }) => {
      page = await chrome.openPage(`${url}?lang=en`, { frames: true, before: COLLECT_ERRORS });
      const first = await visit(page);

      await step('the app starts inside a Freenet container, with no IndexedDB and no Web Locks', () => {
        assert.equal(first.fatal, null, `the app showed a failure page: ${first.fatal}`);
      });

      await step('a first visit has no identity, and makes one', () => {
        assert.equal(first.onboarded, true, 'the first visit should have been shown the welcome form');
        assert.equal(first.postWasAlreadyThere, false, 'nothing should have been in the feed yet');
      });

      await step('nothing is thrown about storage on the way', () => {
        const storage = first.errors.filter((e) => /IndexedDB|IDBFactory|SecurityError|NotSupportedError|navigator\.locks/i.test(e));
        assert.deepEqual(storage, [], 'the Freenet build should never reach for IndexedDB');
      });

      // The whole claim, in one action: throw the page away and open it again.
      await page.reload();
      const second = await visit(page);

      await step('after a reload the identity is still there: no welcome form', () => {
        assert.equal(second.fatal, null, `the app showed a failure page on reload: ${second.fatal}`);
        assert.equal(second.onboarded, false, 'a reload should not ask who you are again');
      });

      await step('after a reload the post is still there: the log came back out of the node', () => {
        assert.equal(second.postWasAlreadyThere, true, 'the post should have been in the feed without being made again');
      });
    });
  } catch (err) {
    results.push({ name: 'the Freenet store scenario', ok: false, error: err.message });
  } finally {
    await page?.close?.().catch?.(() => {});
  }

  return results;
}
