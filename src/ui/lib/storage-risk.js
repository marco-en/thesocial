// Whether this browser deletes the app's data on a timer, and whether this
// copy is within reach of it (docs/INSTALL.md §8).
//
// WebKit's Intelligent Tracking Prevention removes every script-writeable
// store — IndexedDB, localStorage, sessionStorage, Media keys, and the service
// worker with its cache — after 7 days of browser use with no click, tap or
// keystroke on the site. Scrolling does not count, so a week of reading is a
// week of silence as far as the timer is concerned. No other engine does this:
// Chrome and Firefox evict under disk pressure, not on a clock.
//
// Nothing the page can call changes that. `navigator.storage.persist()` is
// asked for at startup and WebKit grants it largely *because* a site is a home
// screen web app, so it is a symptom of the fix rather than the fix; no other
// store is a refuge, because the sweep takes them all in one pass; and a
// service worker cannot run while the site is closed. The two things that
// actually protect somebody are a backup file and an installed copy, and both
// need them to act. So all this module does is say, exactly, who that is.
//
// Exactly, because the sentence is alarming and most readers must never see
// it: it is for a WebKit browser, not installed, with something of its own to
// lose. A reader who signed up ten minutes ago and wrote nothing would be
// asked to worry about an empty database.

import { inFreenetContainer } from '../../core/freenet-container.js';

/** The dismissal is remembered under this key, per level (see `dismissalFor`). */
export const DISMISSED_KEY = 'wisp/storage-risk-dismissed';

/**
 * True where ITP's 7-day cap applies: Safari, and every browser on iOS and
 * iPadOS, because all of them are WebKit however they are branded — Chrome
 * there is `CriOS` over the same engine and the same storage policy.
 *
 * `Safari/` alone would be useless: Chrome, Edge and Opera all carry it. The
 * desktop test is therefore "says Safari, says nothing else", and the mobile
 * test does not look at the browser at all, only at the system.
 *
 * iPadOS asking for a desktop site calls itself Macintosh, and the only thing
 * that gives it away is a touch screen — which no Mac has.
 *
 * @param {string} userAgent  navigator.userAgent
 * @param {number} maxTouchPoints  navigator.maxTouchPoints
 */
export function onStorageTimer(userAgent = '', maxTouchPoints = 0) {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return true; // iPadOS, "Request Desktop Website"
  return /Safari\//.test(userAgent) && !/Chrome\/|Chromium\/|Edg\/|OPR\/|Firefox\//.test(userAgent);
}

/**
 * True when this copy is the installed one, which WebKit exempts from the cap
 * and keeps in a store of its own. `display-mode` is the standard question;
 * `navigator.standalone` is the one iOS answered for years before it.
 */
export function isInstalled(nav = globalThis.navigator, win = globalThis.window) {
  return win?.matchMedia?.('(display-mode: standalone)').matches === true || nav?.standalone === true;
}

/**
 * Where this reader stands, in one word:
 *
 *   'none'     nothing to say: another engine, an installed copy, or a browser
 *              holding nothing of its own yet.
 *   'covered'  on the timer, but the backup is current — the data can come
 *              back, and installing would end the risk rather than survive it.
 *   'exposed'  on the timer with something to lose and no backup that holds
 *              it. The only state worth interrupting anybody for.
 *
 * `hasOwnData` and `backupCurrent` are the Backup card's own two facts
 * (components/Backup.jsx): what this person has written, and whether the last
 * backup still holds all of it. Deciding it here, from plain values, is what
 * makes the rule testable without a browser.
 */
export function storageRisk({ userAgent = '', maxTouchPoints = 0, installed = false, hasOwnData = false, backupCurrent = false } = {}) {
  if (installed || !onStorageTimer(userAgent, maxTouchPoints) || !hasOwnData) return 'none';
  return backupCurrent ? 'covered' : 'exposed';
}

/**
 * Read what `storageRisk` needs from the browser it is running in.
 *
 * A page a Freenet node is serving counts as `installed`, which is this
 * module's word for "the sweep cannot reach this copy". It is literally true
 * here: the app's data is in a delegate inside the node and not in any
 * script-writeable store of the browser's, so ITP's seven days have nothing to
 * take (docs/FREENET.md §6 Phase 1). Warning somebody on an iPhone about data
 * that is not where the warning says it is would be the kind of untruth Phase 3
 * is about.
 */
export function environmentOf(nav = globalThis.navigator, win = globalThis.window) {
  return {
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    installed: isInstalled(nav, win) || inFreenetContainer(),
  };
}

/**
 * True where the Home Screen advice applies. Apple documents the exemption for
 * home screen web applications; "Add to Dock" on a Mac is named nowhere in it,
 * and `persist()` is reported to resolve false for a site added that way, so a
 * Mac is told the honest thing instead — that the backup is its protection
 * (docs/INSTALL.md §8.2).
 */
export function canInstallToHomeScreen(userAgent = '', maxTouchPoints = 0) {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/**
 * What a dismissal of `level` records, and whether a stored one covers it.
 * Dismissing the quiet note does not silence the loud one: a reader who waved
 * away "your backup is current" has not agreed to hear nothing when a new post
 * makes it stale.
 */
export function dismissalFor(level) {
  return level;
}

/** True when `stored` (whatever was dismissed before) silences `level`. */
export function isDismissed(level, stored) {
  if (!stored) return false;
  if (stored === 'exposed') return true; // the loud one dismissed: the quiet one has nothing more to add
  return stored === level;
}
