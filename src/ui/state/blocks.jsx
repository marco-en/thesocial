// The block and mute lists, and the threshold that collapses a post
// (DESIGN.md §7.3), as the interface reads them.
//
// `useBlocks()` re-renders on every change to either list, so a card that shows
// "muted" updates the moment the list does — including when the change arrived
// as a block published on another device of this person's.

import { useCallback } from 'react';
import { useServices } from './services.jsx';
import { useViews } from './views.jsx';
import { usePublish } from './actions.js';
import { useEmitterVersion } from './useEmitter.js';

/** How many of the people you follow must have blocked someone to collapse their posts. */
export const BLOCK_THRESHOLDS = Object.freeze([0, 1, 2, 5]);

export function useBlocks() {
  const { blocks } = useServices();
  useEmitterVersion(blocks, ['change']);
  const publish = usePublish();
  return {
    isBlocked: (author) => blocks.isBlocked(author),
    isMuted: (author) => blocks.isMuted(author),
    isHidden: (author) => blocks.isHidden(author),
    blocked: () => blocks.blocked(),
    muted: () => blocks.muted(),
    block: (author) => blocks.block(author, publish),
    unblock: (author) => blocks.unblock(author, publish),
    mute: (author) => blocks.mute(author),
    unmute: (author) => blocks.unmute(author),
  };
}

/**
 * Whether a post's author is collapsed for this reader, and who put them
 * there: `{ blockers, collapsed }`. Only the blocks of people you follow count
 * — a global tally is brigadable by anyone willing to make keypairs — and the
 * answer is never a refusal, only a card the reader can open.
 */
export function useDemotion(author) {
  const { settings } = useServices();
  const views = useViews();
  const threshold = BLOCK_THRESHOLDS.includes(settings.blockThreshold) ? settings.blockThreshold : 2;
  const blockers = views.blockersAmongFollows(author);
  return { blockers, collapsed: threshold > 0 && blockers.size >= threshold };
}

/** Read and change the threshold; 0 is off. */
export function useBlockThreshold() {
  const { settings, saveSettings } = useServices();
  const set = useCallback(
    async (value) => {
      settings.blockThreshold = value;
      await saveSettings(settings);
    },
    [settings, saveSettings],
  );
  return [settings.blockThreshold, set];
}
