// Reading what a link carried (DESIGN.md §4.4).
//
// A seeded link holds the post itself, verified against the id in its path.
// Such a message cannot be stored — a log is only valid from seq 1 (§4) — so
// it lives in the SeedStore, and these hooks are the only places that look
// there: a post the store holds always wins, so the page swaps to the real
// entry the moment the log arrives.
//
// Rendering uses `peek`, which doesn't reorder the store: recency should
// follow what someone opened, not how often React repainted.

import { useEffect, useState } from 'react';
import { decodeSeed } from '../../core/seed.js';
import { useServices } from './services.jsx';
import { useViews } from './views.jsx';

/** The page's side store of link-carried messages. */
export const useSeeds = () => useServices().seeds ?? null;

/**
 * The entry for a message id: the one this device holds, else one a link
 * carried. A blocked or muted author's wisp is not shown even when a link
 * carries it (§4.4, §7.3): the whole point of a seed is that it needs no
 * peers, which would otherwise make it the one way to push a post at somebody
 * who has refused to carry them.
 */
export function useEntry(id) {
  const views = useViews();
  const seeds = useSeeds();
  const held = views.entryOf(id);
  if (held) return held;
  const seeded = id ? seeds?.peek(id) ?? null : null;
  return seeded && views.isHidden(seeded.msg.author) ? null : seeded;
}

/**
 * Someone's display name: from the profile we hold, else from one a link
 * carried, else null (the card then shows a short id).
 */
export function useName(author) {
  const views = useViews();
  const seeds = useSeeds();
  if (!author) return null; // the card is a placeholder: there is nobody to name yet
  if (views.isHidden(author)) return views.nameOf(author); // never a name a link brought in
  return views.nameOf(author) ?? seeds?.profileOf(author)?.msg.body.name ?? null;
}

/**
 * Take the `?s=` of a link into the side store, if it proves to be the post
 * the path names. Returns true once the seed has been dealt with, whether or
 * not it was any good, so a page can tell "still checking" from "no seed".
 *
 * Nothing is reported when a seed fails to verify: the page shows the
 * placeholder it would have shown anyway (§4.4).
 */
export function useSeedFromLink(code, id, author) {
  const seeds = useSeeds();
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    setSettled(false);
    if (!code || !id || !seeds) {
      setSettled(true);
      return undefined;
    }
    let live = true;
    decodeSeed(code, id, author)
      .then((seed) => {
        if (!live || !seed) return;
        seeds.add(seed.post, seed.profile);
      })
      .finally(() => live && setSettled(true));
    return () => {
      live = false;
    };
  }, [code, id, author, seeds]);

  return settled;
}
