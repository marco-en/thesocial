// The video attached to something being written, one draft per key — the same
// keys draftImages.js uses ('post', 'reply:<id>', 'quote:<id>'), and kept
// outside React for the same reason: a clip still encoding when you switch
// sections, or close the dialog, lands in its draft anyway. On a phone an
// import is minutes, which makes this the first thing in the app that somebody
// will leave and come back to.
//
// At most one, because a post carries at most one (DESIGN.md §4.5), and never
// alongside images.
//
// Item: {
//   id, name,
//   status: 'encoding' | 'preparing' | 'ready',
//   progress,        // 0..1 while encoding, null where the step cannot say
//   prepared,        // what src/ui/lib/videos.js built, once status is 'ready'
//   posterUrl,       // object URL of the poster, for the card
//   alt, notes,      // 'trimmed' | 'silent', things to tell the person
//   controller,      // AbortController: the cancel button
// }

import { useSyncExternalStore } from 'react';

const drafts = new Map(); // key -> the store below

function createDraft() {
  let item = null;
  const listeners = new Set();
  const emit = () => {
    for (const fn of listeners) fn();
  };
  const revoke = () => {
    if (item?.posterUrl) URL.revokeObjectURL(item.posterUrl);
  };
  return {
    get: () => item,

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    set(next) {
      revoke();
      item = next;
      emit();
    },

    /** Only if it is still the same draft: an encode that finishes after a cancel changes nothing. */
    update(id, changes) {
      if (item?.id !== id) return false;
      if (changes.posterUrl && item.posterUrl && changes.posterUrl !== item.posterUrl) URL.revokeObjectURL(item.posterUrl);
      item = { ...item, ...changes };
      emit();
      return true;
    },

    /** Stop whatever is running and let go of it. */
    clear() {
      item?.controller?.abort();
      revoke();
      item = null;
      emit();
    },
  };
}

/** The video draft for a composer. The same key always gives the same store. */
export function draftVideo(key = 'post') {
  let draft = drafts.get(key);
  if (!draft) drafts.set(key, (draft = createDraft()));
  return draft;
}

export function useDraftVideo(key) {
  const draft = draftVideo(key);
  return useSyncExternalStore(draft.subscribe, draft.get);
}
