// When a new build may take over a page that is already running.
//
// One rule, and two mechanisms that have to obey it. On the web a service
// worker holds the new build and the page swaps to it (src/register-sw.js);
// inside a Freenet container there is no worker, and the page watches its own
// contract instead (src/freenet-update.js). What they share is the only part
// anybody notices:
//
//   A new build is taken the moment it is ready, unless the person has already
//   touched this page.
//
// Untouched, a reload costs nothing: nothing has been typed, nothing is open,
// and the app comes back on the same hash route. Touched, a reload costs a
// draft — Composer keeps its text, its picked mentions and its attached images
// in memory for the page's lifetime (src/ui/state/usePersistentState.js), so
// reloading under somebody mid-post throws away work they cannot get back.
// There the new build waits, and the next load takes it.
//
// It lives in its own module rather than in register-sw.js because a rule that
// exists in two copies is a rule that holds in one of them: the Freenet build
// has no service worker at all, and "do not reload under somebody who is
// typing" is not a property of service workers.

import { sessionStore } from './core/web-storage.js';

/**
 * A reload loop would be invisible and total — the app would never finish
 * starting — so the swap is capped per tab rather than trusted. Two in a
 * minute is more than any real deploy needs and far less than a loop.
 */
const GUARD_KEY = 'the-social/sw-reloads';
const GUARD_WINDOW = 60_000;
const GUARD_LIMIT = 2;

/** False once the person has done something a reload would throw away. */
let touched = false;

/**
 * Start noticing whether anybody is using this page. Idempotent: both
 * mechanisms call it, and in a Freenet build only one of them runs.
 */
export function watchForInteraction(scope = globalThis) {
  if (watchForInteraction.watching) return;
  watchForInteraction.watching = true;
  const mark = () => {
    touched = true;
  };
  // Capture, so a handler that stops propagation does not also stop this; once,
  // because the first one is the whole answer. Scrolling is deliberately not in
  // the list: a lost scroll position is not lost work.
  for (const type of ['pointerdown', 'keydown', 'touchstart']) {
    scope.addEventListener?.(type, mark, { capture: true, once: true, passive: true });
  }
}

/** Whether this page is still one nothing would be lost by replacing. */
export const untouched = () => !touched;

/**
 * Whether this tab may swap builds again, recording the attempt if it may.
 *
 * Deliberately not a question anybody can ask twice for free: asking is what
 * spends the budget, because the thing it is guarding against is a reload that
 * asks again on the other side.
 */
export function allowReload(storage = sessionStore()) {
  // A default argument, and one that cannot throw: `sessionStore()` reads the
  // property inside its own try (core/web-storage.js). Written as
  // `globalThis.sessionStorage` it would throw *outside* the try below, in
  // every Freenet container, where reading the property is denied — which is
  // precisely the mistake docs/FREENET.md §10 records three times. Here it
  // came out of the update watch's notification handler and left the page on
  // the old build, silently, which is the one failure this rule exists to
  // prevent.
  if (!storage) return true;
  try {
    const now = Date.now();
    const recent = JSON.parse(storage.getItem(GUARD_KEY) ?? '[]').filter(
      (at) => typeof at === 'number' && now - at < GUARD_WINDOW,
    );
    if (recent.length >= GUARD_LIMIT) return false;
    storage.setItem(GUARD_KEY, JSON.stringify([...recent, now]));
    return true;
  } catch {
    // A store that is there and refuses (a full quota, a locked-down private
    // window): the guard is a safety net, not the mechanism, so its failure
    // must not stop updates.
    return true;
  }
}

/** For tests: forget that this page was touched. */
export function resetInteraction() {
  touched = false;
  watchForInteraction.watching = false;
}
