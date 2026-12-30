// Drive headless Chrome over the DevTools protocol, with no dependencies.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const found = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found; set CHROME_PATH');
  return found;
}

function waitForDevTools(chrome) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 15_000);
    chrome.stderr.on('data', (chunk) => {
      stderr += chunk;
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited (${code}): ${stderr.slice(-500)}`));
    });
  });
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) fn(msg);
    }
  };
  const ready = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('DevTools connection failed'));
  });
  return {
    ready,
    onEvent: (fn) => listeners.push(fn),
    /**
     * `sessionId` addresses an attached child target — a cross-origin iframe,
     * in practice. DevTools calls this a flattened session: one socket,
     * every target on it, each message saying which one it is for.
     */
    send(method, params = {}, sessionId = null) {
      const id = nextId++;
      ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    close: () => ws.close(),
  };
}

/**
 * The keys a test presses, with the codes a real keyboard sends for them, and
 * the text the key itself would insert where it inserts any — so that a
 * handler which forgets to prevent the default really does break the line.
 */
const KEYS = {
  Enter: { code: 13, text: '\r' },
  Tab: { code: 9 },
  Escape: { code: 27 },
  ArrowUp: { code: 38 },
  ArrowDown: { code: 40 },
};

/** Launch a headless Chrome with a fresh, temporary profile. */
export async function launchChrome({ args = [] } = {}) {
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'wisp-chrome-'));
  const chrome = spawn(
    findChrome(),
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', ...args, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const exited = new Promise((resolve) => chrome.once('exit', resolve));
  const devtools = await waitForDevTools(chrome);
  const port = new URL(devtools).port;
  const pages = [];

  /**
   * `before` is JavaScript run in a fresh page before any of its own script,
   * which is the only moment at which a browser capability can be made to look
   * absent. A test that deletes one after the app has started is testing a
   * different app from the one it meant to.
   */
  /**
   * The evaluation half of a page, against one target.
   *
   * Shared so that a cross-origin iframe can be driven the same way its tab
   * can: with site isolation, such a frame is a target of its own, and nothing
   * addressed to the tab — not `Runtime.evaluate`, not
   * `addScriptToEvaluateOnNewDocument` — reaches inside it.
   */
  function evaluator(cdp, sessionId) {
    const ctx = {
      async evaluate(expression) {
        const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (result.exceptionDetails) {
          throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
        }
        return result.result.value;
      },
      async waitFor(expression, { timeout = 15_000, message = expression } = {}) {
        const deadline = Date.now() + timeout;
        const wrapped = `(() => { const v = (${expression}); return v instanceof Node ? true : v; })()`;
        let last;
        while (Date.now() < deadline) {
          try {
            last = await ctx.evaluate(wrapped);
            if (last) return last;
          } catch (err) {
            last = err.message;
          }
          await sleep(100);
        }
        throw new Error(`timed out waiting for ${message} (last: ${JSON.stringify(last)})`);
      },
      /** Type the way a person would, so React sees it: the native setter, then an input event. */
      fill: (selector, value) =>
        ctx.evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
          el.dispatchEvent(new Event('input', { bubbles: true }));
        })()`),
      click: (selector) =>
        ctx.evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
          el.click();
        })()`),
    };
    return ctx;
  }

  async function openPage(url, { width = 1100, height = 900, before = null, frames = false } = {}) {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const cdp = connect(target.webSocketDebuggerUrl);
    await cdp.ready;
    const errors = [];
    cdp.onEvent((msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      }
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (before) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: before });

    // Cross-origin frames, when a test asks for them. Attaching pauses each new
    // target before it runs anything, so `before` can be installed in it too —
    // which is the only moment at which a capability can be made to look absent.
    const frameSessions = [];
    const frameWaiters = [];
    if (frames) {
      cdp.onEvent(async (msg) => {
        if (msg.method === 'Target.detachedFromTarget') {
          // A reload destroys the frame's target and attaches a new one. Keeping
          // the dead session would hand the next caller an id the browser has
          // forgotten — "Session with given id not found", on a page that is
          // in fact perfectly alive.
          const gone = msg.params.sessionId;
          const at = frameSessions.findIndex((f) => f.sessionId === gone);
          if (at !== -1) frameSessions.splice(at, 1);
          return;
        }
        if (msg.method !== 'Target.attachedToTarget') return;
        const { sessionId, targetInfo } = msg.params;
        try {
          if (targetInfo.type === 'iframe') {
            await cdp.send('Runtime.enable', {}, sessionId).catch(() => {});
            await cdp.send('Page.enable', {}, sessionId).catch(() => {});
            if (before) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: before }, sessionId).catch(() => {});
            // Frames of this frame, too.
            await cdp
              .send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId)
              .catch(() => {});
            frameSessions.push({ sessionId, url: targetInfo.url });
            for (const resolve of frameWaiters.splice(0)) resolve({ sessionId, url: targetInfo.url });
          }
        } finally {
          // Always let it go, whatever happened above: a target left waiting
          // for the debugger never loads, and the test would time out on a
          // blank page with no clue why.
          await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
        }
      });
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    }

    const loaded = new Promise((resolve) => cdp.onEvent((msg) => msg.method === 'Page.loadEventFired' && resolve()));
    await cdp.send('Page.navigate', { url });
    await Promise.race([loaded, sleep(15_000)]);

    const page = {
      errors,
      ...evaluator(cdp, null),
      /**
       * The app inside a cross-origin iframe, driven as this page is. Needs
       * `openPage(url, { frames: true })`; waits for the frame to attach.
       *
       * Freenet's web container is the reason this exists: it serves the app in
       * a frame sandboxed without `allow-same-origin`, so the frame has an
       * opaque origin, Chrome isolates it as its own target, and nothing sent
       * to the tab can see into it (docs/FREENET.md §2).
       */
      async frame({ timeout = 30_000 } = {}) {
        const found =
          // The newest: after a reload the old one is gone and this is the live
          // document's.
          frameSessions[frameSessions.length - 1] ??
          (await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no cross-origin frame attached')), timeout);
            frameWaiters.push((f) => {
              clearTimeout(timer);
              resolve(f);
            });
          }));
        return { url: found.url, ...evaluator(cdp, found.sessionId) };
      },
      /**
       * Press a key on whatever has the focus, through Chrome's own input
       * path: a handler sees a real keyboard event, and the default — a
       * newline, leaving the field — happens unless something prevents it,
       * which is the half a dispatched `KeyboardEvent` cannot test.
       */
      async press(key) {
        const spec = KEYS[key];
        if (!spec) throw new Error(`press: unknown key ${key}`);
        const base = { key, code: key, windowsVirtualKeyCode: spec.code, nativeVirtualKeyCode: spec.code };
        await cdp.send('Input.dispatchKeyEvent', { ...base, type: spec.text ? 'keyDown' : 'rawKeyDown', text: spec.text });
        await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
      },
      /**
       * Reload, as pressing the browser's own button does — through the
       * browser rather than through `location.reload()`, which would have to
       * be evaluated in a page that is about to stop answering.
       */
      async reload() {
        const done = new Promise((resolve) => cdp.onEvent((msg) => msg.method === 'Page.loadEventFired' && resolve()));
        await cdp.send('Page.reload');
        await Promise.race([done, sleep(15_000)]);
      },
      async screenshot(file) {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
        await writeFile(file, Buffer.from(data, 'base64'));
      },
      setViewport: (w, h, mobile = false) =>
        cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile }),
      /** Make this the visible tab: hidden tabs don't render, so IntersectionObserver never fires there. */
      bringToFront: () => cdp.send('Page.bringToFront'),
      /**
       * Freeze or unfreeze the page as the browser does to a tab left in the
       * background ('frozen' | 'active'). A frozen page runs nothing and
       * answers nothing, which is what the profile handover has to survive
       * (src/session.js).
       */
      lifecycle: (state) => cdp.send('Page.setWebLifecycleState', { state }),
      /** Kill the page's renderer, as a crash or a dead phone would: no pagehide, nothing closed politely. */
      async crash() {
        const crashed = new Promise((resolve) => cdp.onEvent((msg) => msg.method === 'Inspector.targetCrashed' && resolve()));
        await cdp.send('Inspector.enable');
        cdp.send('Page.crash').catch(() => {}); // never answered: the page is gone
        await Promise.race([crashed, sleep(5_000)]);
      },
      setColorScheme: (value) => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }),
      async close() {
        cdp.close();
        await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
      },
    };
    pages.push(page);
    return page;
  }

  async function close() {
    for (const page of pages) await page.close().catch(() => {});
    chrome.kill();
    await exited;
    await rm(profileDir, { recursive: true, force: true });
  }

  return { openPage, close };
}
