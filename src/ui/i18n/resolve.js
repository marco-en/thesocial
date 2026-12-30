// Which language to show, and remembering the choice.
//
// There is no server to read an Accept-Language header with (DESIGN.md §1: the
// app is a static site), so the browser's own copy of that preference is what
// we read: `navigator.languages`, in order, which is exactly the list the
// browser would send as Accept-Language. Nothing is sent anywhere.
//
// Order of preference:
//   1. ?lang=<code> in the address — an override for tests and for links;
//      never saved, so it doesn't change what the browser remembers.
//   2. the choice saved here before, from the language menu.
//   3. the browser's languages, best match first.
//   4. English.
//
// The choice lives in localStorage, not with the other settings in IndexedDB
// (DESIGN.md §9), for two reasons: it is needed synchronously, before anything
// is opened, so the first paint is already in the right language; and a startup
// that fails before the database opens still has to say why in a language the
// person reads. It is per browser, not per ?profile= slot: the interface's
// language is a property of the person reading, not of an identity.

import { localStore } from '../../core/web-storage.js';
import { baseSubtag, DEFAULT_LANGUAGE, isLanguage } from './languages.js';

// Keeps the old product's name on purpose: renaming the key would lose the
// chosen language for everyone already using the app, and gain nothing a user
// can see (docs/RENAME.md §5).
export const STORAGE_KEY = 'wisp/lang';

/** The saved choice, or null. Never throws: storage can be disabled or full. */
export function savedLanguage(storage = localStore()) {
  try {
    const code = storage?.getItem(STORAGE_KEY);
    return isLanguage(code) ? code : null;
  } catch {
    return null;
  }
}

/** Remember a choice, or forget it with null. Silent if storage is unavailable. */
export function saveLanguage(code, storage = localStore()) {
  try {
    if (code === null) storage?.removeItem(STORAGE_KEY);
    else if (isLanguage(code)) storage?.setItem(STORAGE_KEY, code);
  } catch {
    // Private browsing, a full quota, a blocked origin: the language still
    // applies to this page, it just isn't remembered for the next one.
  }
}

/**
 * The first of the browser's preferred languages we have, or null.
 * @param {string[]} preferred  navigator.languages, best first
 */
export function matchPreferred(preferred = []) {
  for (const tag of preferred) {
    const base = baseSubtag(tag);
    if (isLanguage(base)) return base;
  }
  return null;
}

/**
 * The language to show. Pure, so the tests can try every combination.
 *
 * @param {object}   [sources]
 * @param {string}   [sources.requested]  ?lang= from the address
 * @param {string}   [sources.saved]      what was saved before
 * @param {string[]} [sources.preferred]  the browser's languages, best first
 */
export function resolveLanguage({ requested = null, saved = null, preferred = [] } = {}) {
  const asked = baseSubtag(requested);
  if (isLanguage(asked)) return asked;
  if (isLanguage(saved)) return saved;
  return matchPreferred(preferred) ?? DEFAULT_LANGUAGE;
}

/** resolveLanguage() for the page we are running in. */
export function languageForPage({
  search = globalThis.location?.search ?? '',
  storage = localStore(),
  navigator: nav = globalThis.navigator,
} = {}) {
  return resolveLanguage({
    requested: new URLSearchParams(search).get('lang'),
    saved: savedLanguage(storage),
    preferred: nav?.languages ?? (nav?.language ? [nav.language] : []),
  });
}
