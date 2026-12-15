// React side of conversations: the snapshot every Messages screen reads, and
// the hook that turns an encrypted attachment into something an <img> can show.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { decryptImage } from '../../core/chat.js';
import { useServices } from './services.jsx';
import { useEmitterVersion } from './useEmitter.js';

const ChatsContext = createContext(null);

export function ChatsProvider({ children }) {
  const { chats, blocks } = useServices();
  const version = useEmitterVersion(chats, ['change']);
  const blocked = useEmitterVersion(blocks, ['change']);
  // `version` stands for the service's content, which changes in place.
  const snapshot = useMemo(() => withoutBlocked(chats.snapshot(), blocks), [chats, blocks, version, blocked]);
  return <ChatsContext.Provider value={snapshot}>{children}</ChatsContext.Provider>;
}

/**
 * A blocked person's conversation leaves every list and every count
 * (DESIGN.md §7.3): nothing new of theirs is carried, so a thread that can
 * only be one-sided from here on has no business among the live ones, and an
 * unread badge for it could never be cleared. Muting is about feeds and leaves
 * conversations alone. A group is keyed by its own id, never a person's, so it
 * is untouched either way.
 *
 * The history itself is not deleted — it is this device's own plaintext and
 * the only copy there is (§3.1) — so unblocking brings the conversation back.
 */
function withoutBlocked(snapshot, blocks) {
  if (!blocks) return snapshot;
  const carried = (c) => Boolean(c.group) || !blocks.isBlocked(c.key);
  const conversations = snapshot.conversations.filter(carried);
  if (conversations.length === snapshot.conversations.length) return snapshot;
  const open = conversations.filter((c) => c.state === 'open');
  return {
    ...snapshot,
    conversations,
    open,
    requests: conversations.filter((c) => c.state === 'request'),
    unreadTotal: open.reduce((n, c) => n + (c.unread ?? 0), 0),
  };
}

/** @returns {{ scanning, conversations, open, requests, unreadTotal }} */
export function useChats() {
  const snapshot = useContext(ChatsContext);
  if (!snapshot) throw new Error('useChats() outside <ChatsProvider>');
  return snapshot;
}

/**
 * One conversation, including an empty one for a person never written to —
 * which the service builds, because what the first message to them will be
 * encrypted with depends on the keys they have published, not on a default
 * this layer could invent.
 */
export function useConversation(partner) {
  const { chats } = useServices();
  const { conversations } = useChats();
  return useMemo(() => chats.conversation(partner), [chats, conversations, partner]);
}

// One object URL per decrypted attachment, shared by every component showing
// it and revoked a while after the last of them goes away. The decrypted bytes
// are never cached beyond the URL: the browser holds the blob, we hold a
// string.
const REVOKE_DELAY_MS = 30_000;
const urls = new Map(); // hash -> { promise, url, users, timer }

function acquire(media, version) {
  let slot = urls.get(version.hash);
  if (!slot) {
    slot = { url: null, users: 0, timer: null, promise: null };
    slot.promise = media
      .bytes(version.hash)
      .then((ciphertext) => (ciphertext ? decryptImage(version, ciphertext) : null))
      .then((bytes) => {
        if (!bytes) {
          urls.delete(version.hash); // evicted, or it did not decrypt
          return null;
        }
        slot.url = URL.createObjectURL(new Blob([bytes], { type: version.type }));
        return slot.url;
      })
      .catch(() => {
        // A payload that named a key the blob does not open with. The picture
        // stays a placeholder; there is nothing useful to say about it.
        urls.delete(version.hash);
        return null;
      });
    urls.set(version.hash, slot);
  }
  clearTimeout(slot.timer);
  slot.users++;
  return slot.promise;
}

function release(hash) {
  const slot = urls.get(hash);
  if (!slot || --slot.users > 0) return;
  slot.timer = setTimeout(() => {
    if (slot.users > 0) return;
    if (slot.url) URL.revokeObjectURL(slot.url);
    urls.delete(hash);
  }, REVOKE_DELAY_MS);
}

/**
 * An object URL for one encrypted attachment version, fetching its ciphertext
 * from peers while `load` is true: { url, status }. The hash is the hash of
 * the ciphertext, so the blob layer checks and serves it like any other blob
 * (docs/MESSAGING.md §8); the key comes from the sealed payload and never
 * leaves this device.
 */
export function useAttachmentUrl(version, { load = true } = {}) {
  const { media } = useServices();
  const hash = version?.hash ?? '';
  const wanted = Boolean(version) && load;

  const subscribe = useCallback(
    (onChange) => (hash ? media.on('change', (changed) => changed === hash && onChange()) : () => {}),
    [media, hash],
  );
  const status = useSyncExternalStore(subscribe, () => (hash ? media.status(hash) : 'idle'));

  useEffect(() => {
    if (wanted && status === 'idle') media.request(hash);
  }, [media, hash, wanted, status]);

  const ready = wanted && status === 'ready';
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    acquire(media, version).then((value) => live && setUrl(value));
    return () => {
      live = false;
      release(hash);
    };
    // `version` is a field of a signed-and-sealed payload: for one hash it never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, hash, ready]);

  return { url: ready ? url : null, status };
}
