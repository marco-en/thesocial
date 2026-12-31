import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canInstallToHomeScreen,
  environmentOf,
  isDismissed,
  isInstalled,
  onStorageTimer,
  storageRisk,
} from '../src/ui/lib/storage-risk.js';

// Real user agents, because the whole point of this module is telling them
// apart and a made-up one would prove nothing.
const UA = {
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/127.0.0.0 Mobile/15E148 Safari/604.1',
  firefoxIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/128.0 Mobile/15E148 Safari/605.1.15',
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36 Edg/127.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:129.0) Gecko/20100101 Firefox/129.0',
  ipadDesktopMode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
};

test('the timer is Safari and everything on iOS, and nothing else', () => {
  assert.equal(onStorageTimer(UA.safariMac), true);
  assert.equal(onStorageTimer(UA.safariIphone), true);
  // Every iOS browser is WebKit however it is branded, so the same policy
  // applies to it: these must not be let off because they say Chrome.
  assert.equal(onStorageTimer(UA.chromeIphone), true);
  assert.equal(onStorageTimer(UA.firefoxIphone), true);

  // `Safari/` is in all of these, which is why it is never the whole test.
  assert.equal(onStorageTimer(UA.chromeMac), false);
  assert.equal(onStorageTimer(UA.edgeWindows), false);
  assert.equal(onStorageTimer(UA.firefoxLinux), false);
});

test('an iPad asking for a desktop site is caught by its touch screen', () => {
  // Identical to a Mac's user agent: maxTouchPoints is the only difference,
  // and a Mac reports none — so "Macintosh with a touch screen" is read as an
  // iPad even where the browser says Chrome, because on iPadOS it is WebKit
  // whatever it says. The cost of being wrong that way is a note shown to
  // somebody safe; the cost the other way is an iPad told nothing.
  assert.equal(onStorageTimer(UA.ipadDesktopMode, 5), true);
  assert.equal(onStorageTimer(UA.chromeMac, 0), false); // an ordinary Mac: no touch, not Safari
  assert.equal(canInstallToHomeScreen(UA.ipadDesktopMode, 5), true);
  assert.equal(canInstallToHomeScreen(UA.safariMac, 0), false); // Add to Dock is not the documented exemption
  assert.equal(canInstallToHomeScreen(UA.safariIphone), true);
});

test('installed is read from display-mode, or from what iOS answered before it', () => {
  const media = (matches) => ({ matchMedia: () => ({ matches }) });
  assert.equal(isInstalled({}, media(true)), true);
  assert.equal(isInstalled({ standalone: true }, media(false)), true);
  assert.equal(isInstalled({}, media(false)), false);
  assert.equal(isInstalled({}, {}), false); // no matchMedia at all
});

test('only a WebKit tab with something to lose is told anything', () => {
  const on = { userAgent: UA.safariIphone, hasOwnData: true };
  assert.equal(storageRisk({ ...on, backupCurrent: false }), 'exposed');
  assert.equal(storageRisk({ ...on, backupCurrent: true }), 'covered');

  // The three ways out of it.
  assert.equal(storageRisk({ ...on, installed: true }), 'none'); // exempt
  assert.equal(storageRisk({ ...on, userAgent: UA.chromeMac }), 'none'); // no timer
  assert.equal(storageRisk({ ...on, hasOwnData: false }), 'none'); // nothing to lose yet
  assert.equal(storageRisk(), 'none'); // and no environment at all says nothing
});

test('dismissing the quiet note does not silence the loud one', () => {
  assert.equal(isDismissed('covered', 'covered'), true);
  assert.equal(isDismissed('exposed', 'covered'), false); // a new post made the backup stale: say so again
  assert.equal(isDismissed('covered', 'exposed'), true); // already waved away the worse of the two
  assert.equal(isDismissed('exposed', null), false);
});

test('the environment is read without throwing where a browser is missing bits', () => {
  assert.deepEqual(environmentOf({}, {}), { userAgent: '', maxTouchPoints: 0, installed: false });
  // Defaults read the real globals, which in Node are a navigator with a user
  // agent of its own, no window at all and no `location`: it must answer
  // rather than throw. The last of those is why core/freenet-container.js
  // reads the path through `globalThis` — a page a node serves counts as
  // installed here, and asking cost a ReferenceError until it did.
  const here = environmentOf();
  assert.equal(typeof here.userAgent, 'string');
  assert.equal(here.installed, false);
});
