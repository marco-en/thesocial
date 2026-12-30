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
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sleep } from '../../scripts/lib/chrome.js';

const WS_PORT = 7526;
const KEY_NAME = 'the-social-e2e-storage';
const ROOT = path.resolve(import.meta.dirname, '../..');
const POST_TEXT = 'Posted inside Freenet, kept in the node.';

/**
 * Installed in every frame before its own scripts, so that an error thrown
 * inside the sandbox is still readable from outside it: the tab's own error
 * collector sees nothing that happens in a target it is not attached to.
 */
const COLLECT_ERRORS = `
  window.__errors = [];
  window.addEventListener('error', (e) => window.__errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason && e.reason.message ? e.reason.message : e.reason)));
`;

const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.once('error', reject);
    p.once('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}:\n${out}`))));
  });

const onPath = (cmd) =>
  run('sh', ['-c', `command -v ${cmd}`])
    .then(() => true)
    .catch(() => false);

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

  if (!(await onPath('freenet')) || !(await onPath('fdev'))) {
    note('skipped the Freenet store: `freenet` and `fdev` are not on PATH');
    return results;
  }
  // The Freenet build, not the web one: inside a container the app must not
  // carry its own Content-Security-Policy, or it refuses the node's injected
  // WebSocket shim and can never reach the store (vite.config.js FOR_FREENET).
  const dist = path.join(ROOT, 'dist-freenet');
  if (!existsSync(path.join(dist, 'store.wasm'))) {
    note('skipped the Freenet store: dist-freenet/ is missing (npm run build:freenet)');
    return results;
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'the-social-freenet-'));
  const dirs = { config: path.join(tmp, 'config'), data: path.join(tmp, 'data'), log: path.join(tmp, 'log') };
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  const env = { ...process.env, CONFIG_DIR: dirs.config, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };

  let node;
  let page;
  try {
    // Its own port and directories, so an installed network node is untouched.
    node = spawn(
      'freenet',
      ['local', '--ws-api-port', String(WS_PORT), '--config-dir', dirs.config, '--data-dir', dirs.data, '--log-dir', dirs.log],
      { stdio: ['ignore', 'pipe', 'pipe'], env },
    );
    node.stdout.on('data', () => {});
    node.stderr.on('data', () => {});

    const deadline = Date.now() + 60_000;
    for (;;) {
      if (Date.now() > deadline) throw new Error('the node did not start listening');
      try {
        await fetch(`http://127.0.0.1:${WS_PORT}/`);
        break;
      } catch {
        await sleep(300);
      }
    }

    try {
      await run('fdev', ['website', 'init', KEY_NAME], { env });
    } catch (e) {
      if (!/exists/i.test(String(e))) throw e;
    }
    const published = await run('fdev', ['-p', String(WS_PORT), 'website', 'publish', dist, '--key', KEY_NAME], { env }).catch(
      async (e) => {
        if (/already|version/i.test(String(e))) return run('fdev', ['-p', String(WS_PORT), 'website', 'update', dist, '--key', KEY_NAME], { env });
        throw e;
      },
    );
    const siteKey = published.match(/contract\/web\/([1-9A-HJ-NP-Za-km-z]+)/)?.[1];
    if (!siteKey) throw new Error(`could not read the site key from:\n${published}`);
    const url = `http://127.0.0.1:${WS_PORT}/v1/contract/web/${siteKey}/?lang=en`;

    page = await chrome.openPage(url, { frames: true, before: COLLECT_ERRORS });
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
  } catch (err) {
    results.push({ name: 'the Freenet store scenario', ok: false, error: err.message });
  } finally {
    await page?.close?.().catch?.(() => {});
    node?.kill('SIGTERM');
    await sleep(500);
    node?.kill('SIGKILL');
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  return results;
}
