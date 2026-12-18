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
//   No skipWaiting, no clients.claim. A page keeps the build it started on for
//   as long as it is open. A new worker installs in the background, waits, and
//   takes over the next time every tab and window of the app has been closed —
//   which for an installed app is the next launch. Claiming would swap the
//   cache under a running page, and Vite's lazily loaded chunks (the image
//   viewer, the language catalogues) are fetched *during* the session: a page
//   that started on build A would ask for a chunk of build A and be handed
//   build B's cache, which does not have it.
//
//   Same-origin GET only, inside our own scope. Everything else — the tracker
//   WebSockets, WebRTC, a cross-origin request we have not thought of — is left
//   to the browser untouched. The worker is the one piece of this app that sits
//   between it and the network, so it is written to get out of the way.

const BUILD = '__BUILD__';
const PRECACHE = __PRECACHE__;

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
  // this build does not know about, so it goes to the network and is not kept.
  event.respondWith(caches.match(target.origin + target.pathname).then((hit) => hit ?? fetch(request)));
});

// A waiting worker activates on its own once the app is fully closed. This lets
// the page offer "reload to update" instead of waiting, if it ever grows that
// button; the worker answers to nobody else, so an unused handler costs nothing.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
