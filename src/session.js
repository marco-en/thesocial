// Whose turn it is to run the profile, over the life of this tab.
//
// A profile may be written by one tab at a time (src/profile-lock.js), but the
// person opening a second tab did not ask to be told that: they asked to use
// the app. So ownership follows them. Opening or returning to a tab takes the
// profile over; the tab they left stops and waits, and takes it back when they
// come back to it. Nothing is refused and nothing is queued behind a message
// they have to read.
//
// Four states:
//   starting   building the services; the page's own "Starting…" is still up
//   active     this tab owns the profile and is running it
//   standby    another tab owns it: this one is halted, its last screen frozen
//   failed     it cannot run here at all (BootError)
//
// Standby is not sleep in the browser's sense: a tab that is merely in the
// background keeps running, keeps its peers, and keeps receiving. Only two
// things end a turn — another tab asking for it, and the browser saying it is
// about to freeze this one, which it has to answer before it can no longer
// answer anything.
//
// Coming back always builds the services again rather than resuming the old
// ones: the other tab wrote while this one was away, so the only honest thing
// to show is what is on disk now.

import { bootstrap, BootError, preflight, profileFrom } from './bootstrap.js';
import { ProfileLock } from './profile-lock.js';

// Focus settles before the profile is asked for, so moving across two tabs of
// the app on the way to somewhere else doesn't drag it along behind.
const SETTLE_MS = 250;

/**
 * Start running the profile, and keep running it as long as this tab is the
 * one in front. `onChange` is called with { state, services, generation,
 * error, resume } on every change; `generation` counts the turns, so a
 * renderer can tell a new set of services from the old one.
 *
 * @returns {{ resume: () => void }}
 */
export function startSession({ onChange }) {
  const params = new URLSearchParams(location.search);
  let state = 'starting';
  let services = null;
  let generation = 0;
  let error = null;
  let lock = null;

  const publish = () => onChange({ state, services, generation, error, resume });

  const enter = (next) => {
    state = next;
    publish();
  };

  const fail = (reason) => {
    error = reason instanceof BootError ? reason : new BootError('boot.failed', null, {}, String(reason?.message ?? reason));
    if (!(reason instanceof BootError)) console.error(reason);
    enter('failed');
  };

  // One at a time: a claim arriving while this tab is still starting up waits
  // its turn rather than standing down a tab that is not up yet.
  let busy = Promise.resolve();
  const queue = (job) => (busy = busy.then(job).catch(fail));

  /** Take the profile over and run it. */
  const take = async () => {
    if (state === 'active' || state === 'failed') return;
    await lock.acquire();
    try {
      services = await bootstrap(params);
    } catch (reason) {
      // Nothing will run here. Hold on to the profile and no tab could have it
      // without taking it by force, which is a second and a half of nothing
      // happening in a tab that would have worked.
      lock.release();
      throw reason;
    }
    generation += 1;
    enter('active');
  };

  /**
   * Give the profile up: stop everything, let the writes under way finish,
   * then release the lock for the tab that asked. The screen stays as it was,
   * frozen behind the standby layer, so returning to this tab does not land on
   * an empty page.
   */
  const standDown = async () => {
    if (state !== 'active') return;
    enter('standby'); // first, so nothing more can be typed into a dying app
    const leaving = services;
    await leaving.shutdown();
    lock.release();
  };

  /**
   * The browser is about to freeze this page, or to put it in the back/forward
   * cache. A sleeping tab can answer no claim, so it must not still hold the
   * profile — and there is no time to wait for anything, hence the synchronous
   * halt and the release before the slow half.
   */
  const sleep = () => {
    if (state !== 'active') return;
    enter('standby');
    const leaving = services;
    leaving.halt({ write: false }); // a write begun now would never be committed
    lock.release();
    queue(() => leaving.shutdown());
  };

  /** Ask for the profile back, if this tab is the one being looked at. */
  const resume = () => {
    if (state === 'standby') queue(take);
  };

  let settling = null;
  const wake = () => {
    clearTimeout(settling);
    settling = setTimeout(() => document.hasFocus() && resume(), SETTLE_MS);
  };

  try {
    lock = new ProfileLock(profileFrom(params));
  } catch (reason) {
    fail(reason);
    return { resume };
  }

  lock.on('wanted', () => queue(standDown)); // another tab asked for it
  lock.on('lost', () => queue(standDown)); // it was taken from us: we were asleep

  window.addEventListener('focus', wake);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wake());
  document.addEventListener('resume', wake); // unfrozen
  window.addEventListener('pageshow', (event) => event.persisted && wake()); // out of the back/forward cache
  document.addEventListener('freeze', sleep);
  window.addEventListener('pagehide', (event) => (event.persisted ? sleep() : services?.halt()));

  // The browser checks before it starts, so a browser that cannot run the app
  // never takes the profile off a tab that can.
  queue(() => preflight().then(take));

  return { resume };
}
