#!/usr/bin/env node
// An always-on peer of The Social (docs/SEED.md): the real app in a headless Chromium,
// in a tab that never closes, so that someone who opens The Social when nobody else
// is around still meets a peer that holds the network.
//
// The seed has no privileges and no API. It runs the code every browser runs
// and speaks the same protocol (DESIGN.md §7); because replication is open in
// v1, it asks every peer for every log it holds, so after a while it holds all
// of them and hands them to a newcomer in one handshake. That is the whole
// trick, and it needs no change to the app.
//
// This driver owns the lifecycle only — launch, onboard, settings, follows,
// health, restarts — and drives the page by clicking what a person would click,
// through the same class names the browser tests use (see README.md).
//
//   node seed.js                  reads seed.env beside this script, if present
//   node seed.js --env <file>     reads that instead
//   node seed.js --help
//
// Everything it needs is in the operator's own directories: no root, no /etc,
// no system-wide anything (seed/README.md).
//
// It is meant to be supervised. Anything unexpected is logged as JSON and the
// process exits, for a `systemctl --user` service to start again
// (deploy/wisp-seed.service): exit 0 is a scheduled restart, exit 1 a failure,
// and in both cases the identity and everything collected stay in
// WISP_DATA_DIR.

import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { config, loadEnv, pageUrl, ConfigError, USAGE } from './config.js';

/** Discovery switches the seed wants: the internet, author rooms, no tabs. */
const SWITCHES = { internet: true, rooms: true, local: false };
const READY = '.composer textarea'; // the app, started, with an identity
const FOLLOWS_PER_CYCLE = 8; // bounded so one cycle can't write a hundred messages
const HOUR_MS = 3_600_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const log = (event, fields = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));

/**
 * Set a React-controlled field: React ignores `el.value = x`, so use the
 * native setter and dispatch an input event (as scripts/lib/chrome.js does).
 */
const fill = (page, selector, value) =>
  page.$eval(
    selector,
    (el, text) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    value,
  );

/**
 * Click through the element itself rather than at a point on the screen: the
 * switches and radios are invisible inputs, and a follow button is often below
 * the fold. React sees this as an ordinary click.
 */
const click = (page, selector) => page.$eval(selector, (el) => el.click());

const value = (page, selector) => page.$eval(selector, (el) => el.value).catch(() => null);

/** Move to a hash route and give React a couple of frames to render it. */
async function go(page, hash) {
  await page.evaluate((next) => {
    if (location.hash !== next) location.hash = next;
  }, hash);
  await sleep(200);
}

/**
 * There is no browser, or not the one asked for. A stack trace is no help
 * here — it is a box that needs one command — so this says which.
 */
function noBrowser(error, cfg) {
  // The first line of puppeteer's message, without the advice it trails it
  // with: the advice below is the one that applies here.
  const detail = String(error?.message ?? error)
    .split('\n')[0]
    .replace(/\s*This can occur.*$/i, '')
    .trim();
  return new ConfigError(
    `${detail}\n\n` +
      (cfg.chrome
        ? `WISP_CHROME is ${cfg.chrome}. Check that it is there and runs, or remove it\nand install one for this user:\n`
        : 'Install a browser for this user:\n') +
      '\n  cd seed && npm run browser\n\n' +
      'It goes in ~/.cache/puppeteer and needs no privileges. `npm install` does not\n' +
      "do it: recent npm declines a package's install scripts until allowed. Run it\n" +
      'through npm, not `npx puppeteer ...`, which fetches a copy of its own that\n' +
      'cannot see the unzip library this package depends on for boxes without one.\n' +
      'Or set WISP_CHROME to a browser the box already has (/usr/bin/chromium).',
  );
}

/**
 * Chromium started and refused to run without a sandbox it cannot get. Not
 * worked around silently: dropping the sandbox is the operator's decision,
 * because this process renders what strangers wrote.
 */
function noSandbox() {
  return new ConfigError(
    'Chromium cannot start its sandbox. Ubuntu 23.10+ and some other distributions\n' +
      'stop unprivileged processes from using user namespaces, which is what the\n' +
      'sandbox is built on.\n\n' +
      'Quickest, no root — in seed.env:\n\n' +
      '  WISP_NO_SANDBOX=1\n\n' +
      'That drops the renderer sandbox. A seed renders posts written by strangers, so\n' +
      'keep it in a user of its own with nothing else in it.\n\n' +
      'Better, root once — let this one browser use user namespaces, and keep the\n' +
      'sandbox: the AppArmor profile under "No usable sandbox" in seed/README.md §1.',
  );
}

async function launch(cfg) {
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: true,
      executablePath: cfg.chrome ?? undefined,
      userDataDir: `${cfg.dataDir}/chrome`,
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        // The seed's tab is its only tab and must keep running at full speed.
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        // Small /dev/shm on a VPS otherwise kills the renderer under load.
        '--disable-dev-shm-usage',
        ...(cfg.noSandbox ? ['--no-sandbox'] : []),
      ],
    });
  } catch (error) {
    const message = String(error?.message);
    if (/could not find (chrome|chromium|browser)|not found at the configured/i.test(message)) {
      throw noBrowser(error, cfg);
    }
    if (/no usable sandbox|user namespace|suid sandbox/i.test(message)) throw noSandbox();
    throw error;
  }
  // Ask for durable storage up front, so navigator.storage.persist() in the
  // app is granted: without it Chromium may evict the whole archive under
  // disk pressure, identity included.
  try {
    await browser.defaultBrowserContext().overridePermissions(new URL(cfg.url).origin, ['persistent-storage']);
  } catch (error) {
    log('warn', { message: 'durable storage not granted', detail: String(error?.message ?? error) });
  }
  const [page] = await browser.pages();
  await page.setViewport({ width: 900, height: 700 });
  page.on('pageerror', (error) => log('page-error', { detail: String(error?.message ?? error) }));
  return { browser, page };
}

/** Open the app and wait for it to be usable, or report why it isn't. */
async function open(page, cfg) {
  await page.goto(pageUrl(cfg), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector(`.profile-form.welcome input[name=name], ${READY}, .fatal`, { timeout: 60_000 });
  const fatal = await page.$('.fatal');
  if (fatal) throw new Error(`the app did not start: ${(await fatal.evaluate((el) => el.innerText)).replace(/\s+/g, ' ').trim()}`);
}

/** First run only: create the identity from the configured name and bio. */
async function onboard(page, cfg) {
  if (!(await page.$('.profile-form.welcome input[name=name]'))) return false;
  await fill(page, '.profile-form.welcome input[name=name]', cfg.name);
  if (cfg.bio) await fill(page, '.profile-form.welcome [name=bio]', cfg.bio);
  await click(page, '.profile-form.welcome button[type=submit]');
  await page.waitForSelector(READY, { timeout: 30_000 });
  log('onboarded', { name: cfg.name });
  return true;
}

/**
 * Keep the published profile in step with the configuration, so changing
 * WISP_NAME or WISP_BIO and restarting is enough. Once per start: it publishes
 * a message when it changes something.
 */
async function ensureProfile(page, cfg) {
  await go(page, '#/me');
  if (!(await page.$('.profile-form:not(.welcome) input[name=name]'))) return;
  const [name, bio] = [await value(page, '.profile-form input[name=name]'), await value(page, '.profile-form [name=bio]')];
  if (name === cfg.name && (bio ?? '') === cfg.bio) return;
  await fill(page, '.profile-form input[name=name]', cfg.name);
  await fill(page, '.profile-form [name=bio]', cfg.bio);
  await click(page, '.profile-form button[type=submit]');
  await sleep(500);
  log('profile', { name: cfg.name, changed: name === cfg.name ? 'bio' : 'name' });
}

/**
 * Put the network settings where a seed wants them. Idempotent: each control
 * is touched only when it is wrong, because each click writes a setting.
 */
async function settle(page, cfg) {
  await go(page, '#/network');
  await page.waitForSelector('input[name=internet]', { timeout: 30_000 });
  for (const [name, want] of Object.entries(SWITCHES)) {
    const selector = `input[name=${name}]`;
    const on = await page.$eval(selector, (el) => el.checked).catch(() => null);
    if (on === null) {
      log('warn', { message: `missing switch ${name}` });
      continue;
    }
    if (on !== want) {
      await click(page, selector);
      log('setting', { name, to: want });
    }
  }
  const images = `input[name=imagePrefetch][value=${cfg.images}]`;
  if ((await page.$eval(images, (el) => el.checked).catch(() => null)) === false) {
    await click(page, images);
    log('setting', { name: 'images', to: cfg.images });
  }
  // Video is never prefetched by a seed, in either configuration
  // (docs/SEED.md §4): a seed holding clips is a content delivery network in
  // all but name, which is the shape the project exists to avoid (DESIGN.md
  // §7.4). Posters still arrive with the images, so its cards are complete.
  const videos = 'input[name=videoPrefetch][value=never]';
  if ((await page.$eval(videos, (el) => el.checked).catch(() => null)) === false) {
    await click(page, videos);
    log('setting', { name: 'videos', to: 'never' });
  }
}

/**
 * Follow the authors named in the configuration. Their profile page has the
 * button whether or not we have ever heard of them, and its `on` class says
 * whether the follow already exists — which is what keeps this from writing a
 * duplicate follow every cycle.
 */
async function followConfigured(page, ids) {
  let made = 0;
  for (const id of ids) {
    await go(page, `#/u/${id}`);
    await page.waitForSelector('.person .follow', { timeout: 15_000 });
    if (await page.$eval('.person .follow', (el) => el.classList.contains('on'))) continue;
    await click(page, '.person .follow');
    await sleep(500);
    made++;
    log('follow', { id, via: 'configured' });
  }
  return made;
}

/**
 * Follow people the seed has heard of: rooms and lasting images follow from a
 * follow, nothing else does (docs/SEED.md §4). The list puts the people we
 * already follow first and re-sorts after every click, so this clicks the
 * first unfollowed button it can find, repeatedly, never a `.follow.on`.
 */
async function followKnown(page, cfg) {
  await go(page, '#/people');
  await page.waitForSelector('.follow-form', { timeout: 15_000 });
  const already = await page.$$eval('.people .follow.on', (els) => els.length).catch(() => 0);
  const room = Math.max(0, cfg.followMax - already - cfg.follow.length);
  let made = 0;
  while (made < Math.min(FOLLOWS_PER_CYCLE, room)) {
    const button = await page.$('.people .follow:not(.on)');
    if (!button) break;
    await button.evaluate((el) => el.click());
    await sleep(600);
    made++;
  }
  if (made) log('follow', { count: made, via: 'known', already: already + made });
  return made;
}

/**
 * What the seed is doing, read off the network page it rests on (so it is
 * worth being there) and out of its own database.
 */
const health = (page, cfg, startedAt) =>
  page.evaluate(
    async (db, up) => {
      const count = (selector) => document.querySelectorAll(selector).length;
      const messages = await new Promise((resolve) => {
        const open = indexedDB.open(db);
        open.onsuccess = () => {
          const idb = open.result;
          const request = idb.transaction('messages').objectStore('messages').count();
          const done = (result) => {
            idb.close();
            resolve(result);
          };
          request.onsuccess = () => done(request.result);
          request.onerror = () => done(null);
        };
        open.onerror = () => resolve(null);
      });
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      return {
        up,
        // The peers card's list; the second selector is for app versions from
        // before it was labelled, the deployed one included until it is built
        // again (it was the one status list with no modifier class).
        peers: count('.status-list.peers li, .status-list:not(.trackers):not(.rooms) li'),
        trackers: [count('.status-list.trackers .dot.open'), count('.status-list.trackers li')],
        rooms: count('.status-list.rooms li[data-author]'),
        messages,
        storageMB: estimate?.usage ? Math.round(estimate.usage / 1e6) : null,
        heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null,
      };
    },
    `p2p-social/${cfg.profile}`,
    Math.round((Date.now() - startedAt) / 1000),
  );

/** Launch, open, onboard, settle: everything that happens once. Also used by smoke.js. */
export async function start(cfg) {
  const { browser, page } = await launch(cfg);
  await open(page, cfg);
  if (!(await onboard(page, cfg))) await ensureProfile(page, cfg);
  await settle(page, cfg);
  return { browser, page };
}

export { followConfigured, followKnown, health, go };

async function main() {
  let cfg;
  let started;
  // Everything a person has to fix before the seed can run: a bad value, a
  // missing environment file, no browser. Reported as plain text, not as a log
  // line, because whoever just typed the command is the one reading it and
  // there is nothing yet to correlate it with.
  try {
    const args = loadEnv();
    if (args.help) {
      console.log(USAGE);
      return process.exit(0);
    }
    cfg = config();
    log('start', {
      envFile: args.envFile,
      url: cfg.url,
      profile: cfg.profile,
      mode: cfg.mode,
      images: cfg.images,
      autofollow: cfg.autofollow,
      follow: cfg.follow.length,
      dataDir: cfg.dataDir,
    });
    started = await start(cfg);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }

  const { browser, page } = started;
  let stopping = false;
  browser.on('disconnected', () => {
    if (stopping) return;
    log('fatal', { detail: 'the browser went away' });
    process.exit(1);
  });
  const stop = async (code) => {
    stopping = true;
    await browser.close().catch(() => {});
    process.exit(code);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));

  const startedAt = Date.now();
  let reloadedAt = Date.now();
  for (;;) {
    if (cfg.follow.length) await followConfigured(page, cfg.follow);
    if (cfg.autofollow) await followKnown(page, cfg);
    await go(page, '#/network');
    log('health', await health(page, cfg, startedAt));

    // A scheduled restart is an exit: systemd starts a clean browser, which is
    // simpler and surer than trying to tidy one that has been up for a week.
    if (cfg.restartHours && Date.now() - startedAt > cfg.restartHours * HOUR_MS) {
      log('stop', { reason: 'scheduled restart' });
      return stop(0);
    }
    // A reload picks up a new release of the app and sheds the heap.
    if (cfg.reloadHours && Date.now() - reloadedAt > cfg.reloadHours * HOUR_MS) {
      log('reload', {});
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForSelector(`${READY}, .fatal`, { timeout: 60_000 });
      await settle(page, cfg);
      reloadedAt = Date.now();
    }
    await sleep(cfg.intervalSeconds * 1000);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    log('fatal', { detail: String(error?.stack ?? error) });
    process.exit(1);
  });
}
