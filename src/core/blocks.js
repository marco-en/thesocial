// Blocking and muting (DESIGN.md §7.3).
//
// Two different acts, kept apart. Muting is about attention: it lives in
// `meta.mutes`, this device only, tells nobody, and the person's log keeps
// being replicated. Blocking is about participation: it is a `block` message in
// your own log, so it is public and permanent, and it makes this device purge
// the person's logs and refuse what arrives next.
//
// There is no ban. An identity is a keypair, so nothing can make one stop
// existing, and no peer is obliged to honour anyone's list; what a block buys
// beyond this device is that the people who follow you can count it (`views`:
// blockersAmongFollows), which is as close to a report as a network with no
// authority gets.
//
// Why a separate list of logs. Refusal is asked about a *log*, but a block is
// about a *person*, and the two are connected by `device` messages in that
// person's root log — which blocking has just purged. So the logs known at the
// time are written down (`meta.blockedLogs`) and stay refused afterwards,
// through a restart as well. The gap this leaves is a device linked *after* the
// block: nothing here can attribute it, so it replicates as some stranger's log
// until its person is recognised some other way.
//
// Events: 'change' when what is blocked or muted changes.

import { Emitter } from './emitter.js';
import { isAuthorId } from './feed.js';
import { linkDevices } from './devices.js';
import { blocksOf } from './views.js';

const MUTES_KEY = 'mutes';
const BLOCKED_LOGS_KEY = 'blockedLogs';

export class Blocks extends Emitter {
  #backend;
  #store;
  #identity;
  #mutes = new Set(); // people muted here: local, in no backup
  #blocked = new Set(); // people blocked, from our own logs
  #logs = new Set(); // every log of theirs we knew of: what `refuses` answers
  #unsubscribe = null;
  #syncing = Promise.resolve();

  /**
   * @param {object}   options
   * @param {object}   options.backend   getMeta / setMeta
   * @param {Store}    options.store
   * @param {object}   options.identity  { id, author }
   */
  constructor({ backend, store, identity }) {
    super();
    this.#backend = backend;
    this.#store = store;
    this.#identity = identity;
  }

  /**
   * Load the lists and start following our own log. Called before the network
   * is up, so the refusal rule is in place before the first message arrives.
   */
  async open() {
    const mutes = await this.#backend.getMeta(MUTES_KEY);
    const logs = await this.#backend.getMeta(BLOCKED_LOGS_KEY);
    this.#mutes = new Set((Array.isArray(mutes) ? mutes : []).filter(isAuthorId));
    this.#logs = new Set((Array.isArray(logs) ? logs : []).filter(isAuthorId));
    this.#store.setRefuse((author) => this.refuses(author));
    // A block published on another device of ours arrives like any message, so
    // reading our own log on every change is what makes blocks follow us from
    // device to device.
    this.#unsubscribe = this.#store.on('message', (entry) => {
      if (linkDevices(this.#store).rootOf(entry.msg.author) === this.#identity.id) this.#sync();
    });
    await this.#sync();
    return this;
  }

  stop() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  /** The people blocked, as a new Set. */
  blocked() {
    return new Set(this.#blocked);
  }

  /** The people muted on this device, as a new Set. */
  muted() {
    return new Set(this.#mutes);
  }

  /** True if this person — whichever of their logs you name — is blocked. */
  isBlocked(author) {
    return this.#blocked.has(this.#personOf(author));
  }

  /** True if this person is muted on this device. */
  isMuted(author) {
    return this.#mutes.has(this.#personOf(author));
  }

  /** True if they are kept out of feeds and listings here, for either reason. */
  isHidden(author) {
    const person = this.#personOf(author);
    return person !== this.#identity.id && (this.#blocked.has(person) || this.#mutes.has(person));
  }

  /**
   * Whether a log is refused on arrival: the store asks this of every incoming
   * message (§7.3). Takes a log id, not a person, and answers from the written
   * down list as well as from the live device links, so a purged root log does
   * not take its devices' refusal with it.
   */
  refuses(author) {
    if (author === this.#identity.author || author === this.#identity.id) return false;
    return this.#logs.has(author) || this.#blocked.has(this.#personOf(author));
  }

  /**
   * Block someone: publish it, then purge every log of theirs. The message goes
   * first, so a failure to publish leaves nothing half done — and our own log
   * is what every other device of ours will read this from.
   *
   * `publish` is passed in rather than taken from the store, because the
   * interface wraps publishing with its own error reporting (and refuses it on
   * a removed device).
   */
  async block(author, publish) {
    const person = this.#personOf(author);
    if (person === this.#identity.id) return false;
    if (!(await publish('block', { target: person, value: true }))) return false;
    await this.#sync();
    return true;
  }

  /** Take a block back. The log is wanted again and arrives from seq 1. */
  async unblock(author, publish) {
    const person = this.#personOf(author);
    if (!(await publish('block', { target: person, value: false }))) return false;
    await this.#sync();
    return true;
  }

  async mute(author) {
    const person = this.#personOf(author);
    if (person === this.#identity.id || this.#mutes.has(person)) return;
    this.#mutes.add(person);
    await this.#saveMutes();
  }

  async unmute(author) {
    if (!this.#mutes.delete(this.#personOf(author))) return;
    await this.#saveMutes();
  }

  // ------------------------------------------------------------ internals

  #personOf(author) {
    return linkDevices(this.#store).rootOf(author);
  }

  async #saveMutes() {
    await this.#backend.setMeta(MUTES_KEY, [...this.#mutes]);
    this.emit('change');
  }

  /**
   * Queue a sync. Serialized, because a block arrives as a message and so
   * starts one from the listener at the same moment `block()` starts its own:
   * run together, the second would see the lists already updated and return
   * while the first was still purging, and a caller awaiting it would read a
   * log that is on its way out.
   */
  #sync() {
    this.#syncing = this.#syncing.then(() => this.#runSync()).catch(() => {});
    return this.#syncing;
  }

  /**
   * Bring this device in line with what our logs say: purge whoever became
   * blocked (here or on another device of ours), and forget the logs of whoever
   * was unblocked, so their messages are accepted again.
   */
  async #runSync() {
    const blocked = new Set(blocksOf(this.#store, this.#identity.id).keys());
    const links = linkDevices(this.#store);
    const added = [...blocked].filter((person) => !this.#blocked.has(person));
    const removed = [...this.#blocked].filter((person) => !blocked.has(person));
    this.#blocked = blocked;

    let logsChanged = false;
    for (const person of added) {
      // Record the logs before purging: afterwards the device links are gone.
      for (const log of links.logsOf(person)) {
        if (this.#logs.has(log)) continue;
        this.#logs.add(log);
        logsChanged = true;
      }
    }
    for (const person of removed) {
      for (const log of [...this.#logs]) {
        if (links.rootOf(log) === person || log === person) {
          this.#logs.delete(log);
          logsChanged = true;
        }
      }
    }
    if (logsChanged) await this.#backend.setMeta(BLOCKED_LOGS_KEY, [...this.#logs]);
    // Purge after the list is written down, so a crash in between leaves a log
    // that is refused but still held, which the next sync purges — never one
    // that is held and accepted again.
    for (const person of added) {
      for (const log of links.logsOf(person)) await this.#store.purge(log);
    }
    if (added.length || removed.length) this.emit('change');
  }
}
