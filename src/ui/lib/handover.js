// A note left for the page a reload is about to put in this one's place.
//
// Two things end with the identity changing under the app — restoring a backup
// (DESIGN.md §3.1) and linking this browser as a device (§3.2) — and both end
// the same way: reload, land on #/me, and say that it worked. The note is what
// carries "it worked" across the reload, because the page that did the work is
// not the page that reports it.
//
// Why this is a module and not four lines in each of them: aiming the *next*
// page at a hash also navigates *this* one there, which mounts the section that
// reads the note, consumes it, and shows the notice on a page that is about to
// be thrown away — leaving nothing for the page that matters. The reload
// usually wins that race, which is the worst kind: a heavier first render is
// all it takes to lose it, and what breaks is a message rather than anything
// that looks like a bug. So a page on its way out says so, once, here.

import { sessionStore } from '../../core/web-storage.js';

let reloading = false;

/**
 * Leave a note for the next page, aim it at `hash`, and reload.
 * Everything after this call runs on a page that is going away.
 */
export function reloadTo(hash, key) {
  // The note is a nicety and the reload is the point: a context that refuses
  // session storage (a sandboxed frame — docs/FREENET.md §2.1) must still get
  // its reload, without the notice, rather than an exception instead of both.
  try {
    sessionStore()?.setItem(key, '1');
  } catch {
    // Full, or blocked. The next page simply says nothing.
  }
  reloading = true;
  location.hash = hash;
  location.reload();
}

/**
 * Take the note left by `reloadTo`, if there is one: true once, then never
 * again. False on a page that is itself waiting for a reload — that note is
 * for its successor.
 */
export function takeNote(key) {
  if (reloading) return false;
  try {
    const storage = sessionStore();
    if (storage?.getItem(key) == null) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
