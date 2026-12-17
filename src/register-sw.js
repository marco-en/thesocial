// Registering the service worker (src/sw.js), which is what lets the app start
// with no network — the thing an installed app is expected to do and a page is
// not.
//
// Deliberately independent of bootstrap(): the worker is about *loading* the
// app, and bootstrap is about running it. One failing must not take the other
// down, so nothing here throws into the startup path and nothing here is
// awaited before the first paint.

/**
 * Register the worker, if there is one to register.
 *
 * Does nothing in development: the worker is written by the build
 * (vite.config.js), so in `npm start` there is no sw.js and an attempt would
 * only log a 404 on every reload. Nothing in the app depends on it, which is
 * what makes that acceptable — offline start is the one thing the dev server
 * cannot show you.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD) return;
  // A worker needs a secure context, and so does the rest of the app:
  // bootstrap() is already refusing to start without one, with an explanation.
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

  // './sw.js' against the document URL, not import.meta.url, which would point
  // into assets/ and register a worker scoped to it. The document's own
  // directory is the app's root wherever dist/ is served from, and hash routing
  // (DESIGN.md §4.4) means that stays true on every page of the app.
  const start = () =>
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((error) => {
      // Worth a line in the console and nothing more: the app works without it,
      // and the browsers that refuse (private windows, in some of them) refuse
      // every time.
      console.warn('service worker not registered:', error);
    });

  // After `load`, so that fetching and installing an entire copy of the app
  // never competes with the first paint or with the first connections.
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
