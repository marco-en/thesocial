// Links to a post (DESIGN.md §4.4): building one, and handing it to the
// browser's share sheet.
//
// The address of a post is the thread page's, `#/p/<author>/<id>`, so a link
// is the page's own URL with that hash — and **without** the query string.
// That part matters: `?profile=` and `?trackers=` (bootstrap.js) belong to the
// tab they were typed in, and a link copied from a test tab would otherwise
// drop its recipient into a separate database with pinned trackers.
//
// The seed lives in the hash, which browsers do not send to the host, so under
// hash routing nothing about which post was shared reaches the server that
// served the app.

import { encodeSeed } from '../../core/seed.js';

/** The app's own address, with nothing of this tab's session in it. */
export function appUrl(location = globalThis.location) {
  return `${location.origin}${location.pathname}`;
}

/** The link to a post: `<app>#/p/<author>/<id>`, optionally carrying a seed. */
export function postUrl({ id, author }, seed = null, location = globalThis.location) {
  const base = `${appUrl(location)}#/p/${author}/${id}`;
  return seed ? `${base}?s=${seed}` : base;
}

/**
 * The two links §4.4 offers for one post: the plain address, and the same
 * address carrying the post itself. `seeded` is null when the post is too big
 * to travel in a link, which is the caller's signal to offer only the plain
 * one.
 *
 * @param {object}  entry            the post, as the store holds it
 * @param {object}  [profile]        the author's profile entry, to seed a name
 * @returns {Promise<{ plain: string, seeded: string|null }>}
 */
export async function postLinks(entry, profile = null, location = globalThis.location) {
  const ref = { id: entry.id, author: entry.msg.author };
  let seed = null;
  try {
    seed = await encodeSeed(entry, profile);
  } catch {
    seed = null; // never block sharing on the seed
  }
  return { plain: postUrl(ref, null, location), seeded: seed && postUrl(ref, seed, location) };
}

/**
 * Offer a link through the browser's share sheet. Returns false when there is
 * no sheet, or the person dismissed it, so the caller can fall back to copying.
 */
export async function shareUrl(url, title) {
  if (!globalThis.navigator?.share) return false;
  try {
    await navigator.share({ url, title });
    return true;
  } catch {
    return false; // dismissed, or refused by the browser
  }
}
