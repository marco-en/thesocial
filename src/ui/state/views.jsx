// Derived data (profiles, follows, likes, feeds), rebuilt once per batch of
// new messages and shared by every component through useViews().

import { createContext, useContext, useMemo } from 'react';
import { buildViews } from '../../core/views.js';
import { useServices } from './services.jsx';
import { useEmitterVersion } from './useEmitter.js';

const ViewsContext = createContext(null);

export function ViewsProvider({ children }) {
  const { store, identity, blocks } = useServices();
  // `version` stands for the store's content, which changes in place; a purge
  // (blocking, DESIGN.md §7.3) changes it by taking a whole log away.
  const version = useEmitterVersion(store, ['message', 'purged']);
  // Muting is local and publishes nothing, so no message announces it: the
  // views have to be rebuilt when either list changes.
  const lists = useEmitterVersion(blocks, ['change']);
  const views = useMemo(
    () => buildViews(store, identity.id, { hidden: (person) => blocks.isHidden(person) }),
    [store, identity, blocks, version, lists],
  );
  return <ViewsContext.Provider value={views}>{children}</ViewsContext.Provider>;
}

/** @returns {ReturnType<typeof buildViews>} */
export function useViews() {
  const views = useContext(ViewsContext);
  if (!views) throw new Error('useViews() outside <ViewsProvider>');
  return views;
}
