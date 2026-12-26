// The service worker: what makes the app start with no network at all.
//
// This file is a *template*. The build (vite.config.js) fills in the two tokens
// below with the real file list and a hash of it, and writes the result to
// dist/sw.js; nothing registers it in development, where it does not exist.
//
// The shape of it is deliberately small, and the reasons are worth keeping:
//
//   One cache per build. `the-social/<hash>` holds exactly the files of one
//   build and nothing else — no opportunistic caching of whatever happens to be
//   fetched. So the cache can never hold half of build A and half of build B,
//   which is the failure that makes an app shell load an index.html pointing at
//   assets that are no longer there.
//
//   One exception, and it keeps that property rather than bending it: the
//   video encoder (DESIGN.md §4.6) is a named file *of this build*, listed in
//   DEFERRED below, which the install deliberately does not fetch. About 200 kB
//   gzipped against an app of some 300, for a thing only somebody importing a
//   video file ever needs — recording one needs none of it, and on a phone
//   recording is the common case. So it is fetched the first time it is asked
//   for and kept in this build's own cache from then on, which means an
//   installed copy that has imported once can do it again with no network, and
//   one that never has pays nothing. It is still exactly one build's files in
//   one build's cache: the list is fixed when the build is written, and a name
//   that is not on it is still never kept.
//
//   Never skipWaiting or claim on its own. Claiming would swap the cache under
//   a running page, and Vite's lazily loaded chunks (the image viewer, the
//   language catalogues) are fetched *during* the session: a page that started
//   on build A would ask for a chunk of build A and be handed build B's cache,
//   which does not have it. So a new worker installs in the background and
//   waits — and the only thing that ever takes it out of waiting early is the
//   page asking, with `skip-waiting`, at a moment when it is about to reload
//   itself into the new build (src/register-sw.js). The claim and the reload
//   are then the same gesture, and nothing ever runs on a cache that is not
//   its own. Left alone, it waits for the browser: the next time every tab and
//   window of the app has been closed, which for an installed app is the next
//   launch.
//
//   Same-origin GET only, inside our own scope. Everything else — the tracker
//   WebSockets, WebRTC, a cross-origin request we have not thought of — is left
//   to the browser untouched. The worker is the one piece of this app that sits
//   between it and the network, so it is written to get out of the way.

// src/sw-notify.js, inlined by the build: what a push turns into on a lock
// screen (docs/NOTIFICATIONS.md §5.5). Inlined rather than imported, because
// everything above about one cache per build assumes one file — and kept in a
// module of its own all the same, so that the part of it which could be wrong
// is tested (test/push.test.js) rather than only looked at.
__NOTIFY__

const BUILD = '__BUILD__';
const PRECACHE = __PRECACHE__;
// Of this build, and fetched only if something asks for it (see above).
const DEFERRED = __DEFERRED__;

const CACHE = `the-social/${BUILD}`;
// The scope root: this file sits beside index.html, so everything the app owns
// is below here. Relative, because dist/ is meant to run from any path
// (vite.config.js `base: './'`) — the browser tests serve it at /dist/.
const BASE = new URL('./', self.location.href);
const url = (file) => new URL(file, BASE).href;

// Read at start and every 6 hours, and deliberately not part of a build
// (DESIGN.md §5.1, public/_headers): an edit to the tracker list has to reach
// clients promptly, so it is never answered from the cache while there is a
// network. The copy is kept only so that a start with no network has a list
// more recent than the one compiled into the bundle.
const LIVE = url('trackers.json');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // Not addAll, and the reason is a redirect. The host canonicalises the two
      // document names — `index.html` → `/` and `about.html` → `/about`, a 307
      // each (wrangler.jsonc `html_handling: "auto-trailing-slash"`) — so a
      // plain fetch of them follows the redirect and the response that arrives
      // is flagged `redirected`. A worker may not answer a *navigation* with
      // such a response: the browser fails the load outright, which is exactly
      // what documentFor() would hand back below. So each response is copied
      // into a clean one and the cache holds no redirect at all.
      //
      // `reload` so that an install never picks up a stale copy from the HTTP
      // cache. All the fetches first and the puts only after, which keeps
      // addAll's one property worth having: a build half in the cache is worse
      // than no cache, so a single failure leaves the old worker in place.
      const entries = await Promise.all(
        PRECACHE.map(async (file) => {
          const response = await fetch(new Request(url(file), { cache: 'reload' }));
          if (!response.ok) throw new Error(`precache ${file}: ${response.status}`);
          // Drain the body here rather than handing the live stream on. Two
          // reasons, and the first is not optional: a response whose body is
          // never read holds its connection, and a browser allows only a
          // handful per origin — leaving all of these open at once deadlocks
          // the install, because the fetches still queued can never get a
          // socket. Reading it also detaches the bytes from the wire response,
          // which is what lets the copy below exist at all.
          const body = await response.blob();
          const headers = new Headers(response.headers);
          // The body above is already decoded, so the wire response's encoding
          // headers would describe it wrongly and the replay would fail trying
          // to decompress plain bytes. Cloudflare compresses; the dev server
          // does not, which is one more reason this never showed up locally.
          headers.delete('content-encoding');
          headers.delete('content-length');
          return [url(file), new Response(body, { status: 200, statusText: 'OK', headers })];
        }),
      );
      await Promise.all(entries.map(([key, response]) => cache.put(key, response)));
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names.filter((name) => name.startsWith('the-social/') && name !== CACHE).map((name) => caches.delete(name)),
      ),
    ),
  );
});

/**
 * Which precached document answers a navigation, or null to leave it to the
 * network. The scope root is index.html; any other path is answered only if
 * that exact document was precached (about.html).
 *
 * Nothing else falls back to index.html, on purpose: the host answers an
 * unknown path with a 404 rather than the app (wrangler.jsonc
 * `not_found_handling: "none"`), and a worker that quietly turned every 404
 * into the app would undo that decision for installed users only — the ones
 * least likely to report it.
 */
function documentFor(target) {
  const root = BASE.href;
  const bare = target.origin + target.pathname; // the query is not part of a document's identity here
  if (bare === root || bare === root + 'index.html') return root + 'index.html';
  return PRECACHE.map(url).includes(bare) ? bare : null;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let target;
  try {
    target = new URL(request.url);
  } catch {
    return;
  }
  if (target.origin !== self.location.origin) return;
  if (!(target.origin + target.pathname).startsWith(BASE.href)) return;

  if (request.mode === 'navigate') {
    const document = documentFor(target);
    if (document) event.respondWith(caches.match(document).then((hit) => hit ?? fetch(request)));
    return;
  }

  if (target.origin + target.pathname === LIVE) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Keep the copy for the next start with no network. Only a real
          // answer: an error page cached here would outlive the outage.
          if (response.ok) caches.open(CACHE).then((cache) => cache.put(LIVE, response.clone()));
          return response;
        })
        .catch(() => caches.match(LIVE).then((hit) => hit ?? Response.error())),
    );
    return;
  }

  // Everything else the app owns: the build's own files, which are either
  // fingerprinted (assets/) or fixed names we precached. A miss means a file
  // this build does not know about, so it goes to the network and is not kept
  // — unless it is one this build deliberately left for later, which is kept
  // the first time it is asked for.
  const path = target.origin + target.pathname;
  const deferred = DEFERRED.map(url).includes(path);
  event.respondWith(
    caches.match(path).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          // Only a real answer, and only into this build's own cache: a 404
          // from a host that has moved on must not be what an installed copy
          // remembers.
          if (deferred && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(path, copy));
          }
          return response;
        }),
    ),
  );
});

// A waiting worker activates on its own once the app is fully closed — which,
// since a reload never leaves the registration without a client, is far too
// rare to be the only way a new build lands. This is how the page takes one
// early (src/register-sw.js): it asks only when it is about to reload itself,
// so activating here never pulls the cache out from under a running page.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

// ---------------------------------------------------------------- push
//
// The one event that runs with the app closed (docs/NOTIFICATIONS.md §5).
//
// Everything that could be wrong here is in the inlined mapping above, which
// is tested; what is left is the shell. It does three things, and none of them
// is a judgement: decrypt (the browser has already done that), look up a name
// in the database the app keeps, and show a notification.
//
// There is no network here and there must not be: a worker woken by a push has
// seconds, and the post that the push is about has very likely not arrived yet
// — which is the point of pushing rather than waiting for gossip. Tapping the
// notification opens the notifications screen, which shows the row with a
// placeholder until replication catches up (§4.3).

// The installed app runs the default profile; `?profile=` is a testing
// affordance (src/bootstrap.js) and nothing installs a second one.
const DB_NAME = 'p2p-social/default';
const SETTINGS_KEY = 'settings';
const STRINGS_KEY = 'pushStrings';

/** Open the app's database read-only, or null if it is not there yet. */
function openDb() {
  return new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME);
    } catch {
      return resolve(null);
    }
    // No version: open whatever is there. If nothing is, this would create an
    // empty database, so an unexpected upgrade is abandoned rather than
    // written — the app owns the schema and the worker only ever reads.
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('messages') || !db.objectStoreNames.contains('meta')) {
        db.close();
        return resolve(null);
      }
      resolve(db);
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

/** An IndexedDB request as a promise that never rejects: undefined on failure. */
const asPromise = (req) =>
  new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });

/**
 * The display name a person published, or null. Profiles count only in the
 * root log (DESIGN.md §3.2), which is the log an author id names, so this is
 * one index lookup and the last `profile` message in it.
 */
async function nameOf(db, person) {
  const entries = await asPromise(db.transaction('messages', 'readonly').objectStore('messages').index('author').getAll(person));
  let name = null;
  for (const entry of entries ?? []) if (entry?.msg?.type === 'profile') name = entry.msg.body.name ?? name;
  return name;
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let payload = null;
      try {
        payload = event.data ? event.data.json() : null;
      } catch {
        payload = null;
      }
      const db = await openDb();
      let options = { name: null, strings: {}, detail: 'who' };
      if (db) {
        try {
          const meta = db.transaction('meta', 'readonly').objectStore('meta');
          const settings = (await asPromise(meta.get(SETTINGS_KEY))) ?? {};
          options.strings = (await asPromise(meta.get(STRINGS_KEY))) ?? {};
          options.detail = settings.pushDetail === 'any' ? 'any' : 'who';
          const read = readPushPayload(payload);
          if (read?.a) options.name = await nameOf(db, read.a);
        } catch {
          // A database being upgraded by a tab that woke at the same moment.
          // The notification is worth showing without a name; it is not worth
          // failing over.
        }
        db.close();
      }

      const notice = notificationFor(payload, options);
      // `userVisibleOnly: true` is mandatory, so something is always shown:
      // a push that showed nothing would cost the subscription. A payload we
      // cannot read still means something happened, and says that much.
      const shown = notice ?? { title: options.strings.any || 'New activity', tag: 'any', hash: '#/notifications', renotify: true };
      await self.registration.showNotification(shown.title, {
        tag: shown.tag,
        renotify: shown.renotify,
        data: { hash: shown.hash },
        badge: new URL('icons/icon-192.png', BASE).href,
        icon: new URL('icons/icon-192.png', BASE).href,
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = event.notification.data?.hash ?? '#/notifications';
  event.waitUntil(
    (async () => {
      const target = new URL(hash, BASE).href;
      for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
        if (!client.url.startsWith(BASE.href)) continue;
        // An app already open goes to the screen rather than being reloaded:
        // the tab holds the live profile (src/session.js) and reloading it
        // would make it fight itself for the database.
        await client.focus();
        client.postMessage({ type: 'notification-click', hash });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// A push service may rotate a subscription whenever it likes (§5.7). The
// worker re-subscribes at once, with the same application server key, so that
// pushes keep arriving; the new endpoint reaches the people who hold a wake
// key the next time the app runs and hands one out, and until then the notices
// are simply in the app, as they are for everybody who never turned this on.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const key = event.oldSubscription?.options?.applicationServerKey;
      if (!key) return;
      try {
        await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      } catch {
        // Nothing to do and nobody to tell: a dead subscription is a feature
        // that is off until the app next runs, never an error anybody reads.
      }
    })(),
  );
});
