// Who owns a profile right now, and how it passes from tab to tab.
//
// One tab at a time may write a profile's logs: two writers would give a log
// two messages with the same seq, which forks it (core/store.js). The owner
// holds an exclusive Web Lock for as long as its turn lasts.
//
// A second tab does not refuse to start. It asks for the profile over a
// BroadcastChannel, the owner stops and lets go, and the asking tab has it
// within a few hundred milliseconds — so switching tabs is something the
// person does, not something they are told about (src/session.js).
//
// A tab that answers nothing is the awkward case: frozen by the browser, or
// hung. It cannot stand down, and it cannot be waited for either, so after a
// pause the lock is taken from it with `steal`. The pause is there to tell
// "asleep" from "busy": a tab that answers the claim says so, and is then
// given as long as it needs. Stealing from a tab that is still shutting down
// is the one thing that could fork a log, so it is exactly what the answer
// rules out.
//
// Events:
//   'wanted'  another tab asked for the profile; stand down, then release()
//   'lost'    the lock was taken from us (we were asleep, or too slow)

import { Emitter } from './core/emitter.js';

const CLAIM = 'claim';
const STANDING_DOWN = 'standing-down';

// How long a silent owner is given before the lock is taken from it. Long
// enough that a tab which is merely busy gets its answer out first, short
// enough not to read as a hang to the person waiting.
const SILENT_GRACE_MS = 1500;
// Once it has answered, how long it may take. A shutdown waits for writes
// already under way (bootstrap.js), and a big replication pass is slow.
const ANSWERED_GRACE_MS = 10_000;
const POLL_MS = 100;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ProfileLock extends Emitter {
  #key;
  #channel = null;
  #id = globalThis.crypto?.randomUUID?.() ?? String(Math.random());
  #held = false;
  #stop = null; // resolving this releases the Web Lock
  #answered = false; // the owner says it is going
  #yielding = false; // we have already been asked, this turn
  #usable = true; // false once the browser has refused the API outright

  constructor(name) {
    super();
    this.#key = `p2p-social/profile/${name}`;
    if (!this.supported) return;
    this.#channel = new BroadcastChannel(`${this.#key}/ownership`);
    this.#channel.onmessage = (event) => this.#onMessage(event.data);
  }

  /**
   * False in a browser without Web Locks, where nothing can be guaranteed:
   * there the app runs unprotected, as it did before any of this existed.
   *
   * "Without" covers two cases, and the second was found the hard way. A
   * sandboxed frame with an opaque origin *has* `navigator.locks` and refuses
   * every `request()` with a SecurityError — so a presence test passes and the
   * app then waits for a lock it can never be granted. In a Freenet container
   * that is not a corner case, it is every page (docs/FREENET.md §2.1), and it
   * left the app on "Starting…" with nothing in the console at all: the refusal
   * was caught, reported as "the request was dropped", and `acquire()` returned
   * false for ever.
   *
   * A browser that denies the API and a browser that lacks it are the same
   * browser as far as this class is concerned, so the first refusal sets
   * `#usable` and this getter tells the truth from then on. The alternative —
   * a third outcome threaded through `acquire()` — would put a new branch
   * through the one piece of code whose mistakes fork a log (DESIGN.md §9).
   */
  get supported() {
    return this.#usable && Boolean(globalThis.navigator?.locks && globalThis.BroadcastChannel);
  }

  /**
   * The browser has refused the Web Locks API itself, rather than declining
   * this request. A denied request is answered with a SecurityError (sandboxed
   * origin) or a NotSupportedError; an aborted or stolen one is an AbortError.
   */
  #refused(error) {
    return error?.name === 'SecurityError' || error?.name === 'NotSupportedError';
  }

  #onMessage(data) {
    if (!data || data.from === this.#id) return;
    if (data.type === STANDING_DOWN) this.#answered = true;
    if (data.type === CLAIM && this.#held) {
      // Answer every time — each answer is what buys a slow stop more time —
      // but only start standing down once.
      this.#channel.postMessage({ type: STANDING_DOWN, from: this.#id });
      if (this.#yielding) return;
      this.#yielding = true;
      this.emit('wanted');
    }
  }

  /**
   * Take the profile: ask whoever holds it to stand down, then wait for the
   * lock — and take it by force if nothing answers. Resolves true once this
   * tab owns it.
   */
  async acquire() {
    if (this.#held) return true;
    if (!this.supported) return (this.#held = true);

    this.#answered = false;
    const claim = () => this.#channel.postMessage({ type: CLAIM, from: this.#id });
    claim();

    const queued = new AbortController();
    const granted = this.#hold({ signal: queued.signal });
    const asked = Date.now();
    for (;;) {
      const got = await Promise.race([granted, delay(POLL_MS).then(() => null)]);
      if (got !== null) return got;
      // Ask again, every time round. Two tabs opened in the same instant both
      // ask before either holds anything, so the first claim can land on a tab
      // that has nothing to give up yet; the next one finds it holding the
      // profile, and the handover is the quiet kind rather than a theft.
      claim();
      const grace = this.#answered ? ANSWERED_GRACE_MS : SILENT_GRACE_MS;
      if (Date.now() - asked < grace) continue;
      // Nothing answered and nothing was released: the owner is asleep.
      queued.abort();
      await granted;
      return this.#hold({ steal: true });
    }
  }

  /** Let the profile go, so the tab waiting for it can start. */
  release() {
    if (!this.#held) return;
    this.#held = false;
    this.#stop?.(); // resolving the lock callback's promise releases the lock
    this.#stop = null;
  }

  /**
   * One attempt at the lock. Resolves true while this tab holds it, false if
   * the request was dropped before it was granted. Losing a lock we already
   * held — only `steal` does that — is reported as 'lost' instead: the holder
   * finds out from its own request being rejected.
   */
  #hold(options) {
    return new Promise((resolve) => {
      let owned = false;
      // A refusal arrives either way: Chrome rejects the promise, and a throw
      // from the call itself is just as possible. Both end in `fail`.
      const fail = (error) => {
        if (this.#refused(error)) {
          // There is no lock to be had here and there never will be. Run
          // unprotected, which is what a browser without Web Locks already
          // does — rather than wait for a grant that cannot come.
          this.#usable = false;
          this.#held = true;
          this.#yielding = false;
          resolve(true);
          return;
        }
        if (owned && this.#held) {
          this.#held = false;
          this.#stop = null;
          this.emit('lost');
        }
        resolve(false);
      };

      try {
        navigator.locks
          .request(this.#key, options, (lock) => {
            owned = true;
            this.#held = true;
            this.#yielding = false; // a new turn: nobody has asked for this one yet
            resolve(true);
            return new Promise((release) => {
              this.#stop = release;
            });
          })
          .catch(fail);
      } catch (error) {
        fail(error);
      }
    });
  }
}
