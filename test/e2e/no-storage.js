// What a browser that refuses storage is shown.
//
// The app is local-first: there is no copy of an identity anywhere but the
// device, so a browser that will not let it store cannot run it at all. That
// much is unavoidable. What is avoidable is *how* it says so — and until
// preflight asked (src/core/support.js), it did not say so. Every browser has
// an `indexedDB`, so the feature test passed, and the app then threw from
// `backend.open()`: a stack trace in the console and a page stuck on
// "Starting…".
//
// A feature test cannot catch this, and no browser in this suite performs the
// refusal, so the refusal is injected — in the two shapes browsers actually
// use. It goes in before any of the app's own script, because a capability
// removed after the app has started is a different app from the one that
// matters (scripts/lib/chrome.js `before`).

import assert from 'node:assert/strict';

/** What Chrome does in a sandboxed frame with no allow-same-origin. */
const THROWS_ON_OPEN = `
  Object.defineProperty(window, 'indexedDB', {
    configurable: true,
    get: () => ({
      open() {
        const e = new Error("Failed to execute 'open' on 'IDBFactory': access to the Indexed Database API is denied in this context.");
        e.name = 'SecurityError';
        throw e;
      },
      deleteDatabase() {},
    }),
  });
`;

/** What a browser that fails asynchronously does instead. */
const FAILS_ON_REQUEST = `
  Object.defineProperty(window, 'indexedDB', {
    configurable: true,
    get: () => ({
      open() {
        const request = { onsuccess: null, onerror: null, onblocked: null, error: null };
        setTimeout(() => {
          request.error = Object.assign(new Error('A mutation operation was attempted on a database that did not allow mutations.'), { name: 'InvalidStateError' });
          request.onerror && request.onerror();
        }, 10);
        return request;
      },
      deleteDatabase() {},
    }),
  });
`;

/**
 * @param chrome  the launched browser
 * @param url     the app's URL
 */
export async function runNoStorage({ chrome, url }) {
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

  /** Open the app with storage refused, and read what the page ended up showing. */
  const shown = async (before) => {
    const page = await chrome.openPage(`${url}&lang=en`, { before });
    try {
      const text = await page.waitFor(
        `(() => { const el = document.querySelector('.fatal'); return el && el.innerText; })()`,
        { timeout: 20_000, message: 'the startup-failure page' },
      );
      return { text, errors: page.errors ?? [] };
    } finally {
      await page.close?.();
    }
  };

  for (const [shape, before] of [
    ['refused by open()', THROWS_ON_OPEN],
    ['refused on the request', FAILS_ON_REQUEST],
  ]) {
    await step(`storage ${shape}: the page says so, in the reader's language`, async () => {
      const { text } = await shown(before);
      assert.match(text, /will not let the app store anything/, 'the title should name the problem');
      assert.match(text, /private or incognito window/i, 'and say what usually causes it');
    });

    await step(`storage ${shape}: the browser's own reason is shown too`, async () => {
      const { text } = await shown(before);
      // `detail` on a BootError: untranslated, because the browser wrote it,
      // and the only part that says which refusal this is.
      assert.match(text, /IDBFactory|mutation operation/, 'the browser’s reason should reach the page');
    });

    await step(`storage ${shape}: nothing is thrown at the console`, async () => {
      const { errors } = await shown(before);
      const storageErrors = errors.filter((e) => /IndexedDB|IDBFactory|SecurityError|InvalidStateError/i.test(e));
      assert.deepEqual(storageErrors, [], 'a handled refusal should not also be an uncaught error');
    });
  }

  // The other half of the claim: none of this gets in the way of a browser
  // that works. A check that only ever runs against a broken browser is one
  // nobody notices has started failing everyone.
  await step('a browser that allows storage still starts normally', async () => {
    const page = await chrome.openPage(`${url}&lang=en`);
    try {
      await page.waitFor(`!document.querySelector('.fatal')`, { timeout: 20_000, message: 'no startup failure' });
      await page.waitFor(`!!document.querySelector('main, nav')`, { timeout: 20_000, message: 'the app itself' });
    } finally {
      await page.close?.();
    }
  });

  return results;
}
