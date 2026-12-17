// The claim an installed app makes and a page does not: that it starts with no
// network at all. This checks it the only way worth checking it — by stopping
// the server and opening the app again.
//
// Run last by scripts/test-browser.js, after the scenario, because it takes the
// server away from everything else. The cache it reads was filled by the
// service worker during that scenario's very first page load, so this also
// confirms that registration happens on an ordinary visit and not only when
// something asks for it.

import assert from 'node:assert/strict';

/**
 * @param chrome  the launched browser; the server must already be stopped
 * @param url     the app's URL, which is now answered by nothing
 */
export async function runOfflineStart({ chrome, url }) {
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

  let page;
  await step('the app starts with the server stopped', async () => {
    page = await chrome.openPage(url);
    // The welcome form is the first thing a new profile sees, and it is React
    // rendering it — so reaching it means index.html, the bundle and the
    // language catalogue all came out of the cache.
    await page.waitFor(`document.querySelector('.welcome input[name=name]')`, {
      timeout: 30_000,
      message: 'welcome form with no network',
    });
  });

  if (!page) return results;

  await step('the page is controlled by the worker', async () => {
    const controller = await page.evaluate(`Boolean(navigator.serviceWorker.controller)`);
    assert.equal(controller, true, 'no controlling service worker');
  });

  await step('the cache holds exactly one build, and not the live files', async () => {
    const names = await page.evaluate(`caches.keys().then((names) => names.join(','))`);
    const caches_ = names ? names.split(',') : [];
    assert.deepEqual(
      caches_.filter((name) => !name.startsWith('the-social/')),
      [],
      'a cache this app did not make',
    );
    assert.equal(caches_.length, 1, `expected one build in the cache, found ${caches_.length}: ${names}`);

    const held = JSON.parse(
      await page.evaluate(`caches.open(${JSON.stringify(caches_[0])})
        .then((cache) => cache.keys())
        .then((requests) => JSON.stringify(requests.map((request) => new URL(request.url).pathname)))`),
    );
    const has = (file) => held.some((pathname) => pathname.endsWith(file));
    assert.ok(has('/index.html'), 'index.html not precached');
    assert.ok(has('/manifest.webmanifest'), 'the manifest not precached');
    assert.ok(has('/icons/icon-maskable-512.png'), 'the maskable icon not precached');
    assert.ok(
      held.some((pathname) => /\/assets\/index-[^/]+\.js$/.test(pathname)),
      'the app bundle not precached',
    );
    // Never part of a build: the worker fetches it live and keeps a copy only
    // as a fallback (src/sw.js). It is here because the app just asked for it
    // and failed, or not at all — but never as something `install` put there.
    assert.ok(!has('/_headers'), 'Cloudflare configuration was precached');
    assert.ok(!has('/sw.js'), 'the worker precached itself');
  });

  await step('nothing in the page failed except the network', async () => {
    // Offline, the tracker list fetch and the WebSockets fail; that is the
    // point of the exercise. Anything else is a real error.
    const unexpected = page.errors.filter(
      (error) => !/Failed to fetch|NetworkError|ERR_|WebSocket|tracker/i.test(error),
    );
    assert.deepEqual(unexpected, [], unexpected.join('\n'));
  });

  await page.close();
  return results;
}
