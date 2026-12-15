// Decides which per-author rooms to be in (DESIGN.md §6) and keeps the
// network and the swarm in step with that choice.
//
// Priority, within a budget of rooms:
//   1. our own room, so followers can find us;
//   2. the profile being viewed right now;
//   3. followed authors, most recently active first (activity = their latest
//      message we hold, or when we followed them, whichever is later);
//   4. authors whose posts we or the people we follow pointed at — a reply's
//      parent, a quoted or rewisped post (DESIGN.md §4.3) — newest reference
//      first, and those a page is showing a placeholder for before the rest.
//      Capped well below the budget, because following a stranger's reference
//      means pulling their whole log;
//   5. profiles viewed in the last few minutes ("on-demand" rooms).
// Authors past the budget still replicate through gossip from peers met
// elsewhere. A room that falls out of the set is left after a grace period, so
// quick unfollow/refollow or back-and-forth navigation doesn't churn.
//
// Rooms are per person (their root id, DESIGN.md §3.2); the logs we ask peers
// for (`setWanted`) include every device log of the people we want.
//
// `converse()` is the one caller that wants logs without a room: a DM arrives
// in its sender's log, so a conversation has to be replicated, but joining the
// other person's room would publish the relationship to the trackers
// (docs/MESSAGING.md §3.1).
//
// Events: 'change' when the set of rooms or of wanted authors changes.

import { Emitter } from '../core/emitter.js';
import { isAuthorId } from '../core/feed.js';
import { refsOf } from '../core/refs.js';
import { linkDevices } from '../core/devices.js';
import { followsOf } from '../core/views.js';

export const DEFAULT_ROOM_BUDGET = 24;
export const DEFAULT_REFERENCED_LIMIT = 8;
const DEFAULT_GRACE_MS = 2 * 60_000;
const DEFAULT_LINGER_MS = 10 * 60_000;
const UPDATE_DELAY_MS = 100;

export { followsOf };

export class Rooms extends Emitter {
  #network;
  #swarm;
  #store;
  #me;
  #budget;
  #referencedLimit;
  #grace;
  #linger;
  #enabled;
  #isBlocked;
  #viewing = null; // author whose profile is open
  #shown = new Set(); // logs of referenced posts a page is waiting for
  #conversing = new Set(); // people we have a conversation with: wanted, never a room
  #refs = null; // { size, authors }: the reference scan, while the store hasn't grown
  #recent = new Map(); // author -> time their on-demand room expires
  #desired = new Map(); // author -> reason ('own' | 'viewing' | 'follow' | 'ref' | 'recent')
  #leaving = new Map(); // author -> timeout: out of the set, leaving after the grace period
  #timer = null;
  #expiryTimer = null;
  #unsubscribe = null;

  /**
   * @param {object}  options
   * @param {Network} options.network       joinRoom / leaveRoom
   * @param {Swarm}   [options.swarm]       setWanted
   * @param {Store}   options.store
   * @param {string}  options.me            our author id
   * @param {number}  [options.budget]      most rooms at once
   * @param {number}  [options.referenced]  most referenced authors (§4.3) of that budget
   * @param {number}  [options.grace]       ms before leaving a room that is no longer wanted
   * @param {number}  [options.linger]      ms an on-demand room stays after leaving the profile
   * @param {boolean} [options.enabled]     false: join no rooms (privacy setting)
   * @param {Function} [options.isBlocked]  (author) => true: no room, never wanted (§7.3)
   */
  constructor({
    network,
    swarm = null,
    store,
    me,
    budget = DEFAULT_ROOM_BUDGET,
    referenced = DEFAULT_REFERENCED_LIMIT,
    grace = DEFAULT_GRACE_MS,
    linger = DEFAULT_LINGER_MS,
    enabled = true,
    isBlocked = () => false,
  }) {
    super();
    this.#network = network;
    this.#swarm = swarm;
    this.#store = store;
    this.#me = me;
    this.#budget = budget;
    this.#referencedLimit = referenced;
    this.#grace = grace;
    this.#linger = linger;
    this.#enabled = enabled;
    this.#isBlocked = isBlocked;
  }

  start() {
    // Our own follows change the set; other authors' messages change activity.
    this.#unsubscribe = this.#store.on('message', () => this.#schedule());
    this.update();
    return this;
  }

  stop() {
    this.#unsubscribe?.();
    clearTimeout(this.#timer);
    clearTimeout(this.#expiryTimer);
    for (const timer of this.#leaving.values()) clearTimeout(timer);
    this.#leaving.clear();
  }

  get enabled() {
    return this.#enabled;
  }

  /** Turn rooms on or off. Off leaves every room at once. */
  setEnabled(on) {
    if (this.#enabled === on) return;
    this.#enabled = on;
    if (!on) {
      const joined = [...this.#desired.keys(), ...this.#leaving.keys()];
      this.#desired.clear();
      for (const author of joined) this.#leave(author);
    }
    this.update();
  }

  /** The profile on screen (null when none): its room is joined while viewed and a while after. */
  view(author) {
    const next = isAuthorId(author) && author !== this.#me ? author : null;
    if (next === this.#viewing) return;
    if (this.#viewing) this.#recent.set(this.#viewing, Date.now() + this.#linger);
    if (next) this.#recent.delete(next);
    this.#viewing = next;
    this.update();
  }

  /**
   * The logs of referenced posts a page is showing a placeholder for (§4.3):
   * a rewisped or quoted post, a reply's parent. They are wanted from peers
   * and, within the referenced limit, get a room while they are on screen.
   */
  show(authors) {
    const next = new Set([...authors].filter((author) => isAuthorId(author) && author !== this.#me));
    if (next.size === this.#shown.size && [...next].every((author) => this.#shown.has(author))) return;
    this.#shown = next;
    this.update();
  }

  /**
   * The people we have a conversation with (docs/MESSAGING.md). Their logs are
   * asked for from every peer, so DMs keep arriving once replication follows
   * the social graph rather than taking everything (§7.1) — but **no room is
   * joined for them**, because joining `author:X` tells the trackers that an
   * IP which does not follow X publicly is very interested in X. That is the
   * private follow of §6, for exactly the case that needs it.
   */
  converse(people) {
    const next = new Set([...people].filter((author) => isAuthorId(author) && author !== this.#me));
    if (next.size === this.#conversing.size && [...next].every((author) => this.#conversing.has(author))) return;
    this.#conversing = next;
    this.update();
  }

  /** Why we are in `author`'s room: 'own' | 'viewing' | 'follow' | 'ref' | 'recent', 'leaving', or null. */
  reason(author) {
    return this.#desired.get(author) ?? (this.#leaving.has(author) ? 'leaving' : null);
  }

  /** Recompute the set of rooms and apply it. */
  update() {
    clearTimeout(this.#timer);
    this.#timer = null;
    const now = Date.now();
    for (const [author, expires] of this.#recent) if (expires <= now) this.#recent.delete(author);

    const links = linkDevices(this.#store);
    // A blocked person gets no room and is never wanted: the whole point is to
    // stop carrying them (§7.3). Their own messages are refused by the store,
    // but a follow of ours from before the block would otherwise keep asking
    // peers for a log we would then throw away.
    const blocked = (author) => this.#isBlocked(links.rootOf(author)) === true;
    const follows = followsOf(this.#store, this.#me);
    for (const author of [...follows.keys()]) if (blocked(author)) follows.delete(author);
    const lastTs = (log) => {
      const latest = this.#store.latest(log);
      return latest ? this.#store.get(latest.id)?.msg.ts ?? 0 : 0;
    };
    const activity = (author) => Math.max(follows.get(author) ?? 0, ...links.logsOf(author).map(lastTs));
    const referenced = this.#referenced(follows, links).filter((author) => !blocked(author));
    const people = new Set([this.#me, ...follows.keys()]);
    if (this.#viewing) people.add(this.#viewing);
    for (const author of this.#recent.keys()) people.add(author);
    // Wanted, so their DMs reach us; not added to `desired`, so no room.
    for (const author of this.#conversing) people.add(author);
    for (const author of [...people]) if (author !== this.#me && blocked(author)) people.delete(author);
    const wanted = new Set([...people].flatMap((person) => links.logsOf(person)));
    // Referenced logs are asked for by id: a ref names the log, which may be a
    // device log whose person we don't know yet.
    for (const author of [...this.#shown, ...referenced]) if (!blocked(author)) wanted.add(author);

    const desired = new Map();
    if (this.#enabled) {
      const add = (author, reason) =>
        desired.size < this.#budget && !desired.has(author) && !(author !== this.#me && blocked(author)) && desired.set(author, reason);
      add(this.#me, 'own');
      if (this.#viewing) add(this.#viewing, 'viewing');
      for (const author of [...follows.keys()].sort((a, b) => activity(b) - activity(a))) add(author, 'follow');
      for (const author of referenced.slice(0, this.#referencedLimit)) add(author, 'ref');
      for (const author of [...this.#recent.keys()].sort((a, b) => this.#recent.get(b) - this.#recent.get(a))) add(author, 'recent');
    }

    const before = [...this.#desired.keys()].join();
    for (const author of this.#desired.keys()) {
      if (!desired.has(author) && !this.#leaving.has(author)) {
        this.#leaving.set(author, setTimeout(() => this.#leave(author), this.#grace));
      }
    }
    for (const author of desired.keys()) {
      clearTimeout(this.#leaving.get(author));
      this.#leaving.delete(author);
      this.#network.joinRoom(author);
    }
    const changed = before !== [...desired.keys()].join();
    this.#desired = desired;
    this.#swarm?.setWanted(wanted);

    clearTimeout(this.#expiryTimer);
    if (this.#recent.size) {
      const next = Math.min(...this.#recent.values());
      this.#expiryTimer = setTimeout(() => this.update(), Math.max(0, next - now) + 10);
    }
    if (changed) this.emit('change');
  }

  /**
   * Logs pointed at by us or by the people we follow that this device doesn't
   * hold the message of (DESIGN.md §4.3): what a page is waiting for first,
   * then the newest reference. Authors we follow are left out, since they have
   * a room of their own already.
   */
  #referenced(follows, links) {
    const order = [];
    for (const author of [...this.#shown, ...this.#scan(follows, links)]) {
      const person = links.rootOf(author);
      if (person !== this.#me && !follows.has(person) && !order.includes(person)) order.push(person);
    }
    return order;
  }

  /**
   * The scan behind #referenced: every reference in our logs and those of the
   * people we follow, newest first. Memoized while the store's content has not
   * changed, so a batch of incoming messages costs one pass. A follow
   * or a device link is itself a message, so a changed set of logs invalidates
   * it too.
   */
  #scan(follows, links) {
    if (this.#refs?.version === this.#store.version) return this.#refs.authors;
    const newest = new Map(); // log -> ts of the newest message of ours pointing at it
    for (const person of [this.#me, ...follows.keys()]) {
      for (const log of links.logsOf(person)) {
        for (const entry of this.#store.entries(log)) {
          for (const ref of refsOf(entry.msg)) {
            if (this.#store.get(ref.id)) continue; // the message itself is already here
            newest.set(ref.author, Math.max(newest.get(ref.author) ?? 0, entry.msg.ts));
          }
        }
      }
    }
    const authors = [...newest].sort((a, b) => b[1] - a[1]).map(([author]) => author);
    this.#refs = { version: this.#store.version, authors };
    return authors;
  }

  #schedule() {
    this.#timer ??= setTimeout(() => this.update(), UPDATE_DELAY_MS);
  }

  #leave(author) {
    clearTimeout(this.#leaving.get(author));
    this.#leaving.delete(author);
    if (!this.#desired.has(author)) this.#network.leaveRoom(author);
    this.emit('change');
  }
}
