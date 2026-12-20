// Does the driver still fit the app? (docs/SEED.md §7)
//
// The seed drives the page through class names the UI happens to set, so a UI
// change can quietly stop it working. This runs the whole driver against a
// freshly built dist/ with the mock tracker, in a throwaway profile, and checks
// that it onboards, settles the settings and writes a follow. It touches no
// public tracker and no real peer, so it is safe in CI and on a laptop.
//
//   npm run smoke          (in seed/, after npm install)
//
// What it cannot check: that the seed meets anyone. Two browsers through the
// real trackers is `npm run test:live` in the repository root.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../scripts/lib/build.js';
import { startServer } from '../scripts/serve.js';
import { startMockTracker } from '../scripts/lib/mock-tracker.js';
import { config } from './config.js';
import { start, followConfigured, followKnown, health } from './seed.js';

const NOBODY = 'A'.repeat(43); // a valid author id nobody holds

async function main() {
  const appPath = await buildApp();
  const server = await startServer({ port: 0 });
  const tracker = await startMockTracker();
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wisp-seed-smoke-'));
  const cfg = config({
    WISP_URL: `http://127.0.0.1:${server.address().port}${appPath}/`,
    WISP_PROFILE: `smoke-${Date.now().toString(36)}`,
    WISP_NAME: 'Smoke Seed',
    WISP_BIO: 'A seed under test.',
    WISP_DATA_DIR: dataDir,
    WISP_TRACKERS: tracker.url,
    WISP_FOLLOW: NOBODY,
    WISP_AUTOFOLLOW: '0', // nobody to follow: this run has one browser
    WISP_CHROME: process.env.CHROME_PATH ?? '',
    WISP_NO_SANDBOX: process.env.WISP_NO_SANDBOX ?? '',
  });

  let browser;
  let page;
  let before = 0; // messages stored, to compare across a restart
  const checks = [];
  const check = async (what, fn) => {
    await fn();
    checks.push(what);
    console.log(`✔ ${what}`);
  };
  try {
    ({ browser, page } = await start(cfg));

    await check('onboards and reaches the app', async () => {
      await page.evaluate(() => {
        location.hash = '#/home';
      });
      // The composer stands where the onboarding form was, so this is the one
      // check that the identity exists and the app is running on it.
      await page.waitForSelector('.composer textarea', { timeout: 15_000 });
    });

    await check('publishes the configured name and bio', async () => {
      await page.evaluate(() => {
        location.hash = '#/me';
      });
      await page.waitForSelector('.profile-form input[name=name]');
      assert.equal(await page.$eval('.profile-form input[name=name]', (el) => el.value), 'Smoke Seed');
      assert.equal(await page.$eval('.profile-form [name=bio]', (el) => el.value), 'A seed under test.');
    });

    await check('settles the network settings', async () => {
      await page.evaluate(() => {
        location.hash = '#/network';
      });
      await page.waitForSelector('input[name=internet]');
      const state = await page.evaluate(() => ({
        internet: document.querySelector('input[name=internet]').checked,
        rooms: document.querySelector('input[name=rooms]').checked,
        local: document.querySelector('input[name=local]').checked,
        images: document.querySelector('input[name=imagePrefetch][value=always]').checked,
        videos: document.querySelector('input[name=videoPrefetch][value=never]').checked,
      }));
      assert.deepEqual(state, { internet: true, rooms: true, local: false, images: true, videos: true });
    });

    await check('follows a configured id, and only once', async () => {
      assert.equal(await followConfigured(page, [NOBODY]), 1, 'the first pass should follow');
      assert.equal(await followConfigured(page, [NOBODY]), 0, 'the second pass should find it followed');
    });

    await check('reads the people list without unfollowing anyone', async () => {
      // One browser, so there is nobody new to follow; what matters is that the
      // pass clicks no `.follow.on`, which would undo a follow every cycle.
      assert.equal(await followKnown(page, cfg), 0, 'there is nobody here to follow');
      await page.evaluate((id) => {
        location.hash = `#/u/${id}`;
      }, NOBODY);
      await page.waitForSelector('.person .follow');
      assert.ok(await page.$eval('.person .follow', (el) => el.classList.contains('on')), 'the follow should still stand');
    });

    await check('reports health, with the tracker connected', async () => {
      await page.evaluate(() => {
        location.hash = '#/network';
      });
      await page.waitForSelector('.status-list.trackers li');
      let last;
      for (let i = 0; i < 40; i++) {
        last = await health(page, cfg, Date.now() - 1000);
        if (last.trackers[0] >= 1 && last.messages >= 2) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      assert.ok(last.trackers[0] >= 1, `a tracker should be connected: ${JSON.stringify(last)}`);
      assert.ok(last.messages >= 2, `profile and follow should be stored: ${JSON.stringify(last)}`);
      assert.ok(last.rooms >= 1, `its own room at least: ${JSON.stringify(last)}`);
      console.log(`  ${JSON.stringify(last)}`);
      before = last.messages;
    });

    await check('keeps its identity and its archive across a restart', async () => {
      await browser.close();
      ({ browser, page } = await start(cfg)); // same data directory: a restart
      assert.ok(!(await page.$('.profile-form.welcome')), 'it should not onboard a second time');
      const after = await health(page, cfg, Date.now());
      assert.equal(after.messages, before, `nothing should be published or lost on a restart: ${JSON.stringify(after)}`);
    });

    return true;
  } catch (error) {
    console.error(`✘ ${checks.length} check(s) passed, then: ${error?.message ?? error}`);
    if (process.env.VERBOSE) console.error(error);
    return false;
  } finally {
    await browser?.close().catch(() => {});
    tracker.close();
    server.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
