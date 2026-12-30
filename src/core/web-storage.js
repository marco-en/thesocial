// `localStorage` and `sessionStorage`, where they can be reached at all.
//
// Reading either *property* can throw. In a frame sandboxed without
// `allow-same-origin` the document has an opaque origin, and Chrome answers
// with "Failed to read the 'localStorage' property from 'Window': The document
// is sandboxed and lacks the 'allow-same-origin' flag." — not undefined, not an
// empty store, an exception. Firefox throws for a blocked origin, and so does
// Chrome with third-party data disabled.
//
// The app already treated these as unreliable: every use wraps the *call* in a
// try. What it did not treat as unreliable was the *access*, and several of
// those uses took the store as a default parameter —
// `storage = globalThis.localStorage` — which is evaluated at the call, outside
// the try that was meant to protect it. So the guard never ran. Freenet's
// container is a context where this actually happens (docs/FREENET.md §2.1),
// and there it left the page on "Starting…" with no app and no explanation,
// because the first read is on the path that picks the language.
//
// Hence these two functions, which are the only correct way to ask: read inside
// a try, hand back null when there is nothing usable, and let the caller's
// `?.` do the rest. Same lesson as core/support.js and the service-worker
// container: presence is not usability.

/** `localStorage`, or null where it cannot be read. Never throws. */
export function localStore(scope = globalThis) {
  try {
    return scope.localStorage ?? null;
  } catch {
    return null;
  }
}

/** `sessionStorage`, or null where it cannot be read. Never throws. */
export function sessionStore(scope = globalThis) {
  try {
    return scope.sessionStorage ?? null;
  } catch {
    return null;
  }
}
