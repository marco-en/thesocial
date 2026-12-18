// The tracker list each client keeps up to date and saves (DESIGN.md §5.1).
//
// Three sources, by trust:
//   built-in  DEFAULT_TRACKERS: always used.
//   site      trackers.json next to the app, fetched at start and every 6 h.
//             Same trust as the code: the same server sends both. A tracker
//             dropped from it stays in use for SITE_GRACE_MS after the last
//             fetch that listed it, so clients on old and new lists still meet.
//   peers     trackers that worked lately for connected peers (in their hello).
//             A peer could name a tracker it runs, to learn who follows whom,
//             so these form a reserve: kept once MIN_REPORTERS different
//             identities name one, used only while fewer than `minWorking`
//             trusted trackers work.
//
// For each tracker the book keeps when it last answered and how many
// connection attempts in a row failed, and saves everything (meta 'trackers').
// A restart begins from what worked last time: if the trusted trackers were
// down when the page closed, the reserve is in use from the first second.
//
// Events: 'change' when active() changes.

import { Emitter } from '../core/emitter.js';
import { DEFAULT_TRACKERS } from './tracker-signaling.js';

const META_KEY = 'trackers';
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const SITE_REFRESH_MS = 6 * HOUR;
const SITE_RETRY_MS = HOUR / 2;
const SITE_GRACE_MS = 30 * DAY;
const FORGET_MS = 30 * DAY; // untrusted entries nobody has listed or named for this long…
const FORGET_WORKED_MS = 90 * DAY; // …unless they answered us within this long: kept as fallbacks
const SHARE_WITHIN_MS = 7 * DAY; // tell peers about trackers that answered us this recently
const RETRY_DOWN_MS = HOUR; // a reserve tracker found down is tried again after this
const DOWN_AFTER_FAILURES = 3;
const MIN_WORKING = 2;
const MIN_REPORTERS = 2;
const MAX_REPORTERS = 4;
const MAX_RESERVE_IN_USE = 3;
const MAX_ENTRIES = 64;
const MAX_SITE = 16;
const MAX_SHARED = 8;
const MAX_URL_CHARS = 200;
const SAVE_DELAY_MS = 2_000;

/**
 * The canonical form of a tracker URL, or null if it is not one we would use:
 * wss:// to a DNS name. No IP literals or local names, so nobody can point us
 * into a private network.
 */
export function normalizeTrackerUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_URL_CHARS) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'wss:' || url.username || url.password || url.hash) return null;
  const host = url.hostname;
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) return null;
  return `wss://${url.host}${url.pathname === '/' ? '' : url.pathname}${url.search}`;
}

/** The site's list: trackers.json next to the page, as { trackers: [urls] }. */
async function fetchSiteList() {
  const res = await fetch(new URL('trackers.json', globalThis.document?.baseURI ?? location.href), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json())?.trackers;
}

const time = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

export class TrackerBook extends Emitter {
  #backend;
  #builtin;
  #fetchList;
  #now;
  #minWorking;
  // url -> { url, listedAt, reporters: [ids], reportedAt, lastOk, lastFail, failures }
  #entries = new Map();
  #siteFetchedAt = 0;
  #reserveInUse = new Set();
  #activeKey = '';
  #saveTimer = null;
  #refreshTimer = null;
  #stopped = false;

  /**
   * @param {object}   options
   * @param {object}   options.backend       getMeta / setMeta
   * @param {string[]} [options.builtin]     always-used trackers
   * @param {Function} [options.fetchList]   async () => urls: the site's list
   * @param {Function} [options.now]         clock (tests)
   * @param {number}   [options.minWorking]  fewer working trusted trackers than this brings in the reserve
   */
  constructor({ backend, builtin = DEFAULT_TRACKERS, fetchList = fetchSiteList, now = Date.now, minWorking = MIN_WORKING }) {
    super();
    this.#backend = backend;
    this.#builtin = [...new Set(builtin.map(normalizeTrackerUrl).filter(Boolean))];
    this.#fetchList = fetchList;
    this.#now = now;
    this.#minWorking = minWorking;
  }

  /** Read the saved list. Returns this. */
  async load() {
    const saved = await this.#backend.getMeta(META_KEY);
    if (saved?.v === 1 && Array.isArray(saved.entries)) {
      this.#siteFetchedAt = time(saved.siteFetchedAt);
      for (const raw of saved.entries.slice(0, MAX_ENTRIES)) {
        const url = normalizeTrackerUrl(raw?.url);
        if (!url) continue;
        const entry = this.#entry(url);
        entry.listedAt = time(raw.listedAt);
        entry.reportedAt = time(raw.reportedAt);
        entry.lastOk = time(raw.lastOk);
        entry.lastFail = time(raw.lastFail);
        entry.failures = Math.min(1000, time(raw.failures) | 0);
        entry.reporters = Array.isArray(raw.reporters) ? raw.reporters.filter((r) => typeof r === 'string').slice(0, MAX_REPORTERS) : [];
      }
    }
    for (const url of this.#builtin) this.#entry(url);
    this.#forget();
    this.#activeKey = this.active().join(' '); // the starting point, not a change
    this.#update();
    return this;
  }

  /** Fetch the site's list now and every SITE_REFRESH_MS after. Returns this. */
  start() {
    const run = async () => {
      const ok = await this.refresh();
      if (!this.#stopped) this.#refreshTimer = setTimeout(run, ok ? SITE_REFRESH_MS : SITE_RETRY_MS);
    };
    this.#stopped = false;
    clearTimeout(this.#refreshTimer);
    this.#refreshTimer = setTimeout(run, 0);
    return this;
  }

  /**
   * Stop refreshing and save what is still pending.
   *
   * `save: false` drops it instead, for the one caller that must start no
   * write at all: a page the browser is about to freeze (src/session.js). A
   * transaction begun there is never committed, and an uncommitted one holds
   * the object store against every other tab — which would make this, a few
   * tracker addresses nobody would miss, hang the tab taking over.
   */
  stop({ save = true } = {}) {
    this.#stopped = true;
    clearTimeout(this.#refreshTimer);
    if (this.#saveTimer) {
      clearTimeout(this.#saveTimer);
      this.#saveTimer = null;
      if (save) this.#save();
    }
  }

  /** The trackers to connect to now: built-in, then the site's, then any reserve in use. */
  active() {
    const trusted = [...this.#entries.values()]
      .filter((e) => this.#trusted(e) && !this.#builtin.includes(e.url))
      .map((e) => e.url)
      .sort();
    return [...this.#builtin, ...trusted, ...this.#reserveInUse];
  }

  /** Trackers to tell peers about: those that answered us lately, most recent first. */
  shareable() {
    const since = this.#now() - SHARE_WITHIN_MS;
    return [...this.#entries.values()]
      .filter((e) => e.lastOk > since)
      .sort((a, b) => b.lastOk - a.lastOk)
      .slice(0, MAX_SHARED)
      .map((e) => e.url);
  }

  /** Everything known, for display: [{ url, source: 'built-in' | 'site' | 'peers', inUse, lastOk, failures }]. */
  entries() {
    const inUse = new Set(this.active());
    return [...this.#entries.values()].map((e) => ({
      url: e.url,
      source: this.#builtin.includes(e.url) ? 'built-in' : this.#trusted(e) ? 'site' : 'peers',
      inUse: inUse.has(e.url),
      lastOk: e.lastOk,
      failures: e.failures,
    }));
  }

  /** A tracker answered (ok) or a connection attempt to it failed. */
  record(url, ok) {
    const entry = this.#entries.get(url);
    if (!entry) return;
    const now = this.#now();
    if (ok) {
      entry.lastOk = now;
      entry.failures = 0;
    } else {
      entry.lastFail = now;
      entry.failures = Math.min(1000, entry.failures + 1);
    }
    this.#dirty();
    this.#update();
  }

  /** Trackers a peer (identity `remote`) says worked for it. Untrusted input. */
  learn(remote, urls) {
    if (typeof remote !== 'string' || !remote || !Array.isArray(urls)) return;
    const now = this.#now();
    let changed = false;
    for (const value of urls.slice(0, MAX_SHARED)) {
      const url = normalizeTrackerUrl(value);
      if (!url) continue;
      const entry = this.#entries.get(url) ?? (this.#makeSpace() ? this.#entry(url) : null);
      if (!entry) continue;
      entry.reportedAt = now;
      if (!entry.reporters.includes(remote)) entry.reporters = [remote, ...entry.reporters].slice(0, MAX_REPORTERS);
      changed = true;
    }
    if (changed) {
      this.#dirty();
      this.#update();
    }
  }

  /**
   * Fetch the site's list and merge it. An empty or broken list changes
   * nothing: it never takes trackers away. Returns whether it succeeded.
   */
  async refresh() {
    let list;
    try {
      list = await this.#fetchList();
    } catch {
      return false;
    }
    if (this.#stopped || !Array.isArray(list)) return false;
    const urls = [...new Set(list.slice(0, MAX_SITE).map(normalizeTrackerUrl).filter(Boolean))];
    if (!urls.length) return false;
    const now = this.#now();
    this.#siteFetchedAt = now;
    for (const url of urls) this.#entry(url).listedAt = now;
    this.#forget();
    this.#dirty();
    this.#update();
    return true;
  }

  // ------------------------------------------------------------ internals

  #entry(url) {
    let entry = this.#entries.get(url);
    if (!entry) {
      entry = { url, listedAt: 0, reporters: [], reportedAt: 0, lastOk: 0, lastFail: 0, failures: 0 };
      this.#entries.set(url, entry);
    }
    return entry;
  }

  #trusted(entry) {
    if (this.#builtin.includes(entry.url)) return true;
    return entry.listedAt > 0 && this.#siteFetchedAt - entry.listedAt <= SITE_GRACE_MS;
  }

  #down(entry) {
    return entry.failures >= DOWN_AFTER_FAILURES;
  }

  /** Could go into the reserve: named by enough peers, or worked for us before; not down lately. */
  #reserveCandidate(entry) {
    if (this.#trusted(entry)) return false;
    if (entry.reporters.length < MIN_REPORTERS && entry.lastOk === 0) return false;
    return !this.#down(entry) || this.#now() - entry.lastFail > RETRY_DOWN_MS;
  }

  /**
   * Bring the reserve in while too few trusted trackers work. A reserve
   * tracker stays in use for the session until it goes down itself, so the
   * list doesn't flap as trusted ones come and go.
   */
  #update() {
    for (const url of this.#reserveInUse) {
      const entry = this.#entries.get(url);
      if (!entry || this.#trusted(entry) || this.#down(entry)) this.#reserveInUse.delete(url);
    }
    const working = [...this.#entries.values()].filter((e) => this.#trusted(e) && !this.#down(e)).length;
    if (working < this.#minWorking) {
      const candidates = [...this.#entries.values()]
        .filter((e) => !this.#reserveInUse.has(e.url) && this.#reserveCandidate(e))
        .sort((a, b) => b.lastOk - a.lastOk || b.reporters.length - a.reporters.length || b.reportedAt - a.reportedAt);
      for (const entry of candidates) {
        if (this.#reserveInUse.size >= MAX_RESERVE_IN_USE) break;
        entry.failures = Math.min(entry.failures, DOWN_AFTER_FAILURES - 1); // one more chance
        this.#reserveInUse.add(entry.url);
      }
    }
    const key = this.active().join(' ');
    if (key !== this.#activeKey) {
      this.#activeKey = key;
      this.emit('change');
    }
  }

  /** Drop untrusted entries nobody has listed or named lately, unless they worked for us lately. */
  #forget() {
    const now = this.#now();
    for (const entry of [...this.#entries.values()]) {
      if (this.#trusted(entry) || this.#reserveInUse.has(entry.url)) continue;
      const stale = Math.max(entry.listedAt, entry.reportedAt) < now - FORGET_MS;
      if (stale && entry.lastOk < now - FORGET_WORKED_MS) this.#entries.delete(entry.url);
    }
  }

  /** Room for one more peer-named entry: evict the stalest that never worked for us. */
  #makeSpace() {
    if (this.#entries.size < MAX_ENTRIES) return true;
    const victims = [...this.#entries.values()]
      .filter((e) => !this.#trusted(e) && !this.#reserveInUse.has(e.url) && e.lastOk === 0)
      .sort((a, b) => a.reportedAt - b.reportedAt);
    if (!victims.length) return false;
    this.#entries.delete(victims[0].url);
    return true;
  }

  #dirty() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.#save();
    }, SAVE_DELAY_MS);
  }

  #save() {
    const entries = [...this.#entries.values()].map((e) => ({ ...e, reporters: [...e.reporters] }));
    this.#backend.setMeta(META_KEY, { v: 1, siteFetchedAt: this.#siteFetchedAt, entries }).catch?.(() => {});
  }
}
