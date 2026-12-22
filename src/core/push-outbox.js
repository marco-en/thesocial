// The sender (docs/NOTIFICATIONS.md §5.4, §5.6): the wake keys this device
// holds, and the small bounded queue of pushes it owes.
//
// What makes this unusual is what it is *not*. There is no server here, and no
// job that runs for anybody: when the person using this device likes a post,
// this device posts an encrypted payload straight to the push service of the
// person who wrote it. One act, one sender, right then. If this device has no
// network at that moment the attempt waits here and is retried, and if it
// never gets through the notice is simply in the app when the other person
// next opens it, with the badge and the icon count that need no network at all
// (§5.6). A push is a notification that is *early*, never one that is owed.
//
// Everything that decides whether a push may happen is in wake.js, as pure
// functions. What is here is the state those functions are asked about: the
// keys, the queue, the clock of what has been sent recently, and the one call
// to `fetch`.
//
// Both the clock and `fetch` are injected. The rules this enforces are all
// about time — an event older than an hour is not pushed, ten an hour to one
// person, a key past its `exp` is not a key — and a rule about time that can
// only be tested by waiting is a rule that is not tested.

import { Emitter } from './emitter.js';
import { canonicalize, utf8 } from './encoding.js';
import { isAuthorId } from './feed.js';
import { linkDevices } from './devices.js';
import { pushRequest } from './push.js';
import {
  WAKE_FRESH_MS,
  WAKE_RATE,
  WAKE_RATE_WINDOW_MS,
  isWakeKey,
  keepWakeKey,
  liveWakeKeys,
  pushEventsFor,
  pushPayloadOf,
  topicOf,
} from './wake.js';

const STATE_KEY = 'push';

/**
 * How many pushes may be waiting. Small on purpose: this is a queue of things
 * that are only worth sending in the next hour, so a long one is a queue of
 * things that will be dropped unsent. Forty is more notices than one person
 * causes in an hour of enthusiastic use.
 */
export const MAX_OUTBOX = 40;

/**
 * How many times one push is attempted before it is given up on. A failure
 * here is a failure to *reach* the push service — a 404 or a 410 drops the key
 * on the first answer (§5.7) — so this is about an outage, and an outage that
 * outlasts six attempts inside one hour is an outage that outlasts the hour.
 */
const MAX_TRIES = 6;

/** Status codes that mean the subscription is gone and must not be tried again. */
const DEAD = new Set([404, 410]);

export class PushOutbox extends Emitter {
  #backend;
  #store;
  #identity;
  #fetch;
  #now;
  #enabled;
  #authorOf;
  #keys = new Map(); // person -> [{ sub, vapid, exp, at }]
  #queue = []; // [{ id, to, k, m, ts, tries }]
  #sent = new Map(); // person -> [times]
  #own = null; // this device's own subscription, as handed out in a wake key
  #unsubscribe = null;
  #draining = null;
  #pending = false;
  #stopped = false;
  #auto = true;

  /**
   * @param {object}   options
   * @param {object}   options.backend   getMeta / setMeta
   * @param {Store}    options.store
   * @param {object}   options.identity  { id, author }
   * @param {Function} [options.fetch]   injected, so the tests can read the request
   * @param {Function} [options.now]     injected clock
   * @param {Function} [options.enabled] () => whether this device may push at all
   * @param {Function} [options.authorOf] (messageId) => the log holding it
   * @param {boolean}  [options.auto]     drain as soon as something is queued.
   *   The app wants that — a push is worth having because it is immediate. A
   *   test does not: it sets the clock itself and then asks what was sent.
   */
  constructor({ backend, store, identity, fetch = globalThis.fetch, now = Date.now, enabled = () => true, authorOf = null, auto = true }) {
    super();
    this.#backend = backend;
    this.#store = store;
    this.#identity = identity;
    this.#fetch = fetch;
    this.#now = now;
    this.#enabled = enabled;
    this.#authorOf = authorOf ?? ((id) => store.get(id)?.msg.author ?? null);
    this.#auto = auto;
  }

  /** Load what was kept and start watching this device's own log. */
  async open() {
    const state = (await this.#backend.getMeta(STATE_KEY)) ?? {};
    for (const [person, keys] of Object.entries(state.keys ?? {})) {
      if (isAuthorId(person) && Array.isArray(keys)) this.#keys.set(person, keys);
    }
    this.#queue = (state.queue ?? []).filter((item) => isAuthorId(item?.to)).slice(0, MAX_OUTBOX);
    for (const [person, times] of Object.entries(state.sent ?? {})) {
      if (isAuthorId(person)) this.#sent.set(person, times.filter(Number.isFinite));
    }
    this.#own = state.own ?? null;
    // Expired keys are dropped at load rather than at use: a key whose `exp`
    // has passed is not a key, and keeping it would mean a restart quietly
    // restored something its owner had already let lapse.
    this.#sweep();
    this.#unsubscribe = this.#store.on('message', (entry) => this.#consider(entry));
    return this;
  }

  stop() {
    this.#stopped = true;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  // ------------------------------------------------------------ the keys

  /** This device's own subscription, as it was last handed out, or null. */
  own() {
    return this.#own;
  }

  /**
   * Remember what this device subscribed with, so it can be handed out and
   * taken back: `{ sub, vapid, exp, given: [person] }`, or null when push is
   * off here. `given` is who already holds this exact key, so that following
   * somebody new costs one message and not a round of them.
   */
  async setOwn(own) {
    this.#own = own;
    await this.#save();
    this.emit('change');
  }

  /** Note that somebody now holds this device's current wake key. */
  async markGiven(person) {
    if (!this.#own || this.#own.given?.includes(person)) return;
    this.#own = { ...this.#own, given: [...(this.#own.given ?? []), person] };
    await this.#save();
  }

  /**
   * The lines the service worker shows, in the reader's own language, left
   * where it can find them (§5.5 as built). A worker has no interface around
   * it and cannot reach the message catalogues; this is the one line of state
   * that costs, and it buys a notification that is not in English on a French
   * phone.
   */
  setStrings(strings) {
    return this.#backend.setMeta('pushStrings', { ...strings }).catch(() => {});
  }

  /** The live wake keys held for a person. */
  keysFor(person) {
    return liveWakeKeys(this.#keys.get(person) ?? [], this.#now());
  }

  /** Everyone who has given this device a key that still works. */
  people() {
    return [...this.#keys.keys()].filter((person) => this.keysFor(person).length > 0);
  }

  /**
   * Take a wake key that arrived in a conversation (§5.3). `payload` has
   * already been checked by the conversation service; it is checked again
   * here, because this is the module that would be the one to regret it.
   */
  async keyFrom(person, payload) {
    if (!isAuthorId(person) || !isWakeKey(payload)) return false;
    const kept = keepWakeKey(this.#keys.get(person) ?? [], payload, this.#now());
    if (kept.length) this.#keys.set(person, kept);
    else this.#keys.delete(person);
    await this.#save();
    this.emit('change');
    return true;
  }

  /**
   * Forget everything about a person: their keys, and anything queued for
   * them. Blocking somebody calls this — a key is permission to ring a phone,
   * and refusing to carry someone is not a state in which to be holding one.
   */
  forget(person) {
    const had = this.#keys.delete(person);
    const before = this.#queue.length;
    this.#queue = this.#queue.filter((item) => item.to !== person);
    this.#sent.delete(person);
    if (had || this.#queue.length !== before) {
      this.#save();
      this.emit('change');
    }
  }

  #sweep() {
    const now = this.#now();
    for (const [person, keys] of [...this.#keys]) {
      const live = liveWakeKeys(keys, now);
      if (live.length) this.#keys.set(person, live);
      else this.#keys.delete(person);
    }
  }

  // ------------------------------------------------------------ the queue

  /** How many pushes are waiting. */
  pending() {
    return this.#queue.length;
  }

  /**
   * One message this device just wrote. Everything about whether it is worth
   * pushing is wake.js's; what is decided here is only whether there is
   * anybody to push it to.
   */
  #consider(entry) {
    if (this.#stopped || !this.#enabled()) return;
    const links = linkDevices(this.#store);
    const events = pushEventsFor(entry, {
      author: this.#identity.author,
      me: this.#identity.id,
      authorOf: this.#authorOf,
      personOf: (log) => links.rootOf(log),
    });
    let added = false;
    for (const event of events) {
      if (!this.keysFor(event.to).length) continue;
      if (this.#queue.some((item) => item.id === entry.id && item.to === event.to)) continue;
      // The *message's* time, capped at when this device saw it, because that
      // is what the freshness window is about: how long ago the thing happened.
      const ts = Math.min(entry.msg.ts, entry.receivedAt ?? entry.msg.ts);
      this.#queue.push({ id: entry.id, to: event.to, k: event.k, m: event.m, ts, tries: 0 });
      added = true;
    }
    // Oldest out first: in a queue of things worth sending within the hour,
    // the oldest is the one closest to not being worth sending at all.
    if (this.#queue.length > MAX_OUTBOX) this.#queue = this.#queue.slice(-MAX_OUTBOX);
    if (added && this.#auto) this.#schedule();
  }

  /** Run a drain soon, and never two at once. */
  #schedule() {
    if (this.#pending) return;
    this.#pending = true;
    queueMicrotask(() => {
      this.#pending = false;
      this.drain().catch(() => {});
    });
  }

  /**
   * Send what can be sent, drop what cannot, and keep what is only waiting for
   * a network. Never throws: a push that does not arrive is a notice that is
   * there when the app opens (§5.7), and there is nothing here for anybody to
   * read about it.
   */
  drain() {
    return (this.#draining ??= this.#drain().finally(() => {
      this.#draining = null;
    }));
  }

  async #drain() {
    if (this.#stopped) return;
    const now = this.#now();
    this.#sweep();
    // Taken out of the queue rather than read in place: a `fetch` below is
    // awaited, and something this device publishes while it is in flight lands
    // in the queue meanwhile. Reading the live array and assigning over it
    // afterwards would throw that away — one lost push per message sent during
    // a slow request, which is exactly when there are several.
    const batch = this.#queue;
    this.#queue = [];
    const keep = [];
    let changed = false;

    for (const item of batch) {
      // Too old to be news. Dropped rather than kept, so that coming back
      // online after a week cannot turn into a hundred buzzes (§5.6).
      if (now - item.ts > WAKE_FRESH_MS) {
        changed = true;
        continue;
      }
      if (!this.#enabled()) {
        changed = true;
        continue;
      }
      const keys = this.keysFor(item.to);
      if (!keys.length) {
        changed = true;
        continue;
      }
      // Over the limit: held, not dropped. It will age out of the window or
      // out of the hour, whichever comes first, and neither needs deciding here.
      if (this.#recent(item.to, now) >= WAKE_RATE) {
        keep.push(item);
        continue;
      }

      const outcome = await this.#send(item, keys, now);
      if (outcome === 'retry' && item.tries + 1 < MAX_TRIES) {
        keep.push({ ...item, tries: item.tries + 1 });
      }
      changed = true;
      if (outcome !== 'retry') this.#note(item.to, now);
    }

    // What arrived while this ran goes after what is being kept: it is newer,
    // and the oldest is what the bound drops first.
    this.#queue = [...keep, ...this.#queue].slice(-MAX_OUTBOX);
    if (changed) await this.#save();
  }

  /**
   * One push, to every device of one person: they hold several keys and this
   * cannot know which phone is in their hand (§5.3).
   *
   * 'sent' if any device took it, 'done' if every key was refused outright,
   * 'retry' if the push service could not be reached at all.
   */
  async #send(item, keys, now) {
    const payload = pushPayloadOf({ k: item.k, a: this.#identity.id, m: item.m, ts: item.ts });
    const plaintext = utf8(canonicalize(payload));
    let reached = false;
    let delivered = false;

    for (const key of keys) {
      let request;
      try {
        request = await pushRequest({ sub: key.sub, vapid: key.vapid, plaintext, topic: topicOf(item.id), now });
      } catch {
        // A key we cannot even build a request for is a key that will never
        // work: a malformed point, an endpoint that stopped being a URL.
        this.#dropKey(item.to, key);
        reached = true;
        continue;
      }
      try {
        const response = await this.#fetch(request.url, { method: 'POST', headers: request.headers, body: request.body });
        reached = true;
        if (response.ok) delivered = true;
        else if (DEAD.has(response.status)) this.#dropKey(item.to, key);
        // Anything else — a 429, a 500 — is the push service's business and
        // not something to retry into: the notice is in the app either way.
      } catch {
        // No network, or the endpoint refused the cross-origin request. Both
        // are "not now" rather than "not ever".
      }
    }
    if (delivered) return 'sent';
    return reached ? 'done' : 'retry';
  }

  #dropKey(person, key) {
    const kept = (this.#keys.get(person) ?? []).filter((held) => held.vapid.pub !== key.vapid.pub);
    if (kept.length) this.#keys.set(person, kept);
    else this.#keys.delete(person);
    this.emit('change');
  }

  // ------------------------------------------------------------ the rate limit

  #recent(person, now) {
    const times = (this.#sent.get(person) ?? []).filter((at) => now - at < WAKE_RATE_WINDOW_MS);
    if (times.length) this.#sent.set(person, times);
    else this.#sent.delete(person);
    return times.length;
  }

  #note(person, now) {
    this.#sent.set(person, [...(this.#sent.get(person) ?? []), now].slice(-WAKE_RATE));
  }

  // ------------------------------------------------------------ keeping it

  #save() {
    return this.#backend
      .setMeta(STATE_KEY, {
        keys: Object.fromEntries(this.#keys),
        queue: this.#queue,
        sent: Object.fromEntries(this.#sent),
        own: this.#own,
      })
      .catch(() => {});
  }
}
