// React side of image and video blobs: status, object URLs, and "is it near
// the screen".

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { joinVideo } from '../../core/videos.js';
import { useServices } from './services.jsx';

const REVOKE_DELAY_MS = 30_000; // keep a URL a while, so reopening the viewer or scrolling back is instant

// One object URL per blob, shared by every component showing it.
// hash -> { promise: Promise<string|null>, url, users, timer }
const urls = new Map();

function acquire(media, hash, type) {
  let slot = urls.get(hash);
  if (!slot) {
    slot = { url: null, users: 0, timer: null, promise: null };
    slot.promise = media.bytes(hash).then((bytes) => {
      if (!bytes) {
        urls.delete(hash); // evicted meanwhile: try again next time
        return null;
      }
      slot.url = URL.createObjectURL(new Blob([bytes], { type }));
      return slot.url;
    });
    urls.set(hash, slot);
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
 * Object URLs for image versions ({ hash, type }, or null), fetching each from
 * peers where `load` is true (one boolean, or one per version). Returns
 * [{ url, status }] in the same order; url is null until the blob is here.
 */
export function useBlobUrls(variants, { load = true } = {}) {
  const { media } = useServices();
  const loads = variants.map((v, i) => Boolean(v) && (Array.isArray(load) ? Boolean(load[i]) : load));
  const hashes = variants.map((v) => v?.hash ?? '');
  const hashKey = hashes.join('|');

  const subscribe = useCallback(
    (onChange) => {
      const watched = new Set(hashKey.split('|').filter(Boolean));
      return watched.size ? media.on('change', (hash) => watched.has(hash) && onChange()) : () => {};
    },
    [media, hashKey],
  );
  const statusKey = useSyncExternalStore(subscribe, () => hashes.map((h) => (h ? media.status(h) : 'idle')).join('|'));
  const statuses = statusKey.split('|');

  const requestKey = hashes.map((h, i) => (loads[i] && statuses[i] === 'idle' ? h : '')).join('|');
  useEffect(() => {
    for (const hash of requestKey.split('|')) if (hash) media.request(hash);
  }, [media, requestKey]);

  // "hash type" for every version that is here and wanted.
  const readyKey = variants.map((v, i) => (loads[i] && statuses[i] === 'ready' ? `${v.hash} ${v.type}` : '')).join('|');
  const [urls, setUrls] = useState({});
  useEffect(() => {
    const ready = readyKey.split('|').filter(Boolean).map((item) => item.split(' '));
    let live = true;
    for (const [hash, type] of ready) {
      acquire(media, hash, type).then((url) => live && url && setUrls((prev) => (prev[hash] === url ? prev : { ...prev, [hash]: url })));
    }
    return () => {
      live = false;
      for (const [hash] of ready) release(hash);
    };
  }, [media, readyKey]);

  return variants.map((v, i) => ({
    url: v && loads[i] && statuses[i] === 'ready' ? (urls[v.hash] ?? null) : null,
    status: statuses[i],
  }));
}

/** useBlobUrls for one version: { url, status }. */
export const useBlobUrl = (variant, options) => useBlobUrls([variant], options)[0];

/**
 * A post's video, for the player (DESIGN.md §4.5, §7.4).
 *
 * **Nothing is fetched until `start()`** — not the manifest, not a segment.
 * A feed that spends somebody's data allowance on a clip they did not ask for
 * is the thing §4.5 exists to avoid, and the card can say what it would cost
 * from numbers the post signed. (Background prefetching may have brought the
 * opening already, under the reader's own setting; that is their decision and
 * this is where it pays off.) After `start()`, every blob the manifest names
 * is wanted, and when the last of them is here the fragments are joined into
 * one file and handed to `<video>` through an object URL — release 1 plays a
 * video it holds, and Media Source Extensions come later.
 *
 * Returns:
 *   phase    'idle' | 'loading' | 'ready' | 'unplayable' | 'unreachable'
 *   ms       how much of the clip is stored here, against `video.ms`
 *   waiting  nothing is arriving: no connected peer has the rest
 *   url      the joined file, once there is one
 *   start()  begin, and retry() ask the peers that said no to look again
 *
 * `log` is the log the post was signed in. Without a stored post naming it,
 * a video cannot be fetched from anywhere — the post came in a link (§4.4) —
 * and the phase is 'unreachable': the card shows what it has and offers
 * nothing to press.
 */
export function useVideo(video, log = null) {
  const { media } = useServices();
  const [started, setStarted] = useState(false);
  const [url, setUrl] = useState(null);

  // One subscription for the whole clip. Which hashes those are is not known
  // until the manifest has been read, so membership is asked of the index on
  // each event rather than captured once.
  const subscribe = useCallback(
    (onChange) => {
      if (!started) return () => {};
      return media.on('change', (hash) => {
        if (hash === video.hash || media.videos.blobsOf(video.hash).includes(hash)) onChange();
      });
    },
    [media, video.hash, started],
  );
  const key = useSyncExternalStore(subscribe, () => {
    const { ms, complete, waiting, unplayable, reachable } = media.videoStatus(video.hash, { log });
    return `${ms}|${complete}|${waiting}|${unplayable}|${reachable}`;
  });
  const [ms, complete, waiting, unplayable, reachable] = key.split('|');

  // Once: `Media` remembers the request and takes it up again when the
  // manifest arrives, which is the point at which there is a list of blobs
  // to ask for rather than one hash.
  useEffect(() => {
    if (started) media.requestVideo(video.hash);
  }, [media, video.hash, started]);

  // Joining is the expensive half — a whole clip in memory, and a player that
  // starts — so it waits for the press even where the bytes are already here,
  // which is the ordinary case under "whole videos" (§7.4) and for any clip
  // shorter than an opening.
  useEffect(() => {
    const manifest = media.videos.manifest(video.hash);
    if (!started || complete !== 'true' || !manifest) return undefined;
    let live = true;
    let made = null;
    joinVideo(manifest, (hash) => media.bytes(hash))
      .then((bytes) => {
        // Null means a blob went while we were reading: eviction cannot take
        // one of ours or a followed author's opening, but a stranger's body
        // is cache. Ask for it again rather than leaving somebody looking at
        // a clip that is complete and will not start — wanting it emits the
        // change that puts this back into loading.
        if (!live) return;
        if (!bytes) {
          media.requestVideo(video.hash);
          return;
        }
        made = URL.createObjectURL(new Blob([bytes], { type: manifest.mime }));
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [media, video.hash, started, complete]);

  const phase =
    reachable === 'false' ? 'unreachable' : unplayable === 'true' ? 'unplayable' : url ? 'ready' : started ? 'loading' : 'idle';
  return {
    phase,
    ms: Number(ms),
    // Only once somebody asked. Prefetching the opening (§7.4) can leave the
    // manifest wanted and unanswered for an hour, and a card nobody pressed
    // has no business reporting that.
    waiting: waiting === 'true' && started && !url,
    url,
    start: useCallback(() => setStarted(true), []),
    retry: useCallback(() => media.retryVideo(video.hash), [media, video.hash]),
  };
}

/**
 * [ref, near]: near turns true (and stays true) once the element comes within
 * `margin` of the viewport.
 */
export function useNearScreen(margin = '800px') {
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: margin });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, margin]);
  return [ref, near];
}

/** A base64url placeholder as a data: URL the browser can show. */
export const thumbUrl = (thumb) => `data:image/webp;base64,${thumb.replace(/-/g, '+').replace(/_/g, '/')}`;
