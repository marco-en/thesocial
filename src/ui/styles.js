// Where the style sheets Material UI generates are kept.
//
// In Arabic the interface is mirrored. `dir="rtl"` on the document (see
// i18n/index.jsx) does the text, but not the styles: Material UI's components
// still position parts of themselves with `left`, `marginLeft` and
// `translateX`, which in a mirrored layout point the wrong way (the switch
// thumb, the tab indicator, a menu's corner). Running every rule through
// stylis-plugin-rtl as it is inserted flips those properties, which is the
// supported way to do this with Emotion.
//
// So there are two caches, each with its own class-name prefix, and the one in
// use follows the direction. Switching language re-renders the tree, the
// components insert their rules into the other cache, and the class names
// differ, so nothing collides with what the first cache inserted.
//
// The prefixer has to be listed explicitly: passing `stylisPlugins` replaces
// Emotion's defaults, and vendor prefixes would otherwise be lost.

import createCache from '@emotion/cache';
import { prefixer } from 'stylis';
import rtlPlugin from 'stylis-plugin-rtl';

const caches = {};

/**
 * The Emotion cache for a writing direction ('ltr' or 'rtl').
 *
 * The cache key is only the prefix of generated class names, so it kept the old
 * product's name rather than churning every class for nothing (RENAME.md §5).
 */
export function styleCacheFor(direction) {
  const key = direction === 'rtl' ? 'rtl' : 'ltr';
  caches[key] ??=
    key === 'rtl'
      ? createCache({ key: 'wisp-rtl', stylisPlugins: [prefixer, rtlPlugin] })
      : createCache({ key: 'wisp' });
  return caches[key];
}
