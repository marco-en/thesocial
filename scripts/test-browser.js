// Browser tests in headless Chrome (no dependencies):
//   1. test/browser/ — IndexedDB, WebRTC, tab and tracker signaling
//   2. test/e2e/app-scenario.js — two people using the real app (built first, served at /dist/)
//   3. test/e2e/no-storage.js — a browser that refuses storage, and what it is shown
//   4. test/e2e/freenet-storage.js — the same app inside a Freenet node, keeping
//      its data in a delegate instead of IndexedDB (skipped without the toolchain)
//   5. test/e2e/freenet-rendezvous.js — two copies of it in there finding each
//      other through a contract, with no tracker in reach (likewise skipped)
//   6. test/e2e/freenet-bridge.js — a copy inside Freenet and a copy on the open
//      web meeting through one node: the two halves as one network, including a
//      device linked across the boundary (likewise skipped)
//   7. test/e2e/freenet-update.js — a deploy to a node under a running tab in
//      there, which has no service worker to notice it (likewise skipped)
//   8. test/e2e/release.js — `npm run release` end to end: a throwaway
//      checkout, remote, edge and node, and what each of them holds after.
//   8b. test/e2e/freenet-release.js — the release command itself, publishing to a
//      node of its own: the only phase here with no browser in it (likewise skipped)
//   9. test/e2e/update.js — a deploy under a running app, and the reload that takes it
//  10. test/e2e/offline-start.js — the same app again, with the server stopped
// A mock WebTorrent tracker runs locally; no real tracker is contacted.
//
//   npm run test:browser [-- --screenshots <dir>]     (CHROME_PATH to pick a binary)

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { startServer } from './serve.js';
import { startMockTracker } from './lib/mock-tracker.js';
import { launchChrome } from './lib/chrome.js';
import { buildApp } from './lib/build.js';
import { runAppScenario } from '../test/e2e/app-scenario.js';
import { runUpdate } from '../test/e2e/update.js';
import { runOfflineStart } from '../test/e2e/offline-start.js';
import { runNoStorage } from '../test/e2e/no-storage.js';
import { runFreenetStorage } from '../test/e2e/freenet-storage.js';
import { runFreenetRendezvous } from '../test/e2e/freenet-rendezvous.js';
import { runFreenetBridge } from '../test/e2e/freenet-bridge.js';
import { runFreenetUpdate } from '../test/e2e/freenet-update.js';
import { runFreenetRelease } from '../test/e2e/freenet-release.js';
import { runRelease } from '../test/e2e/release.js';

const UNIT_TIMEOUT_MS = 120_000;

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function runUnitPage(chrome, base, trackerUrl) {
  const page = await chrome.openPage(`${base}/test/browser/?tracker=${encodeURIComponent(trackerUrl)}`);
  try {
    const raw = await page.waitFor('window.__testResult && JSON.stringify(window.__testResult)', {
      timeout: UNIT_TIMEOUT_MS,
      message: 'browser unit tests',
    });
    const { report, failures } = JSON.parse(raw);
    console.log(report);
    return failures.length === 0;
  } catch (err) {
    console.error(err.message);
    if (page.errors.length) console.error('Page errors:\n' + page.errors.join('\n'));
    return false;
  } finally {
    await page.close();
  }
}

async function main() {
  const screenshotDir = argValue('--screenshots');
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  const appPath = await buildApp();
  const server = await startServer({ port: 0 });
  const tracker = await startMockTracker();
  const base = `http://127.0.0.1:${server.address().port}`;
  // A press on Play is a user gesture in the real app, and one from the
  // debugger is not, so a <video> the scenario starts would be refused by the
  // autoplay policy rather than by anything this code does (DESIGN.md §4.5
  // — nothing autoplays without a press; the press is just not trusted here).
  const chrome = await launchChrome({
    args: [
      '--autoplay-policy=no-user-gesture-required',
      // Ask for a synthetic camera, and for the permission to be granted
      // without a dialog nothing here could answer (DESIGN.md §4.6). On macOS
      // it is not enough: `getUserMedia` stalls instead of answering either
      // way, so the scenario records its source clip from a canvas and checks
      // the recorder only as far as opening it. Kept because where the flags do
      // work there is nothing else to do, and because what stalls is worth
      // having named somewhere.
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  });
  try {
    console.log('— browser unit tests');
    const unitOk = await runUnitPage(chrome, base, tracker.url);

    console.log('\n— app scenario');
    const results = await runAppScenario({ chrome, base: base + appPath, trackerUrl: tracker.url, screenshotDir });

    // Before the deploy phases, which edit dist/ under the browser: this one
    // wants the build the scenario just used.
    console.log('\n— storage refused');
    results.push(...(await runNoStorage({ chrome, url: `${base}${appPath}/?profile=nostorage&node=off` })));

    // Also before the deploy phases: it publishes dist/ to a Freenet node, so it
    // wants the same build the scenario used rather than one edited underneath it.
    console.log('\n— the Freenet store');
    results.push(...(await runFreenetStorage({ chrome, note: (line) => console.log(`  ${line}`) })));

    console.log('\n— the Freenet rendezvous');
    results.push(...(await runFreenetRendezvous({ chrome, note: (line) => console.log(`  ${line}`) })));

    // The boundary itself: one node, a container copy and an ordinary web copy
    // served from this machine, and the question of whether they are one
    // network. They were not (docs/FREENET.md §12).
    console.log('\n— the Freenet bridge');
    results.push(...(await runFreenetBridge({ chrome, trackerUrl: tracker.url, note: (line) => console.log(`  ${line}`) })));

    // Publishes its own copy of the Freenet build to a node of its own, twice:
    // it is a deploy, so like the web one below it must not edit a build
    // another scenario is reading.
    console.log('\n— the Freenet update');
    results.push(...(await runFreenetUpdate({ chrome, note: (line) => console.log(`  ${line}`) })));

    // The release command, against a node and a checkout of its own. No
    // browser: what it proves is that publishing works, which is the one thing
    // nothing else here would notice was broken until the day it was needed.
    console.log('\n— the Freenet release');
    results.push(...(await runFreenetRelease({ note: (line) => console.log(`  ${line}`) })));

    // The whole release — test, commit, push, wait for the deploy, publish,
    // record — against a throwaway checkout, remote, edge and node. The parts
    // of it that had only ever been run against fakes are the parts that
    // broke on real releases, twice.
    console.log('\n— the release command');
    results.push(...(await runRelease({ note: (line) => console.log(`  ${line}`) })));

    // Its own copy of dist/ on a server of its own, because it edits the files
    // under a running browser — which is what a deploy is.
    console.log('\n— update');
    results.push(...(await runUpdate({ chrome })));

    // Last, because it takes the server away from everything else. close()
    // alone would wait for Chrome's keep-alive sockets to go idle, so the
    // open ones are dropped too: the point is that nothing can be fetched.
    console.log('\n— offline start');
    server.close();
    server.closeAllConnections();
    results.push(...(await runOfflineStart({ chrome, url: `${base}${appPath}/?profile=offline&lang=en&node=off` })));

    for (const r of results) console.log(r.ok ? `✔ ${r.name} (${r.ms} ms)` : `✘ ${r.name}\n    ${r.error}`);
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed} passed, ${failed} failed`);
    if (screenshotDir) console.log(`Screenshots in ${path.resolve(screenshotDir)}`);
    return unitOk && failed === 0;
  } finally {
    await chrome.close();
    await tracker.close();
    if (server.listening) server.close(); // the offline phase may already have
  }
}

main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
