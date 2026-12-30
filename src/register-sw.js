// Registering the service worker (src/sw.js), and making sure a new build
// actually reaches a running app.
//
// Deliberately independent of bootstrap(): the worker is about *loading* the
// app, and bootstrap is about running it. One failing must not take the other
// down, so nothing here throws into the startup path and nothing here is
// awaited before the first paint.
//
// ---------------------------------------------------------------- updating
//
// A worker that only ever waits is a worker nobody ever leaves. The browser
// activates a waiting worker when the registration has no controlled clients
// left — and a *reload* is not that moment: the replacement page is created
// before the old one is torn down, so the registration is never without a
// client and the new build stays waiting. For a tab somebody keeps open, or an
// installed app that is never fully quit, "the next time it is closed" can be
// weeks. Reloading, the one thing anybody tries, does nothing at all, and the
// app the worker is serving is the old `index.html` out of the old build's
// cache — so there is no way to notice either.
//
// So the page drives the swap, and it does it on one rule:
//
//   A new build is taken the moment it is ready, unless the person has already
//   touched this page.
//
// Untouched, a reload costs nothing: nothing has been typed, nothing is open,
// and the app comes back on the same hash route. Touched, a reload costs a
// draft — Composer keeps its text, its picked mentions and its attached images
// in memory for the page's lifetime (src/ui/state/usePersistentState.js), so
// reloading under somebody mid-post throws away work they can't get back.
// There the new build keeps waiting, and the next load takes it: by then the
// worker is already installed, so that load swaps within milliseconds.
//
// That rule is also what makes it safe to activate a new worker early at all.
// The worker's own note explains why claiming a *running* page is wrong — the
// language catalogues and the image viewer are lazily loaded `import()` chunks
// fetched during a session, and a page on build A handed build B's cache would
// ask for a chunk that no longer exists anywhere. Here the claim and the reload
// are the same gesture: the page is replaced the instant the cache under it is,
// and it never asks build B for anything build A had.

/** How often a long-lived page asks whether there is a new build. */
const CHECK_EVERY = 30 * 60 * 1000;
/** And the least time between the checks a tab coming back to the front makes. */
const CHECK_VISIBLE_EVERY = 5 * 60 * 1000;

/**
 * `navigator.serviceWorker`, or null where there is no usable one.
 *
 * Read inside a try, because in a sandboxed frame without `allow-same-origin`
 * the property is *present and throws*: "Service worker is disabled because the
 * context is sandboxed and lacks the 'allow-same-origin' flag." A
 * `'serviceWorker' in navigator` test passes there and the first read then
 * throws — and since this module is called at the top of src/main.jsx, that
 * exception used to abort the entry point and leave the page on "Starting…"
 * for ever. Freenet serves the app in exactly such a frame
 * (docs/FREENET.md §2.1), which is where it was found.
 *
 * The same shape as the storage bug in core/support.js: presence is not
 * usability, and a feature test that only looks is a feature test that lies.
 */
function serviceWorkerContainer() {
  try {
    return navigator.serviceWorker ?? null;
  } catch {
    return null;
  }
}

/**
 * A reload loop would be invisible and total — the app would never finish
 * starting — so the swap is capped per tab rather than trusted. Two in a
 * minute is more than any real deploy needs and far less than a loop.
 */
const GUARD_KEY = 'the-social/sw-reloads';
const GUARD_WINDOW = 60_000;
const GUARD_LIMIT = 2;

/** False once the person has done something a reload would throw away. */
let untouched = true;
let reloading = false;

function watchForInteraction() {
  const touched = () => {
    untouched = false;
  };
  // Capture, so a handler that stops propagation does not also stop this; once,
  // because the first one is the whole answer. Scrolling is deliberately not in
  // the list: a lost scroll position is not lost work.
  for (const type of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(type, touched, { capture: true, once: true, passive: true });
  }
}

/** Whether this tab may swap builds again, recording the attempt if it may. */
function allowReload() {
  try {
    const now = Date.now();
    const recent = JSON.parse(sessionStorage.getItem(GUARD_KEY) ?? '[]')
      .filter((at) => typeof at === 'number' && now - at < GUARD_WINDOW);
    if (recent.length >= GUARD_LIMIT) return false;
    sessionStorage.setItem(GUARD_KEY, JSON.stringify([...recent, now]));
    return true;
  } catch {
    // No sessionStorage (a locked-down private window): the guard is a safety
    // net, not the mechanism, so its absence must not stop updates.
    return true;
  }
}

/**
 * Take the build that is waiting, if there is one and this is a moment to take
 * it. The worker answers `skip-waiting` by activating; activating claims the
 * clients the old worker controlled; that fires `controllerchange`, and the
 * listener below reloads into the new build.
 */
function adopt(registration) {
  const waiting = registration.waiting;
  if (!waiting) return;
  // Nothing is controlling this page, so nothing is holding it on an old build:
  // this is a first install, which must not reload anybody.
  if (!serviceWorkerContainer()?.controller) return;
  if (!untouched) return;
  if (!allowReload()) return;
  waiting.postMessage('skip-waiting');
}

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
  if (!window.isSecureContext) return;
  const container = serviceWorkerContainer();
  if (!container) return;

  const controlledAtStart = Boolean(container.controller);
  watchForInteraction();

  container.addEventListener('controllerchange', () => {
    // A page that started with no controller was on the network, not on a
    // cached build, so a worker claiming it has changed nothing it is showing.
    if (!controlledAtStart || reloading) return;
    reloading = true;
    location.reload();
  });

  // './sw.js' against the document URL, not import.meta.url, which would point
  // into assets/ and register a worker scoped to it. The document's own
  // directory is the app's root wherever dist/ is served from, and hash routing
  // (DESIGN.md §4.4) means that stays true on every page of the app.
  const start = async () => {
    let registration;
    try {
      registration = await container.register('./sw.js', { scope: './' });
    } catch (error) {
      // Worth a line in the console and nothing more: the app works without it,
      // and the browsers that refuse (private windows, in some of them) refuse
      // every time.
      console.warn('service worker not registered:', error);
      return;
    }

    // A build that installed during an earlier visit and never got its moment.
    // This is the common case after a deploy: the reload that found the new
    // worker ran on the old build, and this one is the reload that takes it.
    adopt(registration);

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        // `installed` is the state a worker waits in. By now it is
        // registration.waiting — unless it activated on its own, which is the
        // case adopt() reads as nothing to do.
        if (installing.state === 'installed') adopt(registration);
      });
    });

    let checked = Date.now();
    const check = () => {
      checked = Date.now();
      // Rejects offline, and on anything the host answers that is not a worker.
      // Neither is news: the app is already running the build it has.
      registration.update().catch(() => {});
    };

    // A navigation already triggers an update check, so a page that has just
    // loaded has one in flight; asking again only matters when this load *made*
    // the registration, which is the one case there is nothing to check.
    if (!registration.installing) check();

    setInterval(check, CHECK_EVERY);
    // An installed app is backgrounded and resumed far more often than it is
    // reloaded, and coming back to the front is exactly when a check is worth
    // making: the swap, if there is one, happens before the first tap.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - checked > CHECK_VISIBLE_EVERY) check();
    });
  };

  // After `load`, so that fetching and installing an entire copy of the app
  // never competes with the first paint or with the first connections.
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
